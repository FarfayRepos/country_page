// src/utils/exportarReservasPdf.js
// PDF de las reservas de Contabilidad con el periodo y los filtros aplicados.
import { generarReportePdf, plural } from "./reportePdf";

const ESTADOS = {
  pendiente: "Pendiente",
  confirmada: "Confirmada",
  completada: "Completada",
  cancelada: "Cancelada",
};

const TIPOS = {
  propietario: "Propietario",
  renta: "Renta",
  media_renta: "Media renta",
};

const COLUMNAS = [
  { titulo: "Horario", ancho: 24, align: "center" },
  { titulo: "Cliente", ancho: 50 },
  { titulo: "Instructora", ancho: 46 },
  { titulo: "Caballo", ancho: 34 },
  { titulo: "Clase", ancho: 30 },
  { titulo: "Tipo", ancho: 26 },
  { titulo: "Estado" },
];

const capitalizar = (t = "") => t.charAt(0).toUpperCase() + t.slice(1);
const hora = (t) => (t ? String(t).substring(0, 5) : "");
const soloFecha = (f) => String(f || "").split("T")[0];

/** "2026-10-19" → "Lunes, 19 de octubre de 2026" */
const fechaLarga = (iso) => {
  const [a, m, d] = iso.split("-").map(Number);
  const fecha = new Date(a, m - 1, d);
  if (isNaN(fecha.getTime())) return "Sin fecha";
  return capitalizar(fecha.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
};

const nombre = (n, a) => (n && a ? `${n} ${a}` : "");

const aFilas = (lista) =>
  lista.map((r) => [
    [hora(r.hora_inicio), hora(r.hora_fin)].filter(Boolean).join(" - ") || "-",
    nombre(r.cliente_nombre, r.cliente_apellido) || "Sin cliente",
    nombre(r.instructora_nombre, r.instructora_apellido) || "Sin instructora",
    r.caballo_nombre || "Sin caballo",
    r.clase_nombre ? capitalizar(r.clase_nombre) : "Sin clase",
    TIPOS[r.tipo] || "Normal",
    ESTADOS[r.estatus] || r.estatus || "-",
  ]);

const resumenEstados = (lista) =>
  Object.entries(ESTADOS)
    .map(([clave, etiqueta]) => {
      const n = lista.filter((r) => r.estatus === clave).length;
      return n ? `${n} ${etiqueta.toLowerCase()}${n !== 1 ? "s" : ""}` : null;
    })
    .filter(Boolean)
    .join("  ·  ");

/**
 * @param {Array} reservas  Lista ya filtrada (filteredReservas)
 * @param {Object} filtros  { periodo, busqueda, estado, clase, instructora, caballo }
 */
export function exportarReservasPdf(reservas, filtros = {}) {
  const textoFiltros = [
    `Periodo: ${filtros.periodo || "-"}`,
    `Estado: ${ESTADOS[filtros.estado] || "Todos"}`,
  ];
  if (filtros.clase) textoFiltros.push(`Clase: ${capitalizar(filtros.clase)}`);
  if (filtros.instructora) textoFiltros.push(`Instructora: ${filtros.instructora}`);
  if (filtros.caballo) textoFiltros.push(`Caballo: ${filtros.caballo}`);
  if (filtros.busqueda) textoFiltros.push(`Búsqueda: "${filtros.busqueda}"`);

  const ordenadas = [...reservas].sort((a, b) =>
    `${soloFecha(a.fecha)} ${a.hora_inicio || ""}`.localeCompare(`${soloFecha(b.fecha)} ${b.hora_inicio || ""}`)
  );

  // Si el periodo abarca varios días se agrupa por fecha
  const fechas = [...new Set(ordenadas.map((r) => soloFecha(r.fecha)))];
  const grupos = fechas.length > 1
    ? fechas.map((f) => {
        const lista = ordenadas.filter((r) => soloFecha(r.fecha) === f);
        return { titulo: `${fechaLarga(f)}  ·  ${plural(lista.length, "reserva")}`, filas: aFilas(lista) };
      })
    : undefined;

  const resumen = resumenEstados(ordenadas);

  return generarReportePdf({
    titulo: fechas.length === 1 ? `Reservas del ${fechaLarga(fechas[0]).toLowerCase()}` : "Reporte de reservas",
    filtros: textoFiltros,
    conteo: plural(reservas.length, "reserva"),
    columnas: COLUMNAS,
    filas: grupos ? undefined : aFilas(ordenadas),
    grupos,
    pie: { texto: `Total: ${plural(reservas.length, "reserva")}${resumen ? `  ·  ${resumen}` : ""}` },
    vacio: "No hay reservas con los filtros aplicados.",
    archivo: "reservas",
  });
}
