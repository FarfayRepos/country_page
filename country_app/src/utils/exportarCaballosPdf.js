// src/utils/exportarCaballosPdf.js
// PDF de la lista de caballos de Contabilidad con los filtros aplicados.
import { generarReportePdf, fechaCorta, plural } from "./reportePdf";

const ESTATUS = {
  publico: "Público",
  privado: "Privado",
  renta: "Renta",
  media_renta: "Media renta",
};

const DISPONIBILIDAD = {
  disponible: "Disponible",
  no_disponible: "No disponible",
};

const COLUMNAS = [
  { titulo: "Nombre", ancho: 30 },
  { titulo: "Propietario", ancho: 36 },
  { titulo: "Disponibilidad", ancho: 28 },
  { titulo: "Estatus", ancho: 22 },
  { titulo: "Especialidades", ancho: 36 },
  { titulo: "Rentado a", ancho: 40 },
  { titulo: "Descripción" },
];

const capitalizar = (t = "") => t.charAt(0).toUpperCase() + t.slice(1);

const especialidades = (valor) => {
  const lista = Array.isArray(valor) ? valor : String(valor || "").split(",");
  const limpias = lista.map((e) => e.trim()).filter(Boolean).map(capitalizar);
  return limpias.length ? limpias.join(", ") : "-";
};

const renta = (c) => {
  if (!c.renta_cliente_nombre) return "-";
  const fechas = c.renta_fecha_inicio || c.renta_fecha_fin
    ? `\n${fechaCorta(c.renta_fecha_inicio)} - ${fechaCorta(c.renta_fecha_fin)}`
    : "";
  return `${c.renta_cliente_nombre}${fechas}`;
};

const aFilas = (lista) =>
  lista.map((c) => [
    c.nombre || "-",
    c.propietario_nombre || "Sin propietario",
    DISPONIBILIDAD[c.disponibilidad] || c.disponibilidad || "-",
    ESTATUS[c.estatus] || c.estatus || "-",
    especialidades(c.especialidad),
    renta(c),
    c.descripcion || "-",
  ]);

/**
 * @param {Array} caballos  Lista ya filtrada (filteredCaballos)
 * @param {Object} filtros  { busqueda, disponibilidad, estatus, especialidad }
 */
export function exportarCaballosPdf(caballos, filtros = {}) {
  const textoFiltros = [
    `Disponibilidad: ${DISPONIBILIDAD[filtros.disponibilidad] || "Todas"}`,
    `Estatus: ${ESTATUS[filtros.estatus] || "Todos"}`,
    `Especialidad: ${filtros.especialidad ? capitalizar(filtros.especialidad) : "Todas"}`,
  ];
  if (filtros.busqueda) textoFiltros.push(`Búsqueda: "${filtros.busqueda}"`);

  // Con "Todos los estatus" se agrupa por estatus, en el orden del filtro
  const grupos = filtros.estatus
    ? undefined
    : [...Object.keys(ESTATUS), ""].map((clave) => {
        const lista = caballos.filter((c) => (ESTATUS[c.estatus] ? c.estatus : "") === clave);
        return {
          titulo: `${ESTATUS[clave] || "Sin estatus"}  ·  ${plural(lista.length, "caballo")}`,
          filas: aFilas(lista),
        };
      });

  const disponibles = caballos.filter((c) => c.disponibilidad === "disponible").length;

  return generarReportePdf({
    titulo: "Reporte de caballos",
    filtros: textoFiltros,
    conteo: plural(caballos.length, "caballo"),
    columnas: COLUMNAS,
    filas: grupos ? undefined : aFilas(caballos),
    grupos,
    pie: {
      texto: `Total: ${plural(caballos.length, "caballo")}  ·  ${disponibles} disponible${disponibles !== 1 ? "s" : ""}  ·  ${caballos.length - disponibles} no disponible${caballos.length - disponibles !== 1 ? "s" : ""}`,
    },
    vacio: "No hay caballos con los filtros aplicados.",
    archivo: `caballos_${filtros.estatus || "todos"}`,
  });
}
