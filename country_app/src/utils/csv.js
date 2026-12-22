// src/utils/csv.js
// Genera y descarga archivos CSV listos para abrir en Excel:
// - UTF-8 con BOM, para que Excel respete acentos y "ñ".
// - Separador coma y fin de línea CRLF.
// - Números sin separador de miles ni símbolo (1500.00), para poder sumarlos.
// - Fechas en formato YYYY-MM-DD, que Excel reconoce como fecha.

const BOM = "\uFEFF";

/** Escapa una celda: comillas dobles y protección contra fórmulas (=, +, -, @). */
const celda = (valor) => {
  if (valor === null || valor === undefined) return "";
  if (typeof valor === "number") return Number.isFinite(valor) ? String(valor) : "";
  let texto = String(valor);
  if (texto.length > 1 && /^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[",\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
};

/** Monto como número con 2 decimales (sin "$" ni comas) para que Excel lo sume. */
export const numeroCsv = (valor) => {
  const num = parseFloat(valor);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : "";
};

/** Fecha local en formato YYYY-MM-DD. */
const hoyISO = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * Descarga un CSV.
 * @param {string}   archivo   Nombre base (sin fecha ni extensión)
 * @param {string[]} columnas  Encabezados
 * @param {Array[]}  filas     Filas con valores (números como number, fechas como YYYY-MM-DD)
 */
export function descargarCsv(archivo, columnas, filas) {
  const contenido = BOM + [columnas, ...filas].map((fila) => fila.map(celda).join(",")).join("\r\n") + "\r\n";
  const blob = new Blob([contenido], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = `${archivo}_${hoyISO()}.csv`;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
