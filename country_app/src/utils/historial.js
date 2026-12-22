import { obtenerUsernameToken } from "./sesion"

// Únicas cuentas que ven el historial de cambios (el backend lo valida también).
export const USUARIOS_HISTORIAL = ["admin", "nash.farfay"]

export const puedeVerHistorial = () =>
  USUARIOS_HISTORIAL.includes(String(obtenerUsernameToken() || "").toLowerCase())
