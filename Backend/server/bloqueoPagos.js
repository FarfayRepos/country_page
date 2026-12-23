import db from "./db.js";
import { registrarHistorial } from "./historial.js";

// ============================================================================
// Bloqueo por falta de pago (solo clientes).
//
// Regla: la fecha de corte es el último pago "pagado" + 1 mes. Desde el mismo
// día de corte el cliente tiene el pago VENCIDO.
//
//   Último pago 21/11/2026  →  corte 21/12/2026  →  vencido desde el 21/12.
//
// El bloqueo NO es automático: un cliente con el pago vencido sigue entrando
// normalmente hasta que Admin o nash.farfay presionan "Bloquear clientes con
// pago vencido" en Historial. En ese momento:
//   - los clientes elegidos pasan de "activo" a "inactivo" (se ve así en el panel),
//   - ya no pueden iniciar sesión ni reservar (se les explica el motivo).
// En cuanto se registra su pago, el sistema los regresa a "activo".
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
 * registro en historial a nombre de quien presionó el botón (`actor`).
 * No hace nada si el cliente no está activo.
 * (El texto conserva el inicio "Bloqueo automático por falta de pago" porque
 * así se reconocen los bloqueos en el historial, también los anteriores.)
 */
async function aplicarBloqueo({ clienteId, nombre, corte, ultimoPago, actor }) {
  try {
    const [r] = await db.query(
      "UPDATE usuarios SET estatus = 'inactivo' WHERE id = ? AND rol = 'cliente' AND estatus = 'activo'",
      [clienteId]
    );
    if (!r.affectedRows) return false;
    await registrarHistorial(
      actor?.id ?? null,
      `${prefijo(TEXTO_BLOQUEO, clienteId)}corte ${fechaCorta(corte)} · ${nombre || "sin nombre"} · ` +
        `último pago ${fechaCorta(ultimoPago)} · estatus activo → inactivo · por ${actor?.username || "Sistema"}`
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

// Uso de la plataforma: se mide con las reservas (lo que el cliente hace en la
// app y queda registrado). "Usa la plataforma" = hizo alguna reserva en los
// últimos DIAS_USO días o tiene una clase próxima reservada.
export const DIAS_USO = 30;

/**
 * Clientes ACTIVOS que hoy tienen el pago vencido (siguen entrando porque el
 * bloqueo no se ha aplicado). `reactivadoAMano`: ya los habían bloqueado por
 * pago y el personal (o la reactivación general) los reactivó después.
 * `uso`: si están usando la plataforma (ver DIAS_USO).
 */
export async function clientesConPagoVencido() {
  const [filas] = await db.query(
    `SELECT u.id, TRIM(CONCAT(IFNULL(u.nombre, ''), ' ', IFNULL(u.apellido, ''))) AS nombre, u.tipo_cliente,
            DATE_FORMAT(c.fecha_pago, '%Y-%m-%d') AS ultimo_pago,
            DATE_FORMAT(DATE_ADD(c.fecha_pago, INTERVAL 1 MONTH), '%Y-%m-%d') AS corte,
            DATEDIFF(${HOY_CANCUN_SQL}, DATE_ADD(c.fecha_pago, INTERVAL 1 MONTH)) AS dias_vencido,
            DATE_FORMAT(r.ultima_reserva, '%Y-%m-%d') AS ultima_reserva,
            IFNULL(r.reservas_recientes, 0) AS reservas_recientes,
            DATE_FORMAT(r.proxima_clase, '%Y-%m-%d') AS proxima_clase
     FROM usuarios u
     JOIN contabilidad c ON c.id = ${ultimoPagoSql("u.id")}
     LEFT JOIN (
       SELECT cliente_id,
              MAX(created_at) AS ultima_reserva,
              SUM(created_at >= ${HOY_CANCUN_SQL} - INTERVAL ${DIAS_USO} DAY) AS reservas_recientes,
              MIN(CASE WHEN fecha >= ${HOY_CANCUN_SQL} AND estatus IN ('pendiente', 'confirmada') THEN fecha END) AS proxima_clase
       FROM reservas GROUP BY cliente_id
     ) r ON r.cliente_id = u.id
     WHERE u.rol = 'cliente' AND u.estatus = 'activo'
       AND DATE_ADD(c.fecha_pago, INTERVAL 1 MONTH) <= ${HOY_CANCUN_SQL}
     ORDER BY corte ASC, nombre ASC`
  );
  const bloqueados = await clientesBloqueadosPorPago();
  return filas.map((f) => ({
    id: f.id,
    nombre: f.nombre,
    tipoCliente: f.tipo_cliente || "",
    ultimoPago: f.ultimo_pago,
    corte: f.corte,
    diasVencido: Number(f.dias_vencido) || 0,
    reactivadoAMano: bloqueados.has(f.id),
    uso: {
      activo: Number(f.reservas_recientes) > 0 || Boolean(f.proxima_clase),
      ultimaReserva: f.ultima_reserva || null,
      reservasRecientes: Number(f.reservas_recientes) || 0,
      proximaClase: f.proxima_clase || null,
    },
  }));
}

/**
 * Botón "Bloquear clientes con pago vencido" (Historial): bloquea a los clientes
 * de `ids` que SIGUEN activos y con el pago vencido en este momento (se vuelve a
 * comprobar aquí; un id que ya pagó o ya no está activo se omite).
 * @returns {Promise<{bloqueados: Array<{id, nombre}>, omitidos: number}>}
 */
export async function bloquearClientesVencidos({ ids, actor }) {
  const pedidos = new Set(ids.map(Number));
  const vencidos = (await clientesConPagoVencido()).filter((c) => pedidos.has(c.id));
  const bloqueados = [];
  for (const c of vencidos) {
    if (await aplicarBloqueo({ clienteId: c.id, nombre: c.nombre, corte: c.corte, ultimoPago: c.ultimoPago, actor })) {
      bloqueados.push({ id: c.id, nombre: c.nombre });
    }
  }
  return { bloqueados, omitidos: pedidos.size - bloqueados.length };
}

/**
 * Tarea periódica: reactiva a los bloqueados por pago que ya están al corriente
 * (respaldo por si el pago se capturó por otra vía). Ya NO bloquea a nadie:
 * el bloqueo solo se aplica con el botón de Historial.
 */
export async function revisarAccesosRecuperados() {
  if (!bloqueoPagosActivo()) return;
  try {
    let recuperados = 0;
    for (const clienteId of await clientesBloqueadosPorPago()) {
      if (await registrarRecuperacion({ clienteId })) recuperados += 1;
    }
    if (recuperados) console.log(`🔓 Bloqueo por pago: ${recuperados} cliente(s) reactivado(s) al estar al corriente`);
  } catch (err) {
    console.error("⚠️ Error revisando accesos recuperados por pago:", err.message);
  }
}

/**
 * Para una sesión de cliente (reservar, sesión abierta): ¿está bloqueado por
 * falta de pago? Solo si el bloqueo YA se aplicó (cliente inactivo por pago y
 * todavía sin pagar). Un cliente ACTIVO nunca se bloquea aquí, aunque deba.
 * Si la consulta falla, NO bloquea (para no dejar fuera a nadie por un error).
 * @returns {Promise<null | {corte: string, mensaje: string}>}
 */
export async function bloqueoPorPago({ id, rol }) {
  if (!bloqueoPagosActivo() || (rol || "cliente") !== "cliente") return null;
  try {
    const [[u]] = await db.query("SELECT estatus FROM usuarios WHERE id = ?", [id]);
    if (!u || (u.estatus || "").toLowerCase() !== "inactivo") return null;
    const r = await revisarInactivoPorPago({ id, rol });
    return r?.mensaje ? { corte: r.corte, mensaje: r.mensaje } : null;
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
