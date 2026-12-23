import db from "./db.js";
import { registrarHistorial } from "./historial.js";

// ============================================================================
// Bloqueo automático por falta de pago (solo clientes).
//
// Regla: la fecha de corte es el último pago "pagado" + 1 mes. Desde el mismo
// día de corte, si no hay un pago nuevo registrado:
//   - el sistema pasa al cliente de "activo" a "inactivo" (se ve así en el panel),
//   - no puede iniciar sesión ni reservar.
// En cuanto se registra el pago, el sistema lo regresa a "activo".
//
//   Último pago 21/11/2026  →  corte 21/12/2026  →  inactivo desde el 21/12.
//
// Si el personal cambia a mano el estatus de un cliente bloqueado (p. ej. lo
// reactiva aunque deba), se respeta esa decisión: el sistema no lo vuelve a
// bloquear por ese mismo corte ni le cambia el estatus al recuperar el pago.
//
// - Las fechas se evalúan en hora de Cancún (UTC-5 todo el año), no en UTC.
// - Se ignoran pagos con fecha absurda (más de 1 año adelante, p. ej. 2926).
// - Un cliente sin ningún pago registrado no se bloquea (no tiene fecha de corte).
// - Para apagarlo sin tocar código: BLOQUEO_PAGOS=0 en el .env del backend.
// ============================================================================

export const HOY_CANCUN_SQL = "DATE(UTC_TIMESTAMP() - INTERVAL 5 HOUR)";

export const bloqueoPagosActivo = () => process.env.BLOQUEO_PAGOS !== "0";

// Subconsulta: id del último pago válido de un cliente (por fecha, luego por id).
// `alias` es la expresión SQL con el id del cliente (p. ej. "u.id").
export const ultimoPagoSql = (alias) => `(
  SELECT c2.id FROM contabilidad c2
  WHERE c2.cliente_id = ${alias}
    AND c2.estatus_pago = 'pagado'
    AND c2.fecha_pago <= ${HOY_CANCUN_SQL} + INTERVAL 1 YEAR
  ORDER BY c2.fecha_pago DESC, c2.id DESC
  LIMIT 1
)`;

const fechaCorta = (iso) => {
  if (!iso) return "";
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
};

/**
 * Situación de pago de un cliente.
 * @returns {Promise<{ultimoPago: string|null, corte: string|null, bloqueado: boolean}>}
 */
export async function situacionPago(clienteId) {
  const [[fila]] = await db.query(
    `SELECT
       TRIM(CONCAT(IFNULL(u.nombre, ''), ' ', IFNULL(u.apellido, ''))) AS nombre,
       DATE_FORMAT(c.fecha_pago, '%Y-%m-%d') AS ultimo_pago,
       DATE_FORMAT(DATE_ADD(c.fecha_pago, INTERVAL 1 MONTH), '%Y-%m-%d') AS corte,
       (DATE_ADD(c.fecha_pago, INTERVAL 1 MONTH) <= ${HOY_CANCUN_SQL}) AS vencido
     FROM usuarios u
     LEFT JOIN contabilidad c ON c.id = ${ultimoPagoSql("u.id")}
     WHERE u.id = ?`,
    [clienteId]
  );
  if (!fila || !fila.ultimo_pago) return { nombre: fila?.nombre || "", ultimoPago: null, corte: null, bloqueado: false };
  return { nombre: fila.nombre, ultimoPago: fila.ultimo_pago, corte: fila.corte, bloqueado: Boolean(Number(fila.vencido)) };
}

export const mensajeBloqueo = (corte) =>
  `🔒 Tu acceso está suspendido porque tu pago venció el ${fechaCorta(corte)}. ` +
  "Realiza tu pago y comunícate con administración para que lo registren y se reactive tu acceso.";

