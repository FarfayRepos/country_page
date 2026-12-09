// src/utils/moneda.js
// Formato único para mostrar montos en la plataforma. Todos los montos que se
// guardan están en pesos mexicanos, y se muestran siempre con la moneda
// explícita ("$1,500 MXN") para que no se confundan con dólares.

export const MONEDA = "MXN";

const formatoEntero = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 0 });
const formatoCentavos = new Intl.NumberFormat("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1500 → "1,500"; 2500.5 → "2,500.50" (sin símbolo ni moneda). */
export const formatearNumero = (valor) => {
  if (valor === null || valor === undefined || valor === "") return "";
  const num = parseFloat(valor);
  if (isNaN(num)) return "";
  return Number.isInteger(num) ? formatoEntero.format(num) : formatoCentavos.format(num);
};

/** 1500 → "$1,500 MXN". Devuelve `vacio` si el valor no es un número. */
export const formatearMoneda = (valor, vacio = "") => {
  const numero = formatearNumero(valor);
  return numero ? `$${numero} ${MONEDA}` : vacio;
};
