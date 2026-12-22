import db from "./db.js";
import { registrarHistorial } from "./historial.js";

// ============================================================================
// Bloqueo automático por falta de pago (solo clientes).
//
// Regla: la fecha de corte es el último pago "pagado" + 1 mes. Desde el mismo
// día de corte, si no hay un pago nuevo registrado, el cliente no puede
// iniciar sesión ni reservar. En cuanto se registra el pago, vuelve a tener
// acceso (no se modifica su estatus en `usuarios`).
//
//   Último pago 21/11/2026  →  corte 21/12/2026  →  bloqueado desde el 21/12.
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

// ---------- Historial de bloqueos y recuperaciones de acceso ----------
// Cada cliente alterna entre dos eventos en `historial`:
//   "Bloqueo automático por falta de pago · cliente #ID · ..."  (lo registra el Sistema)
//   "Acceso recuperado por pago registrado · cliente #ID · ..." (quien registró el pago,
//                                                               o el Sistema si lo detecta la revisión)
// Un bloqueo se registra solo si el último evento del cliente no es ya un bloqueo, y una
// recuperación solo si el último evento es un bloqueo. Así no se duplican registros.
export const TEXTO_BLOQUEO = "Bloqueo automático por falta de pago";
export const TEXTO_RECUPERADO = "Acceso recuperado por pago registrado";
const prefijo = (texto, clienteId) => `${texto} · cliente #${clienteId} · `;
const escaparLike = (t) => t.replace(/[\\%_]/g, "\\$&");

/** Último evento de acceso del cliente en el historial: "bloqueo" | "recuperado" | null. */
async function ultimoEventoAcceso(clienteId) {
  const [filas] = await db.query(
    `SELECT accion FROM historial
     WHERE accion LIKE CONCAT(?, '%') OR accion LIKE CONCAT(?, '%')
     ORDER BY fecha DESC, id DESC LIMIT 1`,
    [escaparLike(prefijo(TEXTO_BLOQUEO, clienteId)), escaparLike(prefijo(TEXTO_RECUPERADO, clienteId))]
  );
  if (!filas.length) return null;
  return filas[0].accion.startsWith(TEXTO_BLOQUEO) ? "bloqueo" : "recuperado";
}

/**
 * Registra el bloqueo de un cliente (usuario_id = NULL: lo hizo el sistema),
 * salvo que ya esté registrado como bloqueado.
 */
export async function registrarBloqueo({ clienteId, nombre, corte, ultimoPago }) {
  try {
    if ((await ultimoEventoAcceso(clienteId)) === "bloqueo") return false;
    await registrarHistorial(
      null,
      `${prefijo(TEXTO_BLOQUEO, clienteId)}corte ${fechaCorta(corte)} · ${nombre || "sin nombre"} · ` +
        `último pago ${fechaCorta(ultimoPago)} · por Sistema`
    );
    return true;
  } catch (err) {
    console.error("⚠️ No se pudo registrar el bloqueo en historial:", err.message);
    return false;
  }
}

/**
 * Si el cliente estaba registrado como bloqueado y ya no lo está (se registró o
 * corrigió un pago), registra que recuperó el acceso.
 * @param {{clienteId:number, actor?:{id:number, username:string}}} datos
 *   actor = quien registró el pago; sin actor se registra como Sistema.
 */
export async function registrarRecuperacion({ clienteId, actor = null }) {
  if (!bloqueoPagosActivo() || !clienteId) return false;
  try {
    if ((await ultimoEventoAcceso(clienteId)) !== "bloqueo") return false;
    const s = await situacionPago(clienteId);
    if (s.bloqueado) return false;
    const detalle = s.corte
      ? `nuevo corte ${fechaCorta(s.corte)} · último pago ${fechaCorta(s.ultimoPago)}`
      : "sin pagos registrados";
    await registrarHistorial(
      actor?.id ?? null,
      `${prefijo(TEXTO_RECUPERADO, clienteId)}${s.nombre || "sin nombre"} · ${detalle} · ` +
        `por ${actor?.username || "Sistema"}`
    );
    return true;
  } catch (err) {
    console.error("⚠️ No se pudo registrar la recuperación de acceso:", err.message);
    return false;
  }
}

/**
 * Tarea periódica:
 *  1. Registra a los clientes ACTIVOS que llegaron a su fecha de corte sin pago
 *     nuevo (el mismo día, aunque no intenten entrar).
 *  2. Registra como recuperados a los que estaban bloqueados y ya no lo están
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
      if (await registrarBloqueo({ clienteId: f.id, nombre, corte: f.corte, ultimoPago: f.ultimo_pago })) bloqueos += 1;
    }

    // Clientes cuyo último evento es un bloqueo: ¿siguen bloqueados?
    const [eventos] = await db.query(
      `SELECT accion FROM historial
       WHERE accion LIKE CONCAT(?, '%') OR accion LIKE CONCAT(?, '%')
       ORDER BY fecha ASC, id ASC`,
      [escaparLike(`${TEXTO_BLOQUEO} · cliente #`), escaparLike(`${TEXTO_RECUPERADO} · cliente #`)]
    );
    const ultimo = new Map();
    eventos.forEach(({ accion }) => {
      const m = accion.match(/· cliente #(\d+) ·/);
      if (m) ultimo.set(Number(m[1]), accion.startsWith(TEXTO_BLOQUEO) ? "bloqueo" : "recuperado");
    });
    let recuperados = 0;
    for (const [clienteId, tipo] of ultimo) {
      if (tipo === "bloqueo" && (await registrarRecuperacion({ clienteId }))) recuperados += 1;
    }

    if (bloqueos || recuperados) {
      console.log(`🔒 Historial de acceso: ${bloqueos} bloqueo(s), ${recuperados} recuperación(es) registradas`);
    }
  } catch (err) {
    console.error("⚠️ Error revisando bloqueos por falta de pago:", err.message);
  }
}

/**
 * Revisa si un usuario debe quedar bloqueado por falta de pago.
 * Solo aplica a clientes; el personal e instructoras nunca se bloquean aquí.
 * Si la consulta falla, NO bloquea (para no dejar fuera a nadie por un error).
 * @returns {Promise<null | {corte: string, mensaje: string}>}
 */
export async function bloqueoPorPago({ id, rol }) {
  if (!bloqueoPagosActivo() || (rol || "cliente") !== "cliente") return null;
  try {
    const s = await situacionPago(id);
    if (!s.bloqueado) return null;
    // Por si la tarea periódica aún no lo registró (o está desactivada).
    await registrarBloqueo({ clienteId: id, nombre: s.nombre, corte: s.corte, ultimoPago: s.ultimoPago });
    return { corte: s.corte, mensaje: mensajeBloqueo(s.corte) };
  } catch (err) {
    console.error("⚠️ No se pudo revisar el pago del cliente", id, err.message);
    return null;
  }
}