// ---------- Bloqueos y recuperaciones (estatus + historial) ----------
// Cada cliente alterna entre dos eventos en `historial`:
//   "Bloqueo automático por falta de pago · cliente #ID · ..."  (Sistema)
//   "Acceso recuperado por pago registrado · cliente #ID · ..." (quien registró el
//                                         pago, o el Sistema si lo detecta la revisión)
// El último evento dice si el cliente está "bloqueado por pago" ahora mismo.
export const TEXTO_BLOQUEO = "Bloqueo automático por falta de pago";
export const TEXTO_RECUPERADO = "Acceso recuperado por pago registrado";
const prefijo = (texto, clienteId) => `${texto} · cliente #${clienteId} · `;
const prefijoCambioManual = (clienteId) => `Cambio de estatus · cliente #${clienteId} (`;
const escaparLike = (t) => t.replace(/[\\%_]/g, "\\$&");

/** Último evento de acceso del cliente: { tipo: "bloqueo" | "recuperado", id, accion } o null. */
async function ultimoEventoAcceso(clienteId) {
  const [filas] = await db.query(
    `SELECT id, accion FROM historial
     WHERE accion LIKE CONCAT(?, '%') OR accion LIKE CONCAT(?, '%')
     ORDER BY fecha DESC, id DESC LIMIT 1`,
    [escaparLike(prefijo(TEXTO_BLOQUEO, clienteId)), escaparLike(prefijo(TEXTO_RECUPERADO, clienteId))]
  );
  if (!filas.length) return null;
  return { tipo: filas[0].accion.startsWith(TEXTO_BLOQUEO) ? "bloqueo" : "recuperado", id: filas[0].id, accion: filas[0].accion };
}

/**
 * Texto con la situación de pago de un cliente, para dejarla en el historial
 * cuando el personal le cambia el estatus. Segmentos separados por " · ":
 *   "inactivo por falta de pago (corte dd/mm/aaaa)"  ← si su inactividad venía del bloqueo
 *   "pago realizado · último pago dd/mm/aaaa · próximo corte dd/mm/aaaa"
 *   "pago pendiente · último pago dd/mm/aaaa · venció dd/mm/aaaa"
 *   "sin pagos registrados"
 * Nunca lanza error: si falla devuelve "".
 */
export async function textoSituacionPago(clienteId) {
  try {
    const [s, ev] = await Promise.all([situacionPago(clienteId), ultimoEventoAcceso(clienteId)]);
    const partes = [];
    if (ev?.tipo === "bloqueo") {
      const corte = /· corte (\S+) ·/.exec(ev.accion)?.[1];
      partes.push(`inactivo por falta de pago${corte ? ` (corte ${corte})` : ""}`);
    }
    if (!s.ultimoPago) partes.push("sin pagos registrados");
    else if (s.bloqueado) partes.push("pago pendiente", `último pago ${fechaCorta(s.ultimoPago)}`, `venció ${fechaCorta(s.corte)}`);
    else partes.push("pago realizado", `último pago ${fechaCorta(s.ultimoPago)}`, `próximo corte ${fechaCorta(s.corte)}`);
    return partes.join(" · ");
  } catch (err) {
    console.error("⚠️ No se pudo leer la situación de pago del cliente", clienteId, err.message);
    return "";
  }
}

/** Situación de pago actual en datos (para mostrarla en registros viejos del historial). */
export async function situacionPagoActual(clienteId) {
  try {
    const [s, ev] = await Promise.all([situacionPago(clienteId), ultimoEventoAcceso(clienteId)]);
    return {
      estado: !s.ultimoPago ? "sin_pagos" : s.bloqueado ? "pendiente" : "realizado",
      ultimoPago: s.ultimoPago ? fechaCorta(s.ultimoPago) : "",
      corte: s.corte ? fechaCorta(s.corte) : "",
      porPago: ev?.tipo === "bloqueo",
    };
  } catch {
    return null;
  }
}

/** ¿El personal cambió a mano el estatus del cliente después del evento `eventoId`? */
async function cambioManualDespues(clienteId, eventoId) {
  const [filas] = await db.query(
    "SELECT 1 FROM historial WHERE id > ? AND accion LIKE CONCAT(?, '%') LIMIT 1",
    [eventoId, escaparLike(prefijoCambioManual(clienteId))]
  );
  return filas.length > 0;
}

