// src/utils/sesion.js
// Punto único de acceso a la sesión guardada en sessionStorage.

const CLAVE_USUARIO = "user";
const CLAVE_TOKEN = "token";

export const guardarSesion = ({ user, token }) => {
  sessionStorage.setItem(CLAVE_USUARIO, JSON.stringify(user));
  if (token) sessionStorage.setItem(CLAVE_TOKEN, token);
};

export const obtenerToken = () => sessionStorage.getItem(CLAVE_TOKEN);

/**
 * Username guardado en el token de sesión (el objeto `user` no lo trae).
 * Solo sirve para decidir qué mostrar en pantalla: el permiso real lo valida
 * el backend al verificar la firma del token.
 */
export const obtenerUsernameToken = () => {
  const token = obtenerToken();
  if (!token) return null;
  try {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)
        .join("")
    );
    return JSON.parse(json).username || null;
  } catch {
    return null;
  }
};

export const obtenerUsuario = () => {
  const crudo = sessionStorage.getItem(CLAVE_USUARIO);
  if (!crudo) return null;
  try {
    return JSON.parse(crudo);
  } catch {
    sessionStorage.removeItem(CLAVE_USUARIO);
    return null;
  }
};

// Hay sesión válida solo si están el usuario y el token: sin token el backend
// rechaza las rutas protegidas, así que un `user` suelto no sirve de nada.
export const haySesion = () => Boolean(obtenerUsuario() && obtenerToken());

export const cerrarSesion = () => {
  sessionStorage.clear();
};
