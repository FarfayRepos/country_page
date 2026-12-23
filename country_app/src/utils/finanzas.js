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
export const estatusTexto = (e) => (e === "activo" ? "Activo" : e === "bloqueado" ? "Bloqueado" : e ? "Inactivo" : "-");

/**
 * Situación de la cuenta HOY (misma regla de vencimiento que el bloqueo por pago del backend):
 * vencido desde el día de corte (último pago + 1 mes). Los clientes que no están
 * activos muestran su estatus en lugar del atraso.
 * @returns {{ texto: string, clase: string, detalle: string }}
 */
export function situacionCuenta(cuenta) {
  if (!cuenta) return { texto: "-", clase: "pendiente", detalle: "" }
  // Inactivo por el bloqueo de pago (aplicado desde Historial): se muestra el atraso.
  if (cuenta.bloqueo_pago && cuenta.vencido) {
    return {
      texto: cuenta.dias_vencido === 0 ? "Vence hoy" : `Vencido ${cuenta.dias_vencido} d`,
      clase: "vencido",
      detalle: `Inactivo por falta de pago desde ${fechaCorta(cuenta.proximo_pago)}`,
    }
  }
  if (cuenta.estatus_cliente && cuenta.estatus_cliente !== "activo") {
    return {
      texto: estatusTexto(cuenta.estatus_cliente),
      clase: "inactivo",
      detalle: cuenta.ultimo_pago ? `Último pago ${fechaCorta(cuenta.ultimo_pago)}` : "Sin pagos registrados",
    }
  }
  if (!cuenta.ultimo_pago) return { texto: "Sin pagos", clase: "pendiente", detalle: "Sin fecha de corte" }
  if (cuenta.vencido) {
    return {
      texto: cuenta.dias_vencido === 0 ? "Vence hoy" : `Vencido ${cuenta.dias_vencido} d`,
      clase: "vencido",
      detalle: `Pago vencido desde ${fechaCorta(cuenta.proximo_pago)} · sigue entrando hasta aplicar el bloqueo`,
    }
  }
  return { texto: "Al corriente", clase: "pagado", detalle: `Próximo corte ${fechaCorta(cuenta.proximo_pago)}` }
}
export const pct = (parte, total) => (total ? `${((parte / total) * 100).toFixed(1)}%` : "0%");

// ---------- Gráficas ----------
// Colores de las gráficas, validados para daltonismo:
//   cobrado #9c4f1c · pendiente #e0a458 · tercer color #2a7bb0
export const COLOR_COBRADO = "#9c4f1c"
export const COLOR_PENDIENTE = "#e0a458"
// Cada método conserva siempre su color, aunque un filtro oculte otros.
// Pagos de mensualidad por debajo de este monto se consideran simbólicos
export const MONTO_MINIMO_PRECIO = 100;
// Orden fijo de los tipos en gráficas y tablas ("" = sin tipo asignado)
export const ORDEN_TIPOS = ["general", "propietario", "renta", ""];
// Colores propios de los tipos de cliente (distintos de los de método de pago)
export const COLOR_TIPO_CLIENTE = { general: "#4f7d23", propietario: "#8f4bb8", renta: "#d94f70" };
export const COLOR_METODO = { transferencia: "#9c4f1c", efectivo: "#e0a458", link_pago: "#2a7bb0" }