/**
 * Bloquea a un cliente ACTIVO por falta de pago: estatus activo → inactivo y
 * registro en historial (usuario_id = NULL: lo hizo el sistema).
 * No hace nada si no está activo, ni si ya estaba bloqueado y el personal lo
 * reactivó a mano después. Si ya había un bloqueo registrado sin cambio de
 * estatus (versión anterior del bloqueo), le aplica ahora el estatus inactivo.
 */
export async function aplicarBloqueo({ clienteId, nombre, corte, ultimoPago }) {
  try {
    const ev = await ultimoEventoAcceso(clienteId);
    if (ev?.tipo === "bloqueo" && (await cambioManualDespues(clienteId, ev.id))) return false;
    const [r] = await db.query(
      "UPDATE usuarios SET estatus = 'inactivo' WHERE id = ? AND rol = 'cliente' AND estatus = 'activo'",
      [clienteId]
    );
    if (!r.affectedRows) return false;
    await registrarHistorial(
      null,
      `${prefijo(TEXTO_BLOQUEO, clienteId)}corte ${fechaCorta(corte)} · ${nombre || "sin nombre"} · ` +
        `último pago ${fechaCorta(ultimoPago)} · estatus activo → inactivo · por Sistema`
    );
    return true;
  } catch (err) {
    console.error("⚠️ No se pudo aplicar el bloqueo por falta de pago:", err.message);
    return false;
  }
}

/**
 * Si el cliente estaba bloqueado por pago y ya está al corriente (se registró o
 * corrigió un pago): lo regresa a "activo" y registra la recuperación.
 * Si el personal cambió su estatus a mano después del bloqueo, no se toca el estatus.
 * @param {{clienteId:number, actor?:{id:number, username:string}}} datos
 *   actor = quien registró el pago; sin actor se registra como Sistema.
 */
export async function registrarRecuperacion({ clienteId, actor = null }) {
  if (!bloqueoPagosActivo() || !clienteId) return false;
  try {
    const ev = await ultimoEventoAcceso(clienteId);
    if (ev?.tipo !== "bloqueo") return false;
    const s = await situacionPago(clienteId);
    if (s.bloqueado) return false;

    let estatusTxt = "estatus sin cambios (lo modificó el personal)";
    if (!(await cambioManualDespues(clienteId, ev.id))) {
      const [r] = await db.query(
        "UPDATE usuarios SET estatus = 'activo' WHERE id = ? AND rol = 'cliente' AND estatus = 'inactivo'",
        [clienteId]
      );
      estatusTxt = r.affectedRows ? "estatus inactivo → activo" : "estatus sin cambios";
    }
    const detalle = s.corte
      ? `nuevo corte ${fechaCorta(s.corte)} · último pago ${fechaCorta(s.ultimoPago)}`
      : "sin pagos registrados";
    await registrarHistorial(
      actor?.id ?? null,
      `${prefijo(TEXTO_RECUPERADO, clienteId)}${s.nombre || "sin nombre"} · ${detalle} · ${estatusTxt} · ` +
        `por ${actor?.username || "Sistema"}`
    );
    return true;
  } catch (err) {
    console.error("⚠️ No se pudo registrar la recuperación de acceso:", err.message);
    return false;
  }
}

