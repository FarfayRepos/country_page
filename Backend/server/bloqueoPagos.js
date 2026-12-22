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

// ---------- Historial de bloqueos automáticos ----------
// Se registra UNA vez por cliente y fecha de corte. El prefijo (cliente + corte)
// sirve para no duplicar el registro aunque el cliente intente entrar varias veces.
const prefijoBloqueo = (clienteId, corte) =>
  `Bloqueo automático por falta de pago · cliente #${clienteId} · corte ${fechaCorta(corte)}`;

/**
 * Registra en `historial` el bloqueo de un cliente si aún no existe para ese corte.
 * usuario_id = NULL (lo hizo el sistema, no una persona).
 */
export async function registrarBloqueo({ clienteId, nombre, corte, ultimoPago }) {
  try {
    const prefijo = prefijoBloqueo(clienteId, corte);
    const [ya] = await db.query(
      "SELECT 1 FROM historial WHERE accion LIKE CONCAT(?, '%') LIMIT 1",
      [prefijo.replace(/[\\%_]/g, "\\$&")]
    );
    if (ya.length) return false;
    await registrarHistorial(
      null,
      `${prefijo} · ${nombre || "sin nombre"} · último pago ${fechaCorta(ultimoPago)} · por Sistema`
    );
    return true;
  } catch (err) {
    console.error("⚠️ No se pudo registrar el bloqueo en historial:", err.message);
    return false;
  }
}

/**
 * Tarea periódica: registra en el historial a los clientes ACTIVOS que llegaron
 * a su fecha de corte sin pago nuevo. Así el bloqueo queda registrado el mismo
 * día aunque el cliente no intente entrar.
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
    let nuevos = 0;
    for (const f of filas) {
      const nombre = `${f.nombre || ""} ${f.apellido || ""}`.trim();
      if (await registrarBloqueo({ clienteId: f.id, nombre, corte: f.corte, ultimoPago: f.ultimo_pago })) nuevos += 1;
    }
    if (nuevos) console.log(`🔒 Bloqueos por falta de pago registrados en historial: ${nuevos}`);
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