/** "$2.8 M", "$250 k", "$900" — solo para ejes y etiquetas cortas. */
export const monedaCorta = (v) => {
  const n = Number(v) || 0
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "")} M`
  if (Math.abs(n) >= 1e3) return `$${Math.round(n / 1e3)} k`
  return `$${Math.round(n)}`
}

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
export function calcularResumen(pagos = [], cuentas = [], hoy = "") {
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
    if (!meses.has(k)) meses.set(k, { mes: k, etiqueta: mesEtiqueta(k), cobrado: 0, pendiente: 0, pagos: 0, clientes: new Set(), tipos: {} });
    const m = meses.get(k);
    if (p.estado === "pagado") {
      m.cobrado += p.monto;
      m.pagos += 1;
      m.clientes.add(p.cliente_id);
      const t = p.tipo_cliente || "";
      if (!m.tipos[t]) m.tipos[t] = { clientes: new Set(), pagos: 0, cobrado: 0 };
      m.tipos[t].clientes.add(p.cliente_id);
      m.tipos[t].pagos += 1;
      m.tipos[t].cobrado += p.monto;
    } else if (p.estado === "pendiente" || p.estado === "vencido") {
      m.pendiente += p.monto;
    }
  });
  const porMes = [...meses.values()]
    .sort((a, b) => a.mes.localeCompare(b.mes))
    .map((m) => ({
      ...m,
      cobrado: Math.round(m.cobrado * 100) / 100,
      pendiente: Math.round(m.pendiente * 100) / 100,
      clientes: m.clientes.size,
      // Clientes, pagos y monto de cada tipo de cliente en el mes
      tipos: Object.fromEntries(Object.entries(m.tipos).map(([t, v]) => [t, { clientes: v.clientes.size, pagos: v.pagos, cobrado: Math.round(v.cobrado * 100) / 100 }])),
    }));

  const porConcepto = [...agrupar(cobrados, (p) => p.categoria)]
    .map(([concepto, lista]) => ({ concepto, pagos: lista.length, cobrado: suma(lista) }))
    .sort((a, b) => b.cobrado - a.cobrado);

  // Por tipo de cliente: monto, pagos y clientes distintos que pagaron
  const porTipoCliente = [...agrupar(cobrados, (p) => p.tipo_cliente || "")]
    .map(([tipo, lista]) => ({
      tipo,
      pagos: lista.length,
      cobrado: suma(lista),
      clientes: new Set(lista.map((p) => p.cliente_id)).size,
      // Cómo paga este tipo de cliente (método de pago)
      metodos: [...agrupar(lista, (p) => p.metodo)]
        .map(([metodo, l]) => ({ metodo, pagos: l.length, cobrado: suma(l) }))
        .sort((a, b) => b.cobrado - a.cobrado),
    }))
    .sort((a, b) => b.cobrado - a.cobrado);

  // Precio por tipo de cliente: se toma de los pagos de mensualidad cobrados.
  // Montos menores a MONTO_MINIMO_PRECIO ($1, etc.) son registros simbólicos y no cuentan.
  const mensualidades = cobrados.filter((p) => p.categoria === "Mensualidad");
  const preciosPorTipo = [...agrupar(mensualidades, (p) => p.tipo_cliente || "")]
    .map(([tipo, lista]) => {
      const validas = lista.filter((p) => p.monto >= MONTO_MINIMO_PRECIO);
      const conteo = new Map();
      validas.forEach((p) => conteo.set(p.monto, (conteo.get(p.monto) || 0) + 1));
      const precios = [...conteo]
        .map(([precio, pagos]) => ({ precio, pagos }))
        .sort((a, b) => b.pagos - a.pagos || b.precio - a.precio);
      const montos = validas.map((p) => p.monto);
      return {
        tipo,
        mensualidades: validas.length,
        excluidas: lista.length - validas.length,
        clientes: new Set(validas.map((p) => p.cliente_id)).size,
        comun: precios[0] || null,
        precios,
        promedio: validas.length ? Math.round((suma(validas) / validas.length) * 100) / 100 : 0,
        minimo: montos.length ? Math.min(...montos) : 0,
        maximo: montos.length ? Math.max(...montos) : 0,
      };
    })
    .filter((t) => t.mensualidades > 0)
    .sort((a, b) => ORDEN_TIPOS.indexOf(a.tipo) - ORDEN_TIPOS.indexOf(b.tipo));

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
        // Meses distintos con pago en el periodo y monto promedio por mes
        meses: new Set(pagados.map((p) => p.fecha.slice(0, 7))).size,
        promedioMensual: (() => {
          const n = new Set(pagados.map((p) => p.fecha.slice(0, 7))).size;
          return n ? Math.round((suma(pagados) / n) * 100) / 100 : 0;
        })(),
        // Último pago mensual: lo cobrado en el último mes con pago dentro del periodo
        // (sin fechas posteriores a hoy, que son errores de captura).
        ultimoPagoMensual: (() => {
          const validos = pagados.filter((p) => p.fecha && (!hoy || p.fecha <= hoy));
          if (!validos.length) return null;
          const mes = validos.reduce((max, p) => (p.fecha.slice(0, 7) > max ? p.fecha.slice(0, 7) : max), "");
          const delMes = validos.filter((p) => p.fecha.startsWith(mes));
          return { mes, monto: suma(delMes), pagos: delMes.length };
        })(),
        cuenta: cuentaDe.get(clienteId) || null,
      };
    })
    .sort((a, b) => b.cobrado - a.cobrado || a.cliente.localeCompare(b.cliente));

  const activos = cuentas.filter((c) => c.estatus_cliente === "activo");
  // Vencidos desde el día de corte: activos, o inactivos por el bloqueo de pago.
  const vencidos = cuentas.filter((c) => c.vencido && (c.estatus_cliente === "activo" || c.bloqueo_pago))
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
    porTipoCliente,
    preciosPorTipo,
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

// ---------- Auditoría de pagos ----------

export const ALERTAS_PAGO = {
  futura: { etiqueta: "Fecha futura", descripcion: "La fecha del pago es posterior a hoy (posible error de captura)." },
  simbolico: { etiqueta: "Monto simbólico", descripcion: `Monto menor a $${MONTO_MINIMO_PRECIO} (ej. $0 o $1): registro de prueba o migrado.` },
  duplicado: { etiqueta: "Posible duplicado", descripcion: "Mismo cliente, misma fecha y mismo monto que otro registro." },
  pendiente: { etiqueta: "Pendiente", descripcion: "Pago registrado como pendiente o vencido." },
};

/** Alertas de cada pago: Map(id → ["futura", "simbolico", ...]). */
export function detectarAlertas(pagos = [], hoy = "") {
  const grupos = new Map();
  pagos.forEach((p) => {
    const k = `${p.cliente_id}|${p.fecha}|${p.monto}`;
    grupos.set(k, (grupos.get(k) || 0) + 1);
  });
  const alertas = new Map();
  pagos.forEach((p) => {
    const lista = [];
    if (hoy && p.fecha > hoy) lista.push("futura");
    if (p.monto < MONTO_MINIMO_PRECIO) lista.push("simbolico");
    if (grupos.get(`${p.cliente_id}|${p.fecha}|${p.monto}`) > 1) lista.push("duplicado");
    if (p.estado === "pendiente" || p.estado === "vencido") lista.push("pendiente");
    if (lista.length) alertas.set(p.id, lista);
  });
  return alertas;
}

// ---------- Pagos que cubren más de un mes (según la observación capturada) ----------

const MESES_OBS = [
  ["enero", "ene"], ["febrero", "feb"], ["marzo", "mar"], ["abril", "abr"], ["mayo", "may"], ["junio", "jun"],
  ["julio", "jul"], ["agosto", "ago"], ["septiembre", "setiembre", "sept", "sep"], ["octubre", "oct"],
  ["noviembre", "nov"], ["diciembre", "dic"],
];
const MES_CORTO = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const RX_MES = MESES_OBS.flat().sort((a, b) => b.length - a.length).join("|");
// Dos o más meses unidos por "y", ",", "a", "al", "-" o "e" (ej. "JULIO Y AGOSTO", "OCT Y DIC 26").
const RX_VARIOS = new RegExp(`\\b(?:${RX_MES})\\b(?:\\s*\\d{2,4})?(?:\\s*(?:,|-|\\by\\b|\\be\\b|\\ba\\b|\\bal\\b)\\s*\\b(?:${RX_MES})\\b(?:\\s*\\d{2,4})?)+`, "g");
const RX_NUM_MESES = /\b(dos|tres|cuatro|[2-9])\s+meses\b/;
// Meses mencionados como adeudo, no como pagados (ej. "PENDIENTES MARZO, ABRIL Y MAYO").
const RX_ADEUDO = /\b(pendientes?|debe|restan?|faltan?)\s*$/;

const numeroMes = (palabra) => MESES_OBS.findIndex((alias) => alias.includes(palabra));

/**
 * Detecta en la observación si el pago cubre más de un mes.
 * Devuelve { meses: [0-11], texto: "Jul y Ago" } o null.
 */
export function mesesEnObservacion(observacion = "") {
  const t = String(observacion).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (!t) return null;
  for (const m of t.matchAll(RX_VARIOS)) {
    if (RX_ADEUDO.test(t.slice(0, m.index))) continue;
    const nums = (m[0].match(new RegExp(`\\b(?:${RX_MES})\\b`, "g")) || []).map(numeroMes);
    // "ENERO A MARZO" / "ENE-MAR": rango de meses.
    if (nums.length === 2 && /\s(a|al)\s|-/.test(m[0])) {
      const [ini, fin] = nums;
      const meses = [];
      for (let n = ini; meses.length < 12; n = (n + 1) % 12) { meses.push(n); if (n === fin) break; }
      if (meses.length >= 2) return { meses, texto: `${MES_CORTO[ini]} a ${MES_CORTO[fin]} (${meses.length} meses)` };
    }
    const meses = [...new Set(nums)];
    if (meses.length >= 2) {
      const nombres = meses.map((n) => MES_CORTO[n]);
      return { meses, texto: `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}` };
    }
  }
  const n = t.match(RX_NUM_MESES);
  return n ? { meses: [], texto: `${n[1]} meses` } : null;
}

export const ETIQUETA_VARIOS_MESES = "Pago de varios meses";

/** CSV de la tabla de pagos tal como se ve (filtros y orden de la tabla). */
export const csvPagosVista = (lista, alertas) => ({
  columnas: ["Folio", ...csvPagos([]).columnas, "Observación", "Varios meses", "Alertas"],
  filas: lista.map((p) => {
    const vm = mesesEnObservacion(p.observacion);
    return [
      p.id,
      ...csvPagos([p]).filas[0],
      p.observacion || "",
      vm ? `Sí (${vm.texto})` : "",
      (alertas.get(p.id) || []).map((a) => ALERTAS_PAGO[a].etiqueta).join(" / "),
    ];
  }),
});

// ---------- Rachas: meses seguidos pagando sin fallar ----------

const mesAnterior = (yyyyMm) => {
  const [a, m] = yyyyMm.split("-").map(Number);
  const d = new Date(a, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
export const textoMes = (yyyyMm) => {
  if (!yyyyMm) return "-";
  const [a, m] = yyyyMm.split("-").map(Number);
  return `${MESES[m - 1]} ${a}`;
};

/** Primer mes (de todo el historial) en que el cliente registró un pago. */
export const pagaDesde = (mesesPagados, clienteId) => mesesPagados?.[clienteId]?.[0] || mesesPagados?.[String(clienteId)]?.[0] || "";

/**
 * Clientes que llevan meses seguidos pagando (según la fecha de pago).
 * - Filtro "Mes": clientes que pagaron ese mes, con los meses seguidos que
 *   llevan hasta él (lista completa).
 * - Otros periodos: racha actual hasta el mes final del periodo (o el mes en
 *   curso). Si aún no pagan el mes en curso, se cuenta hasta el mes anterior.
 * `tipo` filtra por tipo de cliente ("" = todos).
 */
export function calcularRachas({ mesesPagados = {}, montosMes = {}, cuentas = [], filtros, hoy, tipo = "" }) {
  const mesHoy = hoy.slice(0, 7);
  const porMes = filtros.periodo === "mes";
  const { desde, hasta } = rangoDelPeriodo(filtros, hoy);
  const finPeriodo = hasta ? hasta.slice(0, 7) : mesHoy;
  const mesRef = porMes ? desde.slice(0, 7) : (finPeriodo < mesHoy ? finPeriodo : mesHoy);
  const info = new Map(cuentas.map((c) => [String(c.cliente_id), c]));

  const lista = [];
  Object.entries(mesesPagados).forEach(([id, meses]) => {
    const c = info.get(String(id));
    if (!c || (tipo && (c.tipo_cliente || "") !== tipo)) return;
    const pagados = new Set(meses);
    let fin = mesRef;
    if (!pagados.has(fin)) {
      if (porMes) return;
      fin = mesAnterior(mesRef);
      if (!pagados.has(fin)) return;
    }
    let n = 0;
    let inicio = fin;
    let totalRacha = 0;
    for (let m = fin; pagados.has(m); m = mesAnterior(m)) {
      n += 1;
      inicio = m;
      totalRacha += montosMes[id]?.[m] || 0;
    }
    lista.push({
      cliente_id: c.cliente_id,
      cliente: c.cliente,
      tipo_cliente: c.tipo_cliente,
      nivel: c.nivel,
      meses: n,
      desde: inicio,
      hasta: fin,
      pagaDesde: meses[0],
      totalRacha: Math.round(totalRacha * 100) / 100,
      promedioMensual: Math.round((totalRacha / n) * 100) / 100,
      pagoMesRef: fin === mesRef,
    });
  });
  lista.sort((a, b) => b.meses - a.meses || a.cliente.localeCompare(b.cliente));
  return { modo: porMes ? "mes" : "top", mesRef, lista };
}

// ---------- Reportes ----------
// Cada reporte arma su CSV y su PDF a partir de `datos`:
// { pagos, cuentas, resumen, filtros, catalogos, hoy }

const M = (v) => formatearMoneda(v, "$0 MXN");

const encabezadoPdf = (datos, titulo) => ({
  titulo,
  periodo: textoPeriodo(datos.filtros, datos.hoy),
  filtros: [
    ...filtrosActivos(datos.filtros, datos.catalogos).map((x) => `${x.etiqueta}: ${x.valor}`),
    ...(datos.tipoLocal !== undefined && datos.tipoLocal !== "" && datos.usaTipoLocal ? [`Tipo de cliente (gráfica): ${tipoTexto(datos.tipoLocal)}`] : []),
  ],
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
  tipos: [
    { titulo: "Tipo de cliente", ancho: 55 },
    { titulo: "Clientes", ancho: 28, align: "center" },
    { titulo: "Pagos", ancho: 28, align: "center" },
    { titulo: "Cobrado", ancho: 50, align: "right" },
    { titulo: "% del total", ancho: 32, align: "center" },
    { titulo: "Ticket promedio", align: "right" },
  ],
  metodos: [
    { titulo: "Método de pago", ancho: 70 },
    { titulo: "Pagos", ancho: 28, align: "center" },
    { titulo: "Cobrado", ancho: 52, align: "right" },
    { titulo: "% del total", align: "center" },
  ],
  clientes: [
    { titulo: "Cliente", ancho: 54 },
    { titulo: "Nivel", ancho: 24 },
    { titulo: "Tipo", ancho: 24 },
    { titulo: "Pagos", ancho: 16, align: "center" },
    { titulo: "Cobrado", ancho: 34, align: "right" },
    { titulo: "Pendiente", ancho: 30, align: "right" },
    { titulo: "Último pago en el periodo", ancho: 32, align: "center" },
    { titulo: "Situación hoy" },
  ],
};

const filasPagosPdf = (lista) =>
  lista.map((p) => [fechaCorta(p.fecha), p.cliente, p.concepto || "-", p.categoria, metodoTexto(p.metodo), estadoTexto(p.estado), M(p.monto)]);
const filasMesesPdf = (r) => r.porMes.map((m) => [m.etiqueta, m.pagos, m.clientes, M(m.cobrado), M(m.pendiente)]);
const filasConceptosPdf = (r) =>
  r.porConcepto.map((c) => [c.concepto, c.pagos, M(c.cobrado), pct(c.cobrado, r.cobrado), M(c.pagos ? c.cobrado / c.pagos : 0)]);
const tipoClienteTexto = (t) => (t ? tipoTexto(t) : "Sin tipo asignado");
// Tipos con al menos un pago en el periodo, en el orden fijo
const tiposPresentes = (r, tipoLocal = "") =>
  ORDEN_TIPOS.filter((t) => r.porMes.some((m) => m.tipos[t]) && (!tipoLocal || t === tipoLocal));
// Totales del mes sumando solo los tipos elegidos
const totalTipos = (m, tipos, campo) => tipos.reduce((t, x) => t + (m.tipos[x]?.[campo] || 0), 0);
const filasTiposPdf = (r) =>
  r.porTipoCliente.map((t) => [tipoClienteTexto(t.tipo), t.clientes, t.pagos, M(t.cobrado), pct(t.cobrado, r.cobrado), M(t.pagos ? t.cobrado / t.pagos : 0)]);
const filasMetodosPdf = (r) => r.porMetodo.map((m) => [metodoTexto(m.metodo), m.pagos, M(m.cobrado), pct(m.cobrado, r.cobrado)]);
const filasClientesPdf = (lista) =>
  lista.map((c) => [c.cliente, nivelTexto(c.nivel), tipoTexto(c.tipo_cliente), c.pagos, M(c.cobrado), M(c.pendiente), fechaCorta(c.ultimo_pago), situacionCuenta(c.cuenta).texto]);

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
    id: "clientesmes",
    titulo: "Clientes que pagan cada mes",
    descripcion: "Cuántos clientes pagaron cada mes, separados por tipo de cliente, con sus pagos y montos.",
    csvTitulo: "Clientes que pagan por mes y tipo",
    csv: (d) => {
      const tipos = tiposPresentes(d.resumen, d.tipoLocal);
      return {
        archivo: archivoBase("clientes_por_mes", d),
        columnas: ["Mes", "Clientes que pagaron", ...tipos.flatMap((t) => [`Clientes ${tipoClienteTexto(t)}`, `Pagos ${tipoClienteTexto(t)}`, `Cobrado ${tipoClienteTexto(t)} (MXN)`]), "Pagos cobrados", "Cobrado total (MXN)"],
        filas: d.resumen.porMes.map((m) => [
          m.mes, totalTipos(m, tipos, "clientes"),
          ...tipos.flatMap((t) => [m.tipos[t]?.clientes || 0, m.tipos[t]?.pagos || 0, numeroCsv(m.tipos[t]?.cobrado || 0)]),
          totalTipos(m, tipos, "pagos"), numeroCsv(totalTipos(m, tipos, "cobrado")),
        ]),
      };
    },
    pdf: (d) => {
      const tipos = tiposPresentes(d.resumen, d.tipoLocal);
      const r = d.resumen;
      const ancho = Math.floor(150 / (tipos.length + 1));
      const cobradoTipos = r.porMes.reduce((t, m) => t + totalTipos(m, tipos, "cobrado"), 0);
      const clientesTipos = d.tipoLocal ? (r.porTipoCliente.find((t) => t.tipo === d.tipoLocal)?.clientes || 0) : r.clientesPagaron;
      return {
        ...encabezadoPdf({ ...d, usaTipoLocal: true }, "Clientes que pagan cada mes"),
        conteo: plural(r.porMes.length, "mes", "meses"),
        archivo: archivoBase("reporte_clientes_por_mes", d),
        secciones: [
          {
            titulo: "Clientes que pagaron, por tipo de cliente",
            columnas: [
              { titulo: "Mes", ancho: 32 },
              ...tipos.map((t) => ({ titulo: tipoClienteTexto(t), ancho, align: "center" })),
              { titulo: "Total clientes", ancho, align: "center" },
              { titulo: "Pagos", align: "center" },
            ],
            filas: r.porMes.map((m) => [m.etiqueta, ...tipos.map((t) => m.tipos[t]?.clientes || 0), totalTipos(m, tipos, "clientes"), totalTipos(m, tipos, "pagos")]),
            numerar: false,
            pie: { texto: "Clientes distintos en el periodo", columna: tipos.length + 1, valor: String(clientesTipos) },
          },
          {
            titulo: "Monto cobrado por tipo de cliente",
            columnas: [
              { titulo: "Mes", ancho: 32 },
              ...tipos.map((t) => ({ titulo: tipoClienteTexto(t), ancho, align: "right" })),
              { titulo: "Total cobrado", align: "right" },
            ],
            filas: r.porMes.map((m) => [m.etiqueta, ...tipos.map((t) => M(m.tipos[t]?.cobrado || 0)), M(totalTipos(m, tipos, "cobrado"))]),
            numerar: false,
            pie: { texto: "Total", columna: tipos.length + 1, valor: M(cobradoTipos) },
          },
        ],
      };
    },
  },
  {
    id: "constantes",
    titulo: "Clientes que no han fallado ningún mes",
    descripcion: "Clientes con meses seguidos pagando. Con el filtro Mes: quienes pagaron ese mes; con otros periodos: rachas actuales.",
    csvTitulo: "Clientes con meses seguidos pagando",
    csv: (d) => ({
      archivo: archivoBase(d.rachas.modo === "mes" ? "clientes_sin_fallar_mes" : "clientes_constantes", d),
      columnas: ["Cliente", "Tipo de cliente", "Nivel", "Paga desde (primer pago)", "Meses seguidos pagando", "Racha desde (mes)", "Hasta (mes)", "Promedio por mes (MXN)", "Total en la racha (MXN)", "Pagó el mes de referencia"],
      filas: d.rachas.lista.map((x) => [x.cliente, tipoTexto(x.tipo_cliente), nivelTexto(x.nivel), x.pagaDesde, x.meses, x.desde, x.hasta, numeroCsv(x.promedioMensual), numeroCsv(x.totalRacha), x.pagoMesRef ? "Sí" : "Aún no"]),
    }),
    pdf: (d) => {
      const { modo, mesRef, lista } = d.rachas;
      const titulo = modo === "mes" ? `Clientes que pagaron ${textoMes(mesRef)} sin fallar` : "Clientes que no han fallado ningún mes";
      return {
        ...encabezadoPdf({ ...d, usaTipoLocal: true }, titulo),
        conteo: plural(lista.length, "cliente"),
        archivo: archivoBase(modo === "mes" ? "reporte_clientes_sin_fallar_mes" : "reporte_clientes_constantes", d),
        secciones: [{
          titulo: modo === "mes"
            ? `Meses seguidos pagando hasta ${textoMes(mesRef)}`
            : `Racha actual de meses seguidos pagando (hasta ${textoMes(mesRef)})`,
          columnas: [
            { titulo: "Cliente", ancho: 64 },
            { titulo: "Tipo", ancho: 26 },
            { titulo: "Paga desde", ancho: 32, align: "center" },
            { titulo: "Meses seguidos", ancho: 26, align: "center" },
            { titulo: "Racha desde", ancho: 32, align: "center" },
            { titulo: "Por mes", ancho: 36, align: "right" },
            { titulo: "Total racha", align: "right" },
          ],
          filas: lista.map((x) => [x.cliente, tipoTexto(x.tipo_cliente), textoMes(x.pagaDesde), x.meses, textoMes(x.desde), M(x.promedioMensual), M(x.totalRacha)]),
        }],
      };
    },
  },
  {
    id: "clientes",
    titulo: "Reporte de pagos por cliente",
    descripcion: "Pagos acumulados de cada cliente en el periodo (cobrado, pendiente, último pago) y su situación al día de hoy.",
    csvTitulo: "Clientes y pagos acumulados",
    csv: (d) => ({
      archivo: archivoBase("pagos_por_cliente", d),
      columnas: ["Cliente", "Nivel", "Tipo de cliente", "Estatus", "Pagos cobrados", "Último pago mensual (MXN)", "Mes del último pago", "Cobrado en el periodo (MXN)", "Pendiente (MXN)", "Último pago en el periodo", "Último pago (historial)", "Fecha de corte", "Situación hoy"],
      filas: d.resumen.porCliente.map((c) => [
        c.cliente, nivelTexto(c.nivel), tipoTexto(c.tipo_cliente), estatusTexto(c.estatus_cliente), c.pagos,
        c.ultimoPagoMensual ? numeroCsv(c.ultimoPagoMensual.monto) : "", c.ultimoPagoMensual ? textoMes(c.ultimoPagoMensual.mes) : "",
        numeroCsv(c.cobrado), numeroCsv(c.pendiente), c.ultimo_pago || "", c.cuenta?.ultimo_pago || "",
        c.cuenta?.proximo_pago || "", situacionCuenta(c.cuenta).texto,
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
      const sit = situacionCuenta(cuenta);
      const atraso = sit.detalle ? `${sit.texto} · ${sit.detalle}` : sit.texto;
      return {
        ...encabezadoPdf(d, `Historial de pagos · ${nombre}`),
        conteo: plural(d.pagos.length, "registro"),
        archivo: archivoBase(`historial_cliente_${d.filtros.cliente_id}`, d),
        secciones: [
          {
            titulo: "Estado de cuenta al día de hoy",
            columnas: [
              { titulo: "Nivel", ancho: 40 }, { titulo: "Tipo", ancho: 40 }, { titulo: "Estatus", ancho: 34 },
              { titulo: "Último pago", ancho: 40, align: "center" }, { titulo: "Fecha de corte", ancho: 44, align: "center" }, { titulo: "Situación" },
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
    descripcion: "Pagos registrados como pendientes o vencidos, y clientes con la mensualidad vencida hoy (activos o inactivos por falta de pago).",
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
            titulo: `Clientes con mensualidad vencida al día de hoy (activos o inactivos por falta de pago)  ·  ${r.vencidos.length}`,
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
      columnas: ["Posición", "Cliente", "Nivel", "Tipo de cliente", "Paga desde (primer pago)", "Pagos cobrados", "Meses con pago", "Promedio por mes (MXN)", "Cobrado (MXN)", "% del total"],
      filas: d.resumen.porCliente.filter((c) => c.cobrado > 0).slice(0, TOP_CLIENTES).map((c, i) => [
        i + 1, c.cliente, nivelTexto(c.nivel), tipoTexto(c.tipo_cliente), pagaDesde(d.mesesPagados, c.cliente_id),
        c.pagos, c.meses, numeroCsv(c.promedioMensual), numeroCsv(c.cobrado),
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
            { titulo: "Cliente", ancho: 64 }, { titulo: "Tipo", ancho: 26 }, { titulo: "Paga desde", ancho: 32, align: "center" },
            { titulo: "Meses", ancho: 18, align: "center" }, { titulo: "Por mes", ancho: 38, align: "right" },
            { titulo: "Cobrado", ancho: 42, align: "right" }, { titulo: "% del total", align: "center" },
          ],
          filas: top.map((c) => [c.cliente, tipoTexto(c.tipo_cliente), textoMes(pagaDesde(d.mesesPagados, c.cliente_id)), c.meses, M(c.promedioMensual), M(c.cobrado), pct(c.cobrado, d.resumen.cobrado)]),
          pie: { texto: `Subtotal top ${top.length} (${pct(sumaTop, d.resumen.cobrado)} del total ${M(d.resumen.cobrado)})`, columna: 5, valor: M(sumaTop) },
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
    id: "tipos",
    titulo: "Ingresos por tipo de cliente y tipo de pago",
    descripcion: "Qué tipo de cliente paga más (general, propietario, renta) y con qué método paga cada uno.",
    csvTitulo: "Ingresos por tipo de cliente y método",
    csv: (d) => {
      const metodos = Object.keys(METODOS);
      const de = (t, m) => t.metodos.find((x) => x.metodo === m)?.cobrado || 0;
      return {
        archivo: archivoBase("ingresos_por_tipo_cliente", d),
        columnas: ["Tipo de cliente", "Clientes que pagaron", "Pagos cobrados", "Cobrado (MXN)", "% del total", "Ticket promedio (MXN)", ...metodos.map((m) => `${metodoTexto(m)} (MXN)`)],
        filas: d.resumen.porTipoCliente.map((t) => [
          tipoClienteTexto(t.tipo), t.clientes, t.pagos, numeroCsv(t.cobrado),
          d.resumen.cobrado ? Math.round((t.cobrado / d.resumen.cobrado) * 1000) / 10 : 0,
          numeroCsv(t.pagos ? t.cobrado / t.pagos : 0),
          ...metodos.map((m) => numeroCsv(de(t, m))),
        ]),
      };
    },
    pdf: (d) => {
      const r = d.resumen;
      const metodos = Object.keys(METODOS);
      const de = (t, m) => t.metodos.find((x) => x.metodo === m)?.cobrado || 0;
      return {
        ...encabezadoPdf(d, "Ingresos por tipo de cliente y tipo de pago"),
        conteo: plural(r.porTipoCliente.length, "tipo"),
        archivo: archivoBase("reporte_ingresos_por_tipo_cliente", d),
        secciones: [
          {
            titulo: "Ingresos por tipo de cliente", columnas: COL.tipos, filas: filasTiposPdf(r), numerar: false,
            pie: { texto: "Total", columna: 3, valor: M(r.cobrado) },
          },
          {
            titulo: "Método de pago de cada tipo de cliente",
            columnas: [
              { titulo: "Tipo de cliente", ancho: 55 },
              ...metodos.map((m) => ({ titulo: metodoTexto(m), ancho: 52, align: "right" })),
              { titulo: "Total", align: "right" },
            ],
            filas: r.porTipoCliente.map((t) => [tipoClienteTexto(t.tipo), ...metodos.map((m) => M(de(t, m))), M(t.cobrado)]),
            numerar: false,
            pie: { texto: "Total", columna: metodos.length + 1, valor: M(r.cobrado) },
          },
        ],
      };
    },
  },
  {
    id: "precios",
    titulo: "Precio por tipo de cliente",
    descripcion: "Precio de mensualidad más común de cada tipo de cliente, otros precios, promedio y rango.",
    csvTitulo: "Precios de mensualidad por tipo de cliente",
    csv: (d) => ({
      archivo: archivoBase("precios_por_tipo_cliente", d),
      columnas: ["Tipo de cliente", "Precio (MXN)", "Mensualidades con este precio", "% de las mensualidades del tipo", "Es el precio más común", "Promedio del tipo (MXN)", "Mínimo (MXN)", "Máximo (MXN)"],
      filas: d.resumen.preciosPorTipo.flatMap((t) => t.precios.map((x, i) => [
        tipoClienteTexto(t.tipo), numeroCsv(x.precio), x.pagos,
        t.mensualidades ? Math.round((x.pagos / t.mensualidades) * 1000) / 10 : 0,
        i === 0 ? "Sí" : "No", numeroCsv(t.promedio), numeroCsv(t.minimo), numeroCsv(t.maximo),
      ])),
    }),
    pdf: (d) => {
      const r = d.resumen;
      return {
        ...encabezadoPdf(d, "Precio por tipo de cliente"),
        conteo: plural(r.preciosPorTipo.length, "tipo"),
        archivo: archivoBase("reporte_precios_por_tipo_cliente", d),
        secciones: [
          {
            titulo: `Precio de mensualidad por tipo de cliente (sin montos menores a ${M(MONTO_MINIMO_PRECIO)})`,
            columnas: [
              { titulo: "Tipo de cliente", ancho: 40 },
              { titulo: "Precio más común", ancho: 38, align: "right" },
              { titulo: "% mensualidades", ancho: 30, align: "center" },
              { titulo: "Promedio", ancho: 38, align: "right" },
              { titulo: "Mínimo", ancho: 34, align: "right" },
              { titulo: "Máximo", ancho: 34, align: "right" },
              { titulo: "Mensualidades", align: "center" },
            ],
            filas: r.preciosPorTipo.map((t) => [
              tipoClienteTexto(t.tipo), t.comun ? M(t.comun.precio) : "-", t.comun ? pct(t.comun.pagos, t.mensualidades) : "-",
              M(t.promedio), M(t.minimo), M(t.maximo), t.mensualidades,
            ]),
            numerar: false,
          },
          {
            titulo: "Todos los precios cobrados por tipo de cliente",
            columnas: [
              { titulo: "Tipo de cliente", ancho: 50 },
              { titulo: "Precio", ancho: 50, align: "right" },
              { titulo: "Mensualidades", ancho: 40, align: "center" },
              { titulo: "% del tipo", align: "center" },
            ],
            filas: r.preciosPorTipo.flatMap((t) => t.precios.map((x) => [tipoClienteTexto(t.tipo), M(x.precio), x.pagos, pct(x.pagos, t.mensualidades)])),
            numerar: false,
          },
        ],
      };
    },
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