/** Ids de clientes cuyo último evento es un bloqueo por pago (para Finanzas). */
export async function clientesBloqueadosPorPago() {
  const [eventos] = await db.query(
    `SELECT accion FROM historial
     WHERE accion LIKE CONCAT(?, '%') OR accion LIKE CONCAT(?, '%')
     ORDER BY fecha ASC, id ASC`,
    [escaparLike(`${TEXTO_BLOQUEO} · cliente #`), escaparLike(`${TEXTO_RECUPERADO} · cliente #`)]
  );
  const ultimo = new Map();
  eventos.forEach(({ accion }) => {
    const m = accion.match(/· cliente #(\d+) ·/);
    if (m) ultimo.set(Number(m[1]), accion.startsWith(TEXTO_BLOQUEO));
  });
  return new Set([...ultimo].filter(([, bloqueado]) => bloqueado).map(([id]) => id));
}

/**
 * Tarea periódica:
 *  1. Bloquea (activo → inactivo) a los clientes ACTIVOS que llegaron a su fecha
 *     de corte sin pago nuevo, el mismo día aunque no intenten entrar.
 *  2. Reactiva a los bloqueados por pago que ya están al corriente
 *     (respaldo por si el pago se capturó por otra vía).
 */
export async function registrarBloqueosDelDia() {
  if (!bloqueoPagosActivo()) return;
  try {
    const [filas] = await db.query(
      `SELECT u.id, u.nombre, u.apellido,
              DATE_FORMAT(c.fecha_pago, '%Y-%m-%d') AS ultimo_pago,
              DATE_FORMAT(DATE_ADD(c.fecha_pago, INTERVAL 1 MONTH), '%Y-%m-%d') AS corte
       FROM usuarios u
       JOIN contabilidad c ON c.id = ${ultimoPagoSql("u.id")}
       WHERE u.rol = 'cliente' AND u.estatus = 'activo'
         AND DATE_ADD(c.fecha_pago, INTERVAL 1 MONTH) <= ${HOY_CANCUN_SQL}`
    );
    let bloqueos = 0;
    for (const f of filas) {
      const nombre = `${f.nombre || ""} ${f.apellido || ""}`.trim();
      if (await aplicarBloqueo({ clienteId: f.id, nombre, corte: f.corte, ultimoPago: f.ultimo_pago })) bloqueos += 1;
    }

    let recuperados = 0;
    for (const clienteId of await clientesBloqueadosPorPago()) {
      if (await registrarRecuperacion({ clienteId })) recuperados += 1;
    }

    if (bloqueos || recuperados) {
      console.log(`🔒 Bloqueo por pago: ${bloqueos} cliente(s) pasados a inactivo, ${recuperados} reactivado(s)`);
    }
  } catch (err) {
    console.error("⚠️ Error revisando bloqueos por falta de pago:", err.message);
  }
}

/**
 * Para clientes ACTIVOS (login, reservar, sesión abierta): ¿deben quedar
 * bloqueados por falta de pago? Si sí, aplica el bloqueo (→ inactivo).
 * Solo aplica a clientes; el personal e instructoras nunca se bloquean aquí.
 * Si la consulta falla, NO bloquea (para no dejar fuera a nadie por un error).
 * @returns {Promise<null | {corte: string, mensaje: string}>}
 */
export async function bloqueoPorPago({ id, rol }) {
  if (!bloqueoPagosActivo() || (rol || "cliente") !== "cliente") return null;
  try {
    const s = await situacionPago(id);
    if (!s.bloqueado) return null;
    const ev = await ultimoEventoAcceso(id);
    // El personal lo reactivó a mano después del bloqueo: se respeta.
    if (ev?.tipo === "bloqueo" && (await cambioManualDespues(id, ev.id))) return null;
    await aplicarBloqueo({ clienteId: id, nombre: s.nombre, corte: s.corte, ultimoPago: s.ultimoPago });
    return { corte: s.corte, mensaje: mensajeBloqueo(s.corte) };
  } catch (err) {
    console.error("⚠️ No se pudo revisar el pago del cliente", id, err.message);
    return null;
  }
}

/**
 * Para clientes INACTIVOS en el login: si están inactivos por el bloqueo de pago
 * (no por decisión del personal), devuelve el motivo; y si ya están al corriente
 * los reactiva en ese momento.
 * @returns {Promise<null | {reactivado: true} | {corte: string, mensaje: string}>}
 */
export async function revisarInactivoPorPago({ id, rol }) {
  if (!bloqueoPagosActivo() || (rol || "cliente") !== "cliente") return null;
  try {
    const ev = await ultimoEventoAcceso(id);
    if (ev?.tipo !== "bloqueo" || (await cambioManualDespues(id, ev.id))) return null;
    const s = await situacionPago(id);
    if (!s.bloqueado) return (await registrarRecuperacion({ clienteId: id })) ? { reactivado: true } : null;
    return { corte: s.corte, mensaje: mensajeBloqueo(s.corte) };
  } catch (err) {
    console.error("⚠️ No se pudo revisar el pago del cliente inactivo", id, err.message);
    return null;
  }
}
