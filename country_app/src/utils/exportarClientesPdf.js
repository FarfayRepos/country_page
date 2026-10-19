// src/utils/exportarClientesPdf.js
// PDF de la lista de clientes de Contabilidad con los filtros aplicados.
import { generarReportePdf, fechaCorta, moneda, plural } from "./reportePdf";

const NIVELES = {
  iniciacion: "Iniciación",
  ponyclub: "Ponyclub",
  paseo: "Paseo",
  intermedio: "Intermedio",
  avanzado: "Avanzado",
};

const COLUMNAS = [
  { titulo: "Nombre", ancho: 52 },
  { titulo: "Email", ancho: 62 },
  { titulo: "Estado", ancho: 22 },
  { titulo: "Nivel", ancho: 25 },
  { titulo: "Mensualidad", ancho: 26, align: "right" },
  { titulo: "Último pago", ancho: 27, align: "center" },
  { titulo: "Próximo pago", align: "center" },
];
const COL_MENSUALIDAD = 4;

const sumaMensualidades = (lista) => lista.reduce((suma, c) => suma + (parseFloat(c.monthlyFee) || 0), 0);

const aFilas = (lista) =>
  lista.map((c) => [
    c.name || "-",
    c.email || "Sin correo",
    c.status || "-",
    NIVELES[c.tipo_nivel] || "-",
    moneda(c.monthlyFee),
    fechaCorta(c.lastPaymentDate),
    fechaCorta(c.proximaFecha),
  ]);

/**
 * @param {Array} clientes  Lista ya filtrada (filteredMembers)
 * @param {Object} filtros  { busqueda, estado, nivel, soloVencidos }
 */
export function exportarClientesPdf(clientes, filtros = {}) {
  const textoFiltros = [
    `Estado: ${filtros.estado || "Todos"}`,
    `Nivel: ${filtros.nivel ? NIVELES[filtros.nivel] || filtros.nivel : "Todos"}`,
  ];
  if (filtros.busqueda) textoFiltros.push(`Búsqueda: "${filtros.busqueda}"`);
  if (filtros.soloVencidos) textoFiltros.push("Solo pagos vencidos");

  // Con "Todos los niveles" se agrupa por nivel, en el orden del filtro
  const grupos = filtros.nivel
    ? undefined
    : [...Object.keys(NIVELES), ""].map((clave) => {
        const titulo = NIVELES[clave] || "Sin nivel asignado";
        const lista = clientes.filter((c) => (NIVELES[c.tipo_nivel] ? c.tipo_nivel : "") === clave);
        return {
          titulo: `${titulo}  ·  ${plural(lista.length, "cliente")}`,
          filas: aFilas(lista),
          pie: { texto: `Subtotal ${titulo}`, columna: COL_MENSUALIDAD, valor: moneda(sumaMensualidades(lista)) },
        };
      });

  return generarReportePdf({
    titulo: "Reporte de clientes",
    filtros: textoFiltros,
    conteo: plural(clientes.length, "cliente"),
    columnas: COLUMNAS,
    filas: grupos ? undefined : aFilas(clientes),
    grupos,
    pie: {
      texto: grupos ? `Total general  ·  ${plural(clientes.length, "cliente")}` : "Total mensualidades",
      columna: COL_MENSUALIDAD,
      valor: moneda(sumaMensualidades(clientes)),
    },
    vacio: "No hay clientes con los filtros aplicados.",
    archivo: `clientes_${filtros.nivel || "todos"}`,
  });
}
