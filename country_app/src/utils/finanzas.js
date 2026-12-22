// src/utils/finanzas.js
// Lógica del módulo de Finanzas: filtros, cálculo de indicadores y armado de
// los reportes (CSV y PDF).
//
// Regla de consistencia: TODOS los totales (tarjetas, gráficas, tablas, CSV y
// PDF) salen de calcularResumen() sobre los mismos registros que devuelve
// /api/finanzas, así que siempre coinciden entre sí.
import { formatearMoneda } from "./moneda";
import { fechaCorta, plural } from "./reportePdf";
import { numeroCsv } from "./csv";

// Cuentas autorizadas (el backend lo valida de nuevo en /api/finanzas).
export const USUARIOS_REPORTES_FINANCIEROS = ["nash.farfay"];

export const NIVELES = {
  iniciacion: "Iniciación",
  ponyclub: "Ponyclub",
  paseo: "Paseo",
  intermedio: "Intermedio",
  avanzado: "Avanzado",
};
export const TIPOS_CLIENTE = { general: "General", propietario: "Propietario", renta: "Renta" };
export const METODOS = { efectivo: "Efectivo", transferencia: "Transferencia", link_pago: "Link de pago" };
export const ESTADOS_PAGO = { pagado: "Pagado", pendiente: "Pendiente", vencido: "Vencido" };
export const ESTATUS_CLIENTE = { activo: "Activos", inactivo: "Inactivos" };
export const PERIODOS = [
  ["todo", "Todo"],
  ["dia", "Día"],
  ["semana", "Semana"],
  ["mes", "Mes"],
  ["anio", "Año"],
  ["rango", "Rango"],
];

export const FILTROS_VACIOS = {
  periodo: "todo",
  dia: "",
  semana: "",
  mes: "",
  anio: "",
  desde: "",
  hasta: "",
  cliente_id: "",
  nivel: "",
  tipo_cliente: "",
  concepto: "",
  metodo: "",
  estado: "",
  estatus_cliente: "",
};

const etiqueta = (mapa, clave) => mapa[clave] || (clave ? clave.charAt(0).toUpperCase() + clave.slice(1) : "-");
export const nivelTexto = (n) => etiqueta(NIVELES, n);
export const tipoTexto = (t) => etiqueta(TIPOS_CLIENTE, t);
export const metodoTexto = (m) => etiqueta(METODOS, m);
export const estadoTexto = (e) => etiqueta(ESTADOS_PAGO, e);
export const estatusTexto = (e) => (e === "activo" ? "Activo" : e ? "Inactivo" : "-");
export const pct = (parte, total) => (total ? `${((parte / total) * 100).toFixed(1)}%` : "0%");

// ---------- Periodo ----------

const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const desdeIso = (s) => {
  const [a, m, d] = s.split("-").map(Number);
  return new Date(a, m - 1, d);
};

