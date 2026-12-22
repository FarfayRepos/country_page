import db from "./db.js";

// Bitácora de acciones del personal en la tabla `historial`
// (id, usuario_id, accion, fecha).
//   - usuario_id: quién hizo la acción (id del token de sesión).
//   - accion: texto descriptivo (máx. 255 caracteres).
//
// Nunca debe romper la operación principal: si falla el registro solo se
// escribe en consola.
export async function registrarHistorial(usuarioId, accion) {
  try {
    await db.query(
      "INSERT INTO historial (usuario_id, accion, fecha) VALUES (?, ?, NOW())",
      [usuarioId ?? null, String(accion).slice(0, 255)]
    );
  } catch (err) {
    console.error("⚠️ No se pudo registrar en historial:", err.message);
  }
}