/** Convierte el periodo elegido en { desde, hasta } (YYYY-MM-DD). `hoy` viene del servidor. */
export function rangoDelPeriodo(f, hoy) {
  switch (f.periodo) {
    case "dia": {
      const dia = f.dia || hoy;
      return { desde: dia, hasta: dia };
    }
    case "semana": {
      // Semana de lunes a domingo que contiene la fecha elegida
      const base = desdeIso(f.semana || hoy);
      const lunes = new Date(base);
      lunes.setDate(base.getDate() - ((base.getDay() + 6) % 7));
      const domingo = new Date(lunes);
      domingo.setDate(lunes.getDate() + 6);
      return { desde: iso(lunes), hasta: iso(domingo) };
    }
    case "mes": {
      const [a, m] = (f.mes || hoy.slice(0, 7)).split("-").map(Number);
      return { desde: iso(new Date(a, m - 1, 1)), hasta: iso(new Date(a, m, 0)) };
    }
    case "anio": {
      const a = f.anio || hoy.slice(0, 4);
      return { desde: `${a}-01-01`, hasta: `${a}-12-31` };
    }
    case "rango": {
      const { desde, hasta } = f;
      if (desde && hasta && desde > hasta) return { desde: hasta, hasta: desde };
      return { desde: desde || undefined, hasta: hasta || undefined };
    }
    default:
      return {};
  }
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Texto legible del periodo, ej. "Noviembre 2026" o "01/11/2026 – 07/11/2026". */
export function textoPeriodo(f, hoy) {
  const { desde, hasta } = rangoDelPeriodo(f, hoy);
  if (f.periodo === "mes" && desde) {
    const [a, m] = desde.split("-").map(Number);
    return `${MESES[m - 1].charAt(0).toUpperCase()}${MESES[m - 1].slice(1)} ${a}`;
  }
  if (f.periodo === "anio" && desde) return `Año ${desde.slice(0, 4)}`;
  if (!desde && !hasta) return "Todo el historial";
  if (desde && !hasta) return `Desde ${fechaCorta(desde)}`;
  if (!desde && hasta) return `Hasta ${fechaCorta(hasta)}`;
  return desde === hasta ? fechaCorta(desde) : `${fechaCorta(desde)} – ${fechaCorta(hasta)}`;
}

/** Query string para /api/finanzas. */
export function aQuery(f, hoy) {
  const { desde, hasta } = rangoDelPeriodo(f, hoy);
  const params = new URLSearchParams();
  if (desde) params.set("desde", desde);
  if (hasta) params.set("hasta", hasta);
  ["cliente_id", "nivel", "tipo_cliente", "concepto", "metodo", "estado", "estatus_cliente"].forEach((k) => {
    if (f[k]) params.set(k, f[k]);
  });
  return params.toString();
}

/** Filtros activos (sin el periodo) como [{ clave, etiqueta, valor }]. */
export function filtrosActivos(f, catalogos) {
  const nombreCliente = catalogos?.clientes?.find((c) => String(c.id) === String(f.cliente_id))?.nombre;
  return [
    f.cliente_id && { clave: "cliente_id", etiqueta: "Cliente", valor: nombreCliente || `#${f.cliente_id}` },
    f.nivel && { clave: "nivel", etiqueta: "Nivel", valor: nivelTexto(f.nivel) },
    f.tipo_cliente && { clave: "tipo_cliente", etiqueta: "Tipo de cliente", valor: tipoTexto(f.tipo_cliente) },
    f.concepto && { clave: "concepto", etiqueta: "Concepto", valor: f.concepto },
    f.metodo && { clave: "metodo", etiqueta: "Método", valor: metodoTexto(f.metodo) },
    f.estado && { clave: "estado", etiqueta: "Estado de pago", valor: estadoTexto(f.estado) },
    f.estatus_cliente && { clave: "estatus_cliente", etiqueta: "Clientes", valor: ESTATUS_CLIENTE[f.estatus_cliente] },
  ].filter(Boolean);
}

// ---------- Indicadores ----------

const mesEtiqueta = (yyyyMm) => {
  const [a, m] = yyyyMm.split("-").map(Number);
  return `${MESES[m - 1].slice(0, 3)} ${a}`;
};

/**
 * Calcula todos los indicadores a partir de los registros de /api/finanzas.
 * "Cobrado" = pagos con estado "pagado". "Pendiente" = pagos "pendiente" o "vencido".
 */
export function calcularResumen(pagos = [], cuentas = []) {
  const cobrados = pagos.filter((p) => p.estado === "pagado");
  const porCobrar = pagos.filter((p) => p.estado === "pendiente" || p.estado === "vencido");
  const suma = (lista) => Math.round(lista.reduce((t, p) => t + p.monto, 0) * 100) / 100;

  const cobrado = suma(cobrados);
  const pendiente = suma(porCobrar);

  const agrupar = (lista, clave) => {
    const mapa = new Map();
    lista.forEach((p) => {
      const k = clave(p);
      if (!mapa.has(k)) mapa.set(k, []);
      mapa.get(k).push(p);
    });
    return mapa;
  };

  // Por mes (cobrado y pendiente)
  const meses = new Map();
  pagos.forEach((p) => {
    if (!p.fecha) return;
    const k = p.fecha.slice(0, 7);
    if (!meses.has(k)) meses.set(k, { mes: k, etiqueta: mesEtiqueta(k), cobrado: 0, pendiente: 0, pagos: 0, clientes: new Set() });
    const m = meses.get(k);
    if (p.estado === "pagado") {
      m.cobrado += p.monto;
      m.pagos += 1;
      m.clientes.add(p.cliente_id);
    } else if (p.estado === "pendiente" || p.estado === "vencido") {
      m.pendiente += p.monto;
    }
  });
  const porMes = [...meses.values()]
    .sort((a, b) => a.mes.localeCompare(b.mes))
    .map((m) => ({ ...m, cobrado: Math.round(m.cobrado * 100) / 100, pendiente: Math.round(m.pendiente * 100) / 100, clientes: m.clientes.size }));

  const porConcepto = [...agrupar(cobrados, (p) => p.categoria)]
    .map(([concepto, lista]) => ({ concepto, pagos: lista.length, cobrado: suma(lista) }))
    .sort((a, b) => b.cobrado - a.cobrado);

  const porMetodo = [...agrupar(cobrados, (p) => p.metodo)]
    .map(([metodo, lista]) => ({ metodo, pagos: lista.length, cobrado: suma(lista) }))
    .sort((a, b) => b.cobrado - a.cobrado);

  // Por cliente: acumulados dentro del periodo filtrado + estado de cuenta actual
  const cuentaDe = new Map(cuentas.map((c) => [c.cliente_id, c]));
  const porCliente = [...agrupar(pagos, (p) => p.cliente_id)]
    .map(([clienteId, lista]) => {
      const pagados = lista.filter((p) => p.estado === "pagado");
      const base = lista[0];
      return {
        cliente_id: clienteId,
        cliente: base.cliente,
        nivel: base.nivel,
        tipo_cliente: base.tipo_cliente,
        estatus_cliente: base.estatus_cliente,
        pagos: pagados.length,
        cobrado: suma(pagados),
        pendiente: suma(lista.filter((p) => p.estado === "pendiente" || p.estado === "vencido")),
        ultimo_pago: pagados.reduce((max, p) => (p.fecha > max ? p.fecha : max), ""),
        cuenta: cuentaDe.get(clienteId) || null,
      };
    })
    .sort((a, b) => b.cobrado - a.cobrado || a.cliente.localeCompare(b.cliente));

  const activos = cuentas.filter((c) => c.estatus_cliente === "activo");
  const vencidos = activos.filter((c) => c.dias_vencido !== null && c.dias_vencido > 0)
    .sort((a, b) => b.dias_vencido - a.dias_vencido);
  const sinPagos = activos.filter((c) => !c.ultimo_pago);

  return {
    cobrado,
    pendiente,
    numRegistros: pagos.length,
    numCobrados: cobrados.length,
    ticket: cobrados.length ? Math.round((cobrado / cobrados.length) * 100) / 100 : 0,
    clientesPagaron: new Set(cobrados.map((p) => p.cliente_id)).size,
    porMes,
    porConcepto,
    porMetodo,
    porCliente,
    porCobrar,
    vencidos,
    sinPagos,
  };
}

/** Tarjetas de indicadores (misma lista en el dashboard y en los PDF). */
export const indicadores = (r) => [
  { clave: "cobrado", etiqueta: "Ingresos cobrados", valor: formatearMoneda(r.cobrado, "$0 MXN") },
  { clave: "pagos", etiqueta: "Pagos cobrados", valor: String(r.numCobrados) },
  { clave: "ticket", etiqueta: "Ticket promedio", valor: formatearMoneda(r.ticket, "$0 MXN") },
  { clave: "pendiente", etiqueta: "Pendiente por cobrar", valor: formatearMoneda(r.pendiente, "$0 MXN") },
  { clave: "clientes", etiqueta: "Clientes que pagaron", valor: String(r.clientesPagaron) },
  { clave: "vencidos", etiqueta: "Mensualidades vencidas hoy", valor: String(r.vencidos.length) },
];

// ---------- Reportes ----------
// Cada reporte arma su CSV y su PDF a partir de `datos`:
// { pagos, cuentas, resumen, filtros, catalogos, hoy }

const M = (v) => formatearMoneda(v, "$0 MXN");

const encabezadoPdf = (datos, titulo) => ({
  titulo,
  periodo: textoPeriodo(datos.filtros, datos.hoy),
  filtros: filtrosActivos(datos.filtros, datos.catalogos).map((x) => `${x.etiqueta}: ${x.valor}`),
  indicadores: indicadores(datos.resumen).map(({ etiqueta: e, valor }) => ({ etiqueta: e, valor })),
  vacio: "No hay registros con los filtros aplicados.",
});

const archivoBase = (nombre, datos) => {
  const { desde, hasta } = rangoDelPeriodo(datos.filtros, datos.hoy);
  return [nombre, desde, hasta && hasta !== desde ? hasta : ""].filter(Boolean).join("_");
};

// Tablas reutilizadas por varios reportes
const COL = {
  pagos: [
    { titulo: "Fecha", ancho: 24, align: "center" },
    { titulo: "Cliente", ancho: 54 },
    { titulo: "Concepto", ancho: 46 },
    { titulo: "Categoría", ancho: 36 },
    { titulo: "Método", ancho: 28 },
    { titulo: "Estado", ancho: 22 },
    { titulo: "Monto", align: "right" },
  ],
  meses: [
    { titulo: "Mes", ancho: 40 },
    { titulo: "Pagos cobrados", ancho: 34, align: "center" },
    { titulo: "Clientes", ancho: 30, align: "center" },
    { titulo: "Cobrado", ancho: 55, align: "right" },
    { titulo: "Pendiente", align: "right" },
  ],
  conceptos: [
    { titulo: "Concepto", ancho: 70 },
    { titulo: "Pagos", ancho: 28, align: "center" },
    { titulo: "Cobrado", ancho: 52, align: "right" },
    { titulo: "% del total", ancho: 34, align: "center" },
    { titulo: "Ticket promedio", align: "right" },
  ],
  metodos: [
    { titulo: "Método de pago", ancho: 70 },
    { titulo: "Pagos", ancho: 28, align: "center" },
    { titulo: "Cobrado", ancho: 52, align: "right" },
    { titulo: "% del total", align: "center" },
  ],
  clientes: [
    { titulo: "Cliente", ancho: 62 },
    { titulo: "Nivel", ancho: 28 },
    { titulo: "Tipo", ancho: 28 },
    { titulo: "Pagos", ancho: 20, align: "center" },
    { titulo: "Cobrado", ancho: 40, align: "right" },
    { titulo: "Pendiente", ancho: 36, align: "right" },
    { titulo: "Último pago", align: "center" },
  ],
};

const filasPagosPdf = (lista) =>
  lista.map((p) => [fechaCorta(p.fecha), p.cliente, p.concepto || "-", p.categoria, metodoTexto(p.metodo), estadoTexto(p.estado), M(p.monto)]);
const filasMesesPdf = (r) => r.porMes.map((m) => [m.etiqueta, m.pagos, m.clientes, M(m.cobrado), M(m.pendiente)]);
const filasConceptosPdf = (r) =>
  r.porConcepto.map((c) => [c.concepto, c.pagos, M(c.cobrado), pct(c.cobrado, r.cobrado), M(c.pagos ? c.cobrado / c.pagos : 0)]);
const filasMetodosPdf = (r) => r.porMetodo.map((m) => [metodoTexto(m.metodo), m.pagos, M(m.cobrado), pct(m.cobrado, r.cobrado)]);
const filasClientesPdf = (lista) =>
  lista.map((c) => [c.cliente, nivelTexto(c.nivel), tipoTexto(c.tipo_cliente), c.pagos, M(c.cobrado), M(c.pendiente), fechaCorta(c.ultimo_pago)]);

const csvPagos = (lista) => ({
  columnas: ["Fecha", "Cliente", "Nivel", "Tipo de cliente", "Concepto capturado", "Categoría", "Método de pago", "Estado", "Monto (MXN)"],
  filas: lista.map((p) => [p.fecha, p.cliente, nivelTexto(p.nivel), tipoTexto(p.tipo_cliente), p.concepto, p.categoria, metodoTexto(p.metodo), estadoTexto(p.estado), numeroCsv(p.monto)]),
});

const TOP_CLIENTES = 20;

export const REPORTES = [
  {
    id: "general",
    titulo: "Reporte general de ingresos",
    descripcion: "Indicadores, ingresos por mes, concepto y método, y el detalle de todos los pagos del periodo.",
    csvTitulo: "Todos los pagos (detalle)",
    csv: (d) => ({ archivo: archivoBase("pagos", d), ...csvPagos(d.pagos) }),
    pdf: (d) => {
      const r = d.resumen;
      return {
        ...encabezadoPdf(d, "Reporte general de ingresos"),
        conteo: plural(d.pagos.length, "registro"),
        archivo: archivoBase("reporte_general_ingresos", d),
        secciones: [
          { titulo: "Ingresos por mes", columnas: COL.meses, filas: filasMesesPdf(r), numerar: false,
            pie: { texto: "Total", columna: 3, valor: M(r.cobrado) } },
          { titulo: "Ingresos por concepto", columnas: COL.conceptos, filas: filasConceptosPdf(r), numerar: false,
            pie: { texto: "Total", columna: 2, valor: M(r.cobrado) } },
          { titulo: "Ingresos por método de pago", columnas: COL.metodos, filas: filasMetodosPdf(r), numerar: false,
            pie: { texto: "Total", columna: 2, valor: M(r.cobrado) } },
          { titulo: `Detalle de pagos  ·  ${plural(d.pagos.length, "registro")}`, columnas: COL.pagos, filas: filasPagosPdf(d.pagos),
            pie: { texto: `Cobrado ${M(r.cobrado)}  ·  Pendiente ${M(r.pendiente)}` } },
        ],
      };
    },
  },
  {
    id: "mensual",
    titulo: "Reporte mensual de ingresos",
    descripcion: "Resumen de ingresos cobrados y pendientes de cada mes del periodo.",
    csvTitulo: "Resumen de ingresos mensuales",
    csv: (d) => ({
      archivo: archivoBase("ingresos_mensuales", d),
      columnas: ["Mes", "Pagos cobrados", "Clientes que pagaron", "Cobrado (MXN)", "Pendiente (MXN)"],
      filas: d.resumen.porMes.map((m) => [m.mes, m.pagos, m.clientes, numeroCsv(m.cobrado), numeroCsv(m.pendiente)]),
    }),
    pdf: (d) => ({
      ...encabezadoPdf(d, "Reporte mensual de ingresos"),
      conteo: plural(d.resumen.porMes.length, "mes", "meses"),
      archivo: archivoBase("reporte_mensual_ingresos", d),
      secciones: [{
        titulo: "Ingresos por mes", columnas: COL.meses, filas: filasMesesPdf(d.resumen), numerar: false,
        pie: { texto: "Total", columna: 3, valor: M(d.resumen.cobrado) },
      }],
    }),
  },
  {
    id: "clientes",
    titulo: "Reporte de pagos por cliente",
    descripcion: "Pagos acumulados de cada cliente en el periodo: cobrado, pendiente y último pago.",
    csvTitulo: "Clientes y pagos acumulados",
    csv: (d) => ({
      archivo: archivoBase("pagos_por_cliente", d),
      columnas: ["Cliente", "Nivel", "Tipo de cliente", "Estatus", "Pagos cobrados", "Cobrado (MXN)", "Pendiente (MXN)", "Último pago en el periodo", "Próximo vencimiento"],
      filas: d.resumen.porCliente.map((c) => [
        c.cliente, nivelTexto(c.nivel), tipoTexto(c.tipo_cliente), estatusTexto(c.estatus_cliente), c.pagos,
        numeroCsv(c.cobrado), numeroCsv(c.pendiente), c.ultimo_pago || "", c.cuenta?.proximo_pago || "",
      ]),
    }),
    pdf: (d) => ({
      ...encabezadoPdf(d, "Reporte de pagos por cliente"),
      conteo: plural(d.resumen.porCliente.length, "cliente"),
      archivo: archivoBase("reporte_pagos_por_cliente", d),
      secciones: [{
        titulo: "Pagos acumulados por cliente", columnas: COL.clientes, filas: filasClientesPdf(d.resumen.porCliente),
        pie: { texto: "Total", columna: 4, valor: M(d.resumen.cobrado) },
      }],
    }),
  },
  {
    id: "historial",
    titulo: "Historial individual de pagos",
    descripcion: "Todos los pagos y el estado de cuenta de un cliente. Elige un cliente en los filtros.",
    csvTitulo: "Historial financiero individual",
    requiereCliente: true,
    csv: (d) => ({ archivo: archivoBase(`historial_cliente_${d.filtros.cliente_id}`, d), ...csvPagos(d.pagos) }),
    pdf: (d) => {
      const cuenta = d.cuentas[0];
      const nombre = cuenta?.cliente || d.pagos[0]?.cliente || "";
      const atraso = cuenta?.dias_vencido > 0 ? `${cuenta.dias_vencido} días de atraso` : cuenta?.ultimo_pago ? "Al corriente" : "Sin pagos registrados";
      return {
        ...encabezadoPdf(d, `Historial de pagos · ${nombre}`),
        conteo: plural(d.pagos.length, "registro"),
        archivo: archivoBase(`historial_cliente_${d.filtros.cliente_id}`, d),
        secciones: [
          {
            titulo: "Estado de cuenta al día de hoy",
            columnas: [
              { titulo: "Nivel", ancho: 40 }, { titulo: "Tipo", ancho: 40 }, { titulo: "Estatus", ancho: 34 },
              { titulo: "Último pago", ancho: 40, align: "center" }, { titulo: "Próximo vencimiento", ancho: 44, align: "center" }, { titulo: "Situación" },
            ],
            filas: cuenta ? [[nivelTexto(cuenta.nivel), tipoTexto(cuenta.tipo_cliente), estatusTexto(cuenta.estatus_cliente), fechaCorta(cuenta.ultimo_pago), fechaCorta(cuenta.proximo_pago), atraso]] : [],
            numerar: false,
          },
          {
            titulo: `Pagos  ·  ${plural(d.pagos.length, "registro")}`, columnas: COL.pagos, filas: filasPagosPdf(d.pagos),
            pie: { texto: `Cobrado ${M(d.resumen.cobrado)}  ·  Pendiente ${M(d.resumen.pendiente)}` },
          },
        ],
      };
    },
  },
  {
    id: "pendientes",
    titulo: "Reporte de pagos pendientes y vencidos",
    descripcion: "Pagos registrados como pendientes o vencidos, y clientes activos con la mensualidad vencida hoy.",
    csvTitulo: "Pagos pendientes y vencidos",
    csv: (d) => {
      const r = d.resumen;
      return {
        archivo: archivoBase("pendientes_y_vencidos", d),
        columnas: ["Tipo", "Cliente", "Nivel", "Detalle", "Fecha", "Días de atraso", "Monto (MXN)"],
        filas: [
          ...r.porCobrar.map((p) => [`Pago ${estadoTexto(p.estado).toLowerCase()}`, p.cliente, nivelTexto(p.nivel), p.concepto, p.fecha, "", numeroCsv(p.monto)]),
          ...r.vencidos.map((c) => ["Mensualidad vencida", c.cliente, nivelTexto(c.nivel), `Último pago ${c.ultimo_pago}`, c.proximo_pago, c.dias_vencido, ""]),
          ...r.sinPagos.map((c) => ["Sin pagos registrados", c.cliente, nivelTexto(c.nivel), "", "", "", ""]),
        ],
      };
    },
    pdf: (d) => {
      const r = d.resumen;
      return {
        ...encabezadoPdf(d, "Pagos pendientes y vencidos"),
        conteo: `${plural(r.porCobrar.length, "pago")} por cobrar · ${plural(r.vencidos.length, "mensualidad vencida", "mensualidades vencidas")}`,
        archivo: archivoBase("reporte_pendientes_vencidos", d),
        secciones: [
          {
            titulo: `Pagos registrados como pendientes o vencidos  ·  ${r.porCobrar.length}`,
            columnas: [
              { titulo: "Fecha", ancho: 26, align: "center" }, { titulo: "Cliente", ancho: 70 }, { titulo: "Concepto", ancho: 60 },
              { titulo: "Estado", ancho: 30 }, { titulo: "Monto", align: "right" },
            ],
            filas: r.porCobrar.map((p) => [fechaCorta(p.fecha), p.cliente, p.concepto || "-", estadoTexto(p.estado), M(p.monto)]),
            pie: { texto: "Total pendiente", columna: 4, valor: M(r.pendiente) },
          },
          {
            titulo: `Clientes activos con mensualidad vencida al día de hoy  ·  ${r.vencidos.length}`,
            columnas: [
              { titulo: "Cliente", ancho: 76 }, { titulo: "Nivel", ancho: 34 }, { titulo: "Último pago", ancho: 38, align: "center" },
              { titulo: "Venció el", ancho: 38, align: "center" }, { titulo: "Días de atraso", align: "center" },
            ],
            filas: r.vencidos.map((c) => [c.cliente, nivelTexto(c.nivel), fechaCorta(c.ultimo_pago), fechaCorta(c.proximo_pago), c.dias_vencido]),
          },
          {
            titulo: `Clientes activos sin pagos registrados  ·  ${r.sinPagos.length}`,
            columnas: [{ titulo: "Cliente", ancho: 100 }, { titulo: "Nivel", ancho: 50 }, { titulo: "Tipo" }],
            filas: r.sinPagos.map((c) => [c.cliente, nivelTexto(c.nivel), tipoTexto(c.tipo_cliente)]),
          },
        ],
      };
    },
  },
  {
    id: "top",
    titulo: "Clientes con mayor contribución",
    descripcion: `Los ${TOP_CLIENTES} clientes que más pagaron en el periodo y su porcentaje del total.`,
    csvTitulo: "Clientes con mayor contribución",
    csv: (d) => ({
      archivo: archivoBase("top_clientes", d),
      columnas: ["Posición", "Cliente", "Nivel", "Tipo de cliente", "Pagos cobrados", "Cobrado (MXN)", "% del total"],
      filas: d.resumen.porCliente.filter((c) => c.cobrado > 0).slice(0, TOP_CLIENTES).map((c, i) => [
        i + 1, c.cliente, nivelTexto(c.nivel), tipoTexto(c.tipo_cliente), c.pagos, numeroCsv(c.cobrado),
        d.resumen.cobrado ? Math.round((c.cobrado / d.resumen.cobrado) * 1000) / 10 : 0,
      ]),
    }),
    pdf: (d) => {
      const top = d.resumen.porCliente.filter((c) => c.cobrado > 0).slice(0, TOP_CLIENTES);
      const sumaTop = top.reduce((t, c) => t + c.cobrado, 0);
      return {
        ...encabezadoPdf(d, "Clientes con mayor contribución económica"),
        conteo: `Top ${top.length}`,
        archivo: archivoBase("reporte_top_clientes", d),
        secciones: [{
          titulo: `Top ${top.length} clientes por ingresos cobrados`,
          columnas: [
            { titulo: "Cliente", ancho: 70 }, { titulo: "Nivel", ancho: 30 }, { titulo: "Tipo", ancho: 30 },
            { titulo: "Pagos", ancho: 22, align: "center" }, { titulo: "Cobrado", ancho: 46, align: "right" }, { titulo: "% del total", align: "center" },
          ],
          filas: top.map((c) => [c.cliente, nivelTexto(c.nivel), tipoTexto(c.tipo_cliente), c.pagos, M(c.cobrado), pct(c.cobrado, d.resumen.cobrado)]),
          pie: { texto: `Subtotal top ${top.length} (${pct(sumaTop, d.resumen.cobrado)} del total ${M(d.resumen.cobrado)})`, columna: 4, valor: M(sumaTop) },
        }],
      };
    },
  },
  {
    id: "conceptos",
    titulo: "Ingresos por concepto o servicio",
    descripcion: "Ingresos cobrados agrupados por concepto: mensualidad, inscripción, etc.",
    csvTitulo: "Ingresos por concepto",
    csv: (d) => ({
      archivo: archivoBase("ingresos_por_concepto", d),
      columnas: ["Concepto", "Pagos cobrados", "Cobrado (MXN)", "% del total", "Ticket promedio (MXN)"],
      filas: d.resumen.porConcepto.map((c) => [
        c.concepto, c.pagos, numeroCsv(c.cobrado),
        d.resumen.cobrado ? Math.round((c.cobrado / d.resumen.cobrado) * 1000) / 10 : 0,
        numeroCsv(c.pagos ? c.cobrado / c.pagos : 0),
      ]),
    }),
    pdf: (d) => ({
      ...encabezadoPdf(d, "Ingresos por concepto o servicio"),
      conteo: plural(d.resumen.porConcepto.length, "concepto"),
      archivo: archivoBase("reporte_ingresos_por_concepto", d),
      secciones: [{
        titulo: "Ingresos por concepto", columnas: COL.conceptos, filas: filasConceptosPdf(d.resumen), numerar: false,
        pie: { texto: "Total", columna: 2, valor: M(d.resumen.cobrado) },
      }],
    }),
  },
  {
    id: "metodos",
    titulo: "Ingresos por método de pago",
    descripcion: "Ingresos cobrados por efectivo, transferencia y link de pago.",
    csvTitulo: "Ingresos por método de pago",
    csv: (d) => ({
      archivo: archivoBase("ingresos_por_metodo", d),
      columnas: ["Método de pago", "Pagos cobrados", "Cobrado (MXN)", "% del total"],
      filas: d.resumen.porMetodo.map((m) => [
        metodoTexto(m.metodo), m.pagos, numeroCsv(m.cobrado),
        d.resumen.cobrado ? Math.round((m.cobrado / d.resumen.cobrado) * 1000) / 10 : 0,
      ]),
    }),
    pdf: (d) => ({
      ...encabezadoPdf(d, "Ingresos por método de pago"),
      conteo: plural(d.resumen.porMetodo.length, "método"),
      archivo: archivoBase("reporte_ingresos_por_metodo", d),
      secciones: [{
        titulo: "Ingresos por método de pago", columnas: COL.metodos, filas: filasMetodosPdf(d.resumen), numerar: false,
        pie: { texto: "Total", columna: 2, valor: M(d.resumen.cobrado) },
      }],
    }),
  },
];

export const reporte = (id) => REPORTES.find((r) => r.id === id);
