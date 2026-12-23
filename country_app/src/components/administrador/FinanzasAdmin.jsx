import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "react-toastify"
import {
  BarChart3, CalendarClock, CheckCircle, CreditCard, Download, FileSpreadsheet, FileText,
  Filter, Lock, Receipt, RefreshCw, Search, Users, Wallet, X, AlertTriangle, TrendingUp,
} from "lucide-react"
import "../../CSS/Contabilidad.css"
import "../../CSS/DashboardCaballos.css"
import "../../CSS/Finanzas.css"
import { ChartEmpty } from "./MiniCharts"
import { BarrasRanking, BarraSegmentada, BarrasDivididas } from "./GraficasFinanzas"
import { formatearMoneda } from "../../utils/moneda"
import { descargarCsv } from "../../utils/csv"
import { generarReportePdf, fechaCorta } from "../../utils/reportePdf"
import { obtenerUsernameToken } from "../../utils/sesion"
import {
  USUARIOS_REPORTES_FINANCIEROS, NIVELES, TIPOS_CLIENTE, METODOS, ESTADOS_PAGO, ESTATUS_CLIENTE,
  PERIODOS, FILTROS_VACIOS, aQuery, textoPeriodo, filtrosActivos, calcularResumen, indicadores,
  REPORTES, reporte, MONTO_MINIMO_PRECIO, ALERTAS_PAGO, detectarAlertas, csvPagosVista, mesesEnObservacion, ETIQUETA_VARIOS_MESES, calcularRachas, situacionCuenta, textoMes, pagaDesde, COLOR_METODO, COLOR_TIPO_CLIENTE, ORDEN_TIPOS, monedaCorta, nivelTexto, tipoTexto, metodoTexto, estadoTexto, pct,
} from "../../utils/finanzas"

// Módulo de Finanzas (sección 12): filtros avanzados, indicadores y
// exportación CSV/PDF. Solo para las cuentas de USUARIOS_REPORTES_FINANCIEROS;
// el backend (/api/finanzas) valida el permiso de nuevo en cada petición.
const API = "https://elrefugiocountryclub.com/api/api/finanzas"
const CLAVE_FILTROS = "finanzas_filtros"
const CLAVE_VISTA = "finanzas_vista"

const VISTAS = [
  { key: "resumen", label: "Resumen", icon: BarChart3 },
  { key: "pagos", label: "Pagos", icon: Receipt },
  { key: "clientes", label: "Clientes", icon: Users },
  { key: "exportar", label: "Exportar reportes", icon: Download },
]


const M = (v) => formatearMoneda(v, "$0 MXN")

const hoyLocal = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

const leerGuardado = (clave, porDefecto) => {
  try {
    const crudo = sessionStorage.getItem(clave)
    return crudo ? JSON.parse(crudo) : porDefecto
  } catch {
    return porDefecto
  }
}

// Botones CSV / PDF reutilizados en tarjetas, tablas y la sección de exportación.
function BotonesExportar({ id, onExportar, ocupado, deshabilitado, compacto }) {
  const cargando = (formato) => ocupado === `${id}:${formato}`
  return (
    <div className={`fin-export-btns${compacto ? " fin-export-btns-compact" : ""}`}>
      <button
        type="button"
        className="fin-btn fin-btn-csv"
        disabled={deshabilitado || !!ocupado}
        onClick={() => onExportar(id, "csv")}
        title="Descargar CSV (Excel)"
      >
        <FileSpreadsheet size={15} /> {cargando("csv") ? "…" : "CSV"}
      </button>
      <button
        type="button"
        className="fin-btn fin-btn-pdf"
        disabled={deshabilitado || !!ocupado}
        onClick={() => onExportar(id, "pdf")}
        title="Descargar PDF"
      >
        <FileText size={15} /> {cargando("pdf") ? "Generando…" : "PDF"}
      </button>
    </div>
  )
}

function Tarjeta({ icon, titulo, children, caption, exportar }) {
  const Icono = icon
  return (
    <div className="home-insight-card dc-card fin-card">
      <div className="home-insight-head fin-card-head">
        <span className="home-insight-icon"><Icono size={18} /></span>
        <span className="home-insight-title">{titulo}</span>
        {exportar}
      </div>
      {children}
      {caption && <p className="home-insight-caption">{caption}</p>}
    </div>
  )
}

export default function FinanzasAdmin() {
  const autorizado = USUARIOS_REPORTES_FINANCIEROS.includes(obtenerUsernameToken())

  const [aplicados, setAplicados] = useState(() => ({ ...FILTROS_VACIOS, ...leerGuardado(CLAVE_FILTROS, {}) }))
  const [borrador, setBorrador] = useState(aplicados)
  const [vista, setVista] = useState(() => leerGuardado(CLAVE_VISTA, "resumen"))
  const [datos, setDatos] = useState(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState(null)
  const [ocupado, setOcupado] = useState(null)
  // Filtro propio de la gráfica "Clientes que pagan cada mes" (tipo de cliente)
  const [tipoClientesMes, setTipoClientesMes] = useState("")

  const hoy = datos?.hoy || hoyLocal()

  useEffect(() => { sessionStorage.setItem(CLAVE_FILTROS, JSON.stringify(aplicados)) }, [aplicados])
  useEffect(() => { sessionStorage.setItem(CLAVE_VISTA, JSON.stringify(vista)) }, [vista])

  const cargar = useCallback(async (filtros) => {
    setCargando(true)
    setError(null)
    try {
      const res = await fetch(`${API}?${aQuery(filtros, hoyLocal())}`)
      if (res.status === 403) throw new Error("Tu cuenta no tiene permiso para consultar la información financiera.")
      if (!res.ok) throw new Error(`No se pudo cargar la información financiera (error ${res.status}).`)
      const json = await res.json()
      setDatos({ ...json, filtrosConsultados: filtros })
    } catch (e) {
      setDatos(null)
      setError(e.message || "No se pudo conectar con el servidor.")
      toast.error(e.message || "No se pudo conectar con el servidor.")
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    if (autorizado) cargar(aplicados)
  }, [aplicados, autorizado, cargar])

  const resumen = useMemo(
    () => (datos ? calcularResumen(datos.pagos, datos.cuentas, datos.hoy) : null),
    [datos]
  )

  // Los reportes usan EXACTAMENTE los filtros con los que se consultaron los datos.
  const datosReporte = useMemo(() => (datos && resumen ? {
    pagos: datos.pagos,
    cuentas: datos.cuentas,
    resumen,
    filtros: datos.filtrosConsultados,
    catalogos: datos.catalogos,
    hoy: datos.hoy,
    tipoLocal: tipoClientesMes,
    mesesPagados: datos.mesesPagados,
    rachas: calcularRachas({
      mesesPagados: datos.mesesPagados,
      montosMes: datos.montosMes,
      cuentas: datos.cuentas,
      filtros: datos.filtrosConsultados,
      hoy: datos.hoy,
      tipo: tipoClientesMes,
    }),
  } : null), [datos, resumen, tipoClientesMes])

  const hayCambiosSinAplicar = JSON.stringify(borrador) !== JSON.stringify(aplicados)
  const chips = filtrosActivos(aplicados, datos?.catalogos)

  const cambiar = (clave, valor) => setBorrador((b) => ({ ...b, [clave]: valor }))
  const aplicar = () => setAplicados({ ...borrador })
  const limpiar = () => {
    setBorrador({ ...FILTROS_VACIOS })
    setAplicados({ ...FILTROS_VACIOS })
  }
  const quitarFiltro = (clave) => {
    const nuevo = { ...aplicados, [clave]: "" }
    setAplicados(nuevo)
    setBorrador(nuevo)
  }
  // Historial completo del cliente: se quitan periodo y demás filtros,
  // solo queda el cliente elegido.
  const verHistorial = (clienteId, nombreCliente) => {
    const nuevo = { ...FILTROS_VACIOS, cliente_id: String(clienteId) }
    setAplicados(nuevo)
    setBorrador(nuevo)
    setVista("pagos")
    toast.info(`Mostrando todo el historial de pagos${nombreCliente ? ` de ${nombreCliente}` : ""}.`)
  }

  const exportar = async (id, formato) => {
    const rep = reporte(id)
    if (!rep || !datosReporte) return
    if (rep.requiereCliente && !datosReporte.filtros.cliente_id) {
      toast.info("Elige un cliente en los filtros para descargar su historial.")
      return
    }
    if (hayCambiosSinAplicar) {
      toast.info("Tienes cambios en los filtros sin aplicar: el archivo usa los filtros aplicados.")
    }
    setOcupado(`${id}:${formato}`)
    try {
      if (formato === "csv") {
        const { archivo, columnas, filas } = rep.csv(datosReporte)
        descargarCsv(archivo, columnas, filas)
      } else {
        await generarReportePdf(rep.pdf(datosReporte))
      }
      toast.success(`${rep.titulo}: ${formato.toUpperCase()} descargado.`)
    } catch (e) {
      console.error(e)
      toast.error(`No se pudo generar el ${formato.toUpperCase()}. Intenta de nuevo.`)
    } finally {
      setOcupado(null)
    }
  }

  if (!autorizado) {
    return (
      <div className="fin-denegado">
        <Lock size={28} />
        <p>Solo las cuentas autorizadas pueden consultar y descargar los reportes financieros.</p>
      </div>
    )
  }

  const exportarProps = { onExportar: exportar, ocupado, deshabilitado: cargando || !datosReporte }

  return (
    <div className="fin-wrap">
      <div className="fin-header">
        <div>
          <h2 className="fin-title">Finanzas</h2>
          <p className="fin-subtitle">
            {textoPeriodo(aplicados, hoy)}
            {resumen ? ` · ${resumen.numRegistros} ${resumen.numRegistros === 1 ? "registro" : "registros"}` : ""}
            {" · Montos en MXN"}
          </p>
        </div>
        <button type="button" className="fin-btn fin-btn-ghost" onClick={() => cargar(aplicados)} disabled={cargando}>
          <RefreshCw size={15} className={cargando ? "fin-spin" : ""} /> Actualizar
        </button>
      </div>

      {/* ---------- Filtros ---------- */}
      <div className="fin-filtros">
        <div className="fin-periodos" role="group" aria-label="Periodo">
          {PERIODOS.map(([clave, texto]) => (
            <button
              key={clave}
              type="button"
              className={`fin-periodo${borrador.periodo === clave ? " fin-periodo-activo" : ""}`}
              onClick={() => cambiar("periodo", clave)}
            >
              {texto}
            </button>
          ))}
          {borrador.periodo === "dia" && (
            <input type="date" value={borrador.dia || hoy} onChange={(e) => cambiar("dia", e.target.value)} />
          )}
          {borrador.periodo === "semana" && (
            <label className="fin-inline">Semana que contiene
              <input type="date" value={borrador.semana || hoy} onChange={(e) => cambiar("semana", e.target.value)} />
            </label>
          )}
          {borrador.periodo === "mes" && (
            <input type="month" value={borrador.mes || hoy.slice(0, 7)} onChange={(e) => cambiar("mes", e.target.value)} />
          )}
          {borrador.periodo === "anio" && (
            <input
              type="number" min="2000" max="2100" className="fin-anio"
              value={borrador.anio || hoy.slice(0, 4)} onChange={(e) => cambiar("anio", e.target.value)}
            />
          )}
          {borrador.periodo === "rango" && (
            <>
              <label className="fin-inline">Desde <input type="date" value={borrador.desde} onChange={(e) => cambiar("desde", e.target.value)} /></label>
              <label className="fin-inline">Hasta <input type="date" value={borrador.hasta} onChange={(e) => cambiar("hasta", e.target.value)} /></label>
            </>
          )}
        </div>

        <div className="fin-selects">
          <label>Cliente
            <select value={borrador.cliente_id} onChange={(e) => cambiar("cliente_id", e.target.value)}>
              <option value="">Todos</option>
              {(datos?.catalogos?.clientes || []).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
          </label>
          <label>Nivel
            <select value={borrador.nivel} onChange={(e) => cambiar("nivel", e.target.value)}>
              <option value="">Todos</option>
              {Object.entries(NIVELES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Tipo de cliente
            <select value={borrador.tipo_cliente} onChange={(e) => cambiar("tipo_cliente", e.target.value)}>
              <option value="">Todos</option>
              {Object.entries(TIPOS_CLIENTE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Concepto
            <select value={borrador.concepto} onChange={(e) => cambiar("concepto", e.target.value)}>
              <option value="">Todos</option>
              {(datos?.catalogos?.conceptos || []).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>Método de pago
            <select value={borrador.metodo} onChange={(e) => cambiar("metodo", e.target.value)}>
              <option value="">Todos</option>
              {Object.entries(METODOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Estado de pago
            <select value={borrador.estado} onChange={(e) => cambiar("estado", e.target.value)}>
              <option value="">Todos</option>
              {Object.entries(ESTADOS_PAGO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Clientes
            <select value={borrador.estatus_cliente} onChange={(e) => cambiar("estatus_cliente", e.target.value)}>
              <option value="">Activos e inactivos</option>
              {Object.entries(ESTATUS_CLIENTE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>

        <div className="fin-filtros-acciones">
          <div className="fin-chips">
            {chips.length === 0 && <span className="fin-chips-vacio"><Filter size={13} /> Sin filtros adicionales</span>}
            {chips.map((c) => (
              <span key={c.clave} className="fin-chip">
                {c.etiqueta}: <strong>{c.valor}</strong>
                <button type="button" aria-label={`Quitar filtro ${c.etiqueta}`} onClick={() => quitarFiltro(c.clave)}><X size={12} /></button>
              </span>
            ))}
          </div>
          <div className="fin-filtros-btns">
            <button type="button" className="fin-btn fin-btn-ghost" onClick={limpiar}>Limpiar filtros</button>
            <button type="button" className="fin-btn fin-btn-primary" onClick={aplicar} disabled={!hayCambiosSinAplicar || cargando}>
              Aplicar filtros
            </button>
          </div>
        </div>
        {hayCambiosSinAplicar && <p className="fin-aviso">Hay cambios sin aplicar. Los datos y las descargas usan los filtros aplicados.</p>}
      </div>

      {/* ---------- Vistas ---------- */}
      <div className="fin-tabs">
        {VISTAS.map((v) => {
          const Icono = v.icon
          return (
            <button
              key={v.key}
              type="button"
              className={`fin-tab${vista === v.key ? " fin-tab-activa" : ""}`}
              onClick={() => setVista(v.key)}
            >
              <Icono size={16} /> {v.label}
            </button>
          )
        })}
      </div>

      {error && <div className="fin-error">{error}</div>}
      {!error && !resumen && <ChartEmpty loading={cargando} />}

      {resumen && vista === "resumen" && (
        <VistaResumen
          resumen={resumen} exportarProps={exportarProps} hoy={hoy}
          rachas={datosReporte?.rachas} mesesPagados={datos.mesesPagados}
          tipoLocal={tipoClientesMes} setTipoLocal={setTipoClientesMes}
        />
      )}
      {resumen && vista === "pagos" && (
        <VistaPagos
          key={JSON.stringify(datos.filtrosConsultados)}
          pagos={datos.pagos} resumen={resumen} exportarProps={exportarProps} hoy={hoy}
          clienteFiltrado={!!aplicados.cliente_id}
        />
      )}
      {resumen && vista === "clientes" && (
        <VistaClientes resumen={resumen} exportarProps={exportarProps} onVerHistorial={verHistorial} />
      )}
      {resumen && vista === "exportar" && (
        <VistaExportar exportarProps={exportarProps} clienteElegido={!!datosReporte?.filtros.cliente_id} />
      )}
    </div>
  )
}

function VistaResumen({ resumen: r, exportarProps, hoy, rachas, mesesPagados, tipoLocal, setTipoLocal }) {
  const mesActual = hoy.slice(0, 7)
  // Fechas posteriores al mes actual suelen ser errores de captura (ej. 2926): no se grafican.
  const mesesValidos = r.porMes.filter((m) => m.mes <= mesActual)
  const mesesFuturos = r.porMes.length - mesesValidos.length
  const mesesConCobro = mesesValidos.filter((m) => m.cobrado > 0)
  const promedioMensual = mesesConCobro.length ? mesesConCobro.reduce((t, m) => t + m.cobrado, 0) / mesesConCobro.length : 0
  const mejorMes = mesesConCobro.reduce((a, m) => (m.cobrado > (a?.cobrado ?? -1) ? m : a), null)
  const facturado = r.cobrado + r.pendiente
  const activos = r.porCliente.length

  const metodos = r.porMetodo.map((m) => ({
    clave: m.metodo,
    etiqueta: metodoTexto(m.metodo),
    valor: m.cobrado,
    color: COLOR_METODO[m.metodo] || "#8a817c",
    detalle: `${m.pagos} ${m.pagos === 1 ? "pago" : "pagos"}`,
  }))
  const nombreTipo = (t) => (t ? tipoTexto(t) : "Sin tipo asignado")
  const tiposRanking = r.porTipoCliente.map((t, i) => ({
    clave: t.tipo || "sin_tipo",
    prefijo: i + 1,
    etiqueta: nombreTipo(t.tipo),
    valor: t.cobrado,
    color: COLOR_TIPO_CLIENTE[t.tipo] || "#8a817c",
    detalle: `${t.clientes} ${t.clientes === 1 ? "cliente" : "clientes"} · ${t.pagos} ${t.pagos === 1 ? "pago" : "pagos"} · ticket ${M(t.pagos ? t.cobrado / t.pagos : 0)}`,
  }))
  const leyendaMetodos = Object.keys(COLOR_METODO)
    .filter((m) => r.porMetodo.some((x) => x.metodo === m))
    .map((m) => ({ clave: m, etiqueta: metodoTexto(m), color: COLOR_METODO[m] }))
  const tiposMetodo = r.porTipoCliente.map((t) => ({
    clave: t.tipo || "sin_tipo",
    etiqueta: nombreTipo(t.tipo),
    total: t.cobrado,
    partes: leyendaMetodos.map((l) => ({ ...l, valor: t.metodos.find((x) => x.metodo === l.clave)?.cobrado || 0 })),
  }))
  // Clientes que pagan cada mes (por tipo de cliente)
  const tiposSerie = ORDEN_TIPOS
    .filter((t) => mesesValidos.some((m) => m.tipos[t]))
    .map((t) => ({ clave: t, etiqueta: t ? tipoTexto(t) : "Sin tipo", color: COLOR_TIPO_CLIENTE[t] || "#8a817c" }))
  // Con el filtro de tipo de la gráfica, todo se calcula solo con ese tipo
  const tiposVisibles = tiposSerie.filter((t) => !tipoLocal || t.clave === tipoLocal)
  const delTipo = (m, campo) => tiposVisibles.reduce((t, x) => t + (m.tipos[x.clave]?.[campo] || 0), 0)
  const mesesTipo = mesesValidos.filter((m) => delTipo(m, "pagos") > 0)
  const promClientes = mesesTipo.length ? mesesTipo.reduce((t, m) => t + delTipo(m, "clientes"), 0) / mesesTipo.length : 0
  const promPagos = mesesTipo.length ? mesesTipo.reduce((t, m) => t + delTipo(m, "pagos"), 0) / mesesTipo.length : 0
  const mesMasClientes = mesesTipo.reduce((a, m) => (delTipo(m, "clientes") > (a ? delTipo(a, "clientes") : -1) ? m : a), null)
  const clientesDistintos = tipoLocal ? (r.porTipoCliente.find((t) => t.tipo === tipoLocal)?.clientes || 0) : r.clientesPagaron
  const listaRachas = rachas ? (rachas.modo === "mes" ? rachas.lista : rachas.lista.slice(0, 10)) : []
  const maxRacha = Math.max(...listaRachas.map((x) => x.meses), 1)
  const kpi = Object.fromEntries(indicadores(r).map((k) => [k.clave, k]))

  return (
    <>
      {/* Indicadores: el principal destacado y cuatro de apoyo */}
      <div className="fr-kpis">
        <div className="fr-hero">
          <span className="fr-hero-label"><Wallet size={16} /> {kpi.cobrado.etiqueta}</span>
          <span className="fr-hero-valor">{kpi.cobrado.valor}</span>
          <div className="fr-hero-stats">
            <div><span>{kpi.ticket.etiqueta}</span><strong>{kpi.ticket.valor}</strong></div>
            <div><span>Promedio mensual</span><strong>{M(promedioMensual)}</strong></div>
            <div><span>Mejor mes</span><strong>{mejorMes ? `${mejorMes.etiqueta} · ${monedaCorta(mejorMes.cobrado)}` : "-"}</strong></div>
          </div>
        </div>
        <div className="fr-tile">
          <span className="fr-tile-icon"><CheckCircle size={18} /></span>
          <span className="fr-tile-valor">{kpi.pagos.valor}</span>
          <span className="fr-tile-label">{kpi.pagos.etiqueta}</span>
          <span className="fr-tile-sub">de {r.numRegistros} registros en el periodo</span>
        </div>
        <div className="fr-tile">
          <span className="fr-tile-icon"><Users size={18} /></span>
          <span className="fr-tile-valor">{kpi.clientes.valor}</span>
          <span className="fr-tile-label">{kpi.clientes.etiqueta}</span>
          <span className="fr-tile-sub">{activos} clientes con movimientos</span>
        </div>
        <div className="fr-tile fr-tile-aviso">
          <span className="fr-tile-icon"><CalendarClock size={18} /></span>
          <span className="fr-tile-valor">{kpi.pendiente.valor}</span>
          <span className="fr-tile-label">{kpi.pendiente.etiqueta}</span>
          <span className="fr-tile-sub">{r.porCobrar.length} {r.porCobrar.length === 1 ? "pago" : "pagos"} · {pct(r.pendiente, facturado)} de lo facturado</span>
        </div>
        <div className="fr-tile fr-tile-critico">
          <span className="fr-tile-icon"><AlertTriangle size={18} /></span>
          <span className="fr-tile-valor">{kpi.vencidos.valor}</span>
          <span className="fr-tile-label">{kpi.vencidos.etiqueta}</span>
          <span className="fr-tile-sub">clientes activos con atraso</span>
        </div>
      </div>

      <div className="fr-grid">
        <Tarjeta
          icon={Users} titulo="Tipos de cliente que más pagan"
          caption="Ordenados por monto cobrado en el periodo."
          exportar={<BotonesExportar id="tipos" compacto {...exportarProps} />}
        >
          {tiposRanking.length ? <BarrasRanking filas={tiposRanking} formato={M} total={r.cobrado} /> : <ChartEmpty loading={false} />}
        </Tarjeta>
        <Tarjeta
          icon={CreditCard} titulo="Tipo de pago"
          caption="Monto cobrado por método de pago."
          exportar={<BotonesExportar id="metodos" compacto {...exportarProps} />}
        >
          {metodos.length ? <BarraSegmentada partes={metodos} formato={M} /> : <ChartEmpty loading={false} />}
        </Tarjeta>
      </div>

      <Tarjeta
        icon={Receipt} titulo="Precio por tipo de cliente"
        caption={`Calculado con los pagos de mensualidad cobrados en el periodo. No cuenta montos menores a ${M(MONTO_MINIMO_PRECIO)} (registros simbólicos).`}
        exportar={<BotonesExportar id="precios" compacto {...exportarProps} />}
      >
        {r.preciosPorTipo.length ? (
          <div className="fr-precios">
            {r.preciosPorTipo.map((t) => (
              <div key={t.tipo || "sin_tipo"} className="fr-precio" style={{ "--tipo": COLOR_TIPO_CLIENTE[t.tipo] || "#8a817c" }}>
                <span className="fr-precio-tipo">{t.tipo ? tipoTexto(t.tipo) : "Sin tipo asignado"}</span>
                <span className="fr-precio-valor">{t.comun ? M(t.comun.precio) : "-"}<small>/mes</small></span>
                <span className="fr-precio-sub">
                  Precio más común · {t.comun ? `${t.comun.pagos} de ${t.mensualidades} mensualidades (${pct(t.comun.pagos, t.mensualidades)})` : ""}
                </span>
                <div className="fr-precio-lista">
                  <div className="fr-precio-lista-head">
                    <span>{t.precios.length} {t.precios.length === 1 ? "precio registrado" : "precios registrados"}</span>
                    <span>Mensualidades</span>
                  </div>
                  <ul>
                    {t.precios.map((x, k) => (
                      <li key={x.precio} className={k === 0 ? "fr-precio-comun" : ""}>
                        <span className="fr-precio-monto">{M(x.precio)}</span>
                        <span className="fr-precio-barra">
                          <span style={{ width: `${(x.pagos / t.precios[0].pagos) * 100}%` }} />
                        </span>
                        <span className="fr-precio-cuenta">{x.pagos} <em>({pct(x.pagos, t.mensualidades)})</em></span>
                      </li>
                    ))}
                  </ul>
                </div>
                <dl className="fr-precio-datos">
                  <div><dt>Promedio</dt><dd>{M(t.promedio)}</dd></div>
                  <div><dt>Rango</dt><dd>{t.minimo === t.maximo ? M(t.minimo) : `${monedaCorta(t.minimo)} – ${monedaCorta(t.maximo)}`}</dd></div>
                  <div><dt>Clientes</dt><dd>{t.clientes}</dd></div>
                </dl>
              </div>
            ))}
          </div>
        ) : <p className="fin-vacio">No hay pagos de mensualidad con los filtros aplicados.</p>}
      </Tarjeta>

      <Tarjeta
        icon={Wallet} titulo="Cómo paga cada tipo de cliente"
        caption="Cada barra es el total cobrado a ese tipo de cliente, dividido por método de pago."
        exportar={<BotonesExportar id="tipos" compacto {...exportarProps} />}
      >
        {tiposMetodo.length ? <BarrasDivididas filas={tiposMetodo} leyenda={leyendaMetodos} formato={M} /> : <ChartEmpty loading={false} />}
      </Tarjeta>

      <Tarjeta
        icon={BarChart3} titulo="Clientes que pagan cada mes"
        exportar={<BotonesExportar id="clientesmes" compacto {...exportarProps} />}
        caption={mesesFuturos > 0
          ? `${mesesFuturos} ${mesesFuturos === 1 ? "mes con fecha futura (posible error de captura) no se cuenta" : "meses con fecha futura (posible error de captura) no se cuentan"} en los promedios.`
          : undefined}
      >
        {tiposSerie.length > 1 && (
          <div className="fr-filtro-grafica" role="group" aria-label="Filtrar por tipo de cliente">
            <span>Tipo de cliente:</span>
            {[{ clave: "", etiqueta: "Todos", color: null }, ...tiposSerie].map((t) => (
              <button
                key={t.clave || "todos"}
                type="button"
                className={`fin-periodo${tipoLocal === t.clave ? " fin-periodo-activo" : ""}`}
                onClick={() => setTipoLocal(t.clave)}
              >
                {t.color && <span className="fg-swatch" style={{ background: t.color }} />}{t.etiqueta}
              </button>
            ))}
          </div>
        )}
        {mesesValidos.length ? (
          <>
            <div className="fr-mini-kpis">
              <div className="fr-tile">
                <span className="fr-tile-icon"><Users size={18} /></span>
                <span className="fr-tile-valor">{clientesDistintos}</span>
                <span className="fr-tile-label">Clientes distintos en el periodo</span>
              </div>
              <div className="fr-tile">
                <span className="fr-tile-icon"><TrendingUp size={18} /></span>
                <span className="fr-tile-valor">{Math.round(promClientes)}</span>
                <span className="fr-tile-label">Promedio de clientes por mes</span>
              </div>
              <div className="fr-tile">
                <span className="fr-tile-icon"><Receipt size={18} /></span>
                <span className="fr-tile-valor">{Math.round(promPagos)}</span>
                <span className="fr-tile-label">Promedio de pagos por mes</span>
              </div>
              <div className="fr-tile">
                <span className="fr-tile-icon"><CalendarClock size={18} /></span>
                <span className="fr-tile-valor">{mesMasClientes ? textoMes(mesMasClientes.mes) : "-"}</span>
                <span className="fr-tile-label">Mes con más clientes</span>
                {mesMasClientes && <span className="fr-tile-sub">{delTipo(mesMasClientes, "clientes")} clientes pagaron</span>}
              </div>
            </div>
          </>
        ) : <ChartEmpty loading={false} />}

        {rachas && (
          <div className="fr-rachas">
            <div className="fr-rachas-head">
              <div>
                <h4>
                  {rachas.modo === "mes"
                    ? `Pagaron en ${textoMes(rachas.mesRef)} sin fallar ningún mes · ${rachas.lista.length}`
                    : "Top 10 · clientes que no han fallado ningún mes"}
                </h4>
                <p>
                  {rachas.modo === "mes"
                    ? "Clientes que pagaron este mes y los meses seguidos que llevan pagando hasta él."
                    : `Racha actual de meses seguidos pagando, hasta ${textoMes(rachas.mesRef)}. Si aún no pagan el mes en curso se cuenta hasta el mes anterior.${rachas.lista.length > 10 ? ` El reporte incluye a los ${rachas.lista.length}.` : ""}`}
                </p>
              </div>
              <BotonesExportar id="constantes" compacto {...exportarProps} />
            </div>
            {listaRachas.length ? (
              <ol className="fr-rachas-lista">
                {listaRachas.map((x, i) => (
                  <li key={x.cliente_id}>
                    <span className="fg-ranking-prefijo">{i + 1}</span>
                    <div className="fr-racha-info">
                      <span className="fr-cliente">{x.cliente}</span>
                      <span className="fr-cliente-sub">
                        <span className="fg-swatch" style={{ background: COLOR_TIPO_CLIENTE[x.tipo_cliente] || "#8a817c" }} />
                        {tipoTexto(x.tipo_cliente)} · {x.desde === x.pagaDesde
                          ? `paga desde ${textoMes(x.pagaDesde)}, sin fallar`
                          : `paga desde ${textoMes(x.pagaDesde)} · seguido desde ${textoMes(x.desde)}`}
                        {!x.pagoMesRef && " · falta el mes en curso"}
                      </span>
                    </div>
                    <div className="fr-racha-barra">
                      <div style={{ width: `${(x.meses / maxRacha) * 100}%`, background: COLOR_TIPO_CLIENTE[x.tipo_cliente] || "#8a817c" }} />
                    </div>
                    <span className="fr-racha-meses">
                      <span><strong>{x.meses}</strong> {x.meses === 1 ? "mes" : "meses"}</span>
                      <em>{M(x.promedioMensual)}/mes</em>
                    </span>
                  </li>
                ))}
              </ol>
            ) : <p className="fin-vacio">Ningún cliente con meses seguidos pagando en este filtro.</p>}
          </div>
        )}
      </Tarjeta>

      <Tarjeta
        icon={TrendingUp} titulo="Clientes que más pagan"
        caption="Haz clic en un encabezado para ordenar. # es la posición por total cobrado. El reporte incluye los 20 primeros."
        exportar={<BotonesExportar id="top" compacto {...exportarProps} />}
      >
        <TablaTopClientes clientes={r.porCliente} total={r.cobrado} mesesPagados={mesesPagados} />
      </Tarjeta>
    </>
  )
}

const COLUMNAS_TOP = [
  { clave: "cliente", titulo: "Cliente", tipo: "texto" },
  { clave: "tipo", titulo: "Tipo", tipo: "texto" },
  { clave: "desde", titulo: "Paga desde", tipo: "texto" },
  { clave: "meses", titulo: "Meses", tipo: "numero", num: true },
  { clave: "promedioMensual", titulo: "Por mes", tipo: "numero", num: true },
  { clave: "cobrado", titulo: "Total", tipo: "numero", num: true },
  { clave: "pct", titulo: "% del total", tipo: "numero", num: true },
]

function TablaTopClientes({ clientes, total, mesesPagados }) {
  const [cuantos, setCuantos] = useState(10)
  const [orden, setOrden] = useState({ clave: "cobrado", dir: "desc" })

  const filas = useMemo(() => {
    const base = clientes
      .filter((c) => c.cobrado > 0)
      .map((c, i) => ({
        ...c,
        posicion: i + 1,
        tipo: tipoTexto(c.tipo_cliente),
        desde: pagaDesde(mesesPagados, c.cliente_id),
        pct: total ? c.cobrado / total : 0,
      }))
    const lista = cuantos === "todos" ? base : base.slice(0, cuantos)
    const col = COLUMNAS_TOP.find((x) => x.clave === orden.clave)
    const signo = orden.dir === "asc" ? 1 : -1
    return [...lista].sort((a, b) => {
      const va = a[orden.clave]
      const vb = b[orden.clave]
      const cmp = col.tipo === "numero" ? va - vb : String(va || "").localeCompare(String(vb || ""))
      return cmp * signo || a.posicion - b.posicion
    })
  }, [clientes, total, mesesPagados, cuantos, orden])

  const ordenarPor = (clave) => {
    const col = COLUMNAS_TOP.find((x) => x.clave === clave)
    setOrden((o) => (o.clave === clave
      ? { clave, dir: o.dir === "asc" ? "desc" : "asc" }
      : { clave, dir: col.tipo === "numero" ? "desc" : "asc" }))
  }

  const totalMostrado = filas.reduce((t, c) => t + c.cobrado, 0)
  const maxPct = Math.max(...filas.map((x) => x.pct), 0.0001)
  if (!clientes.some((c) => c.cobrado > 0)) return <ChartEmpty loading={false} />

  return (
    <>
      <div className="fr-filtro-grafica" role="group" aria-label="Cuántos clientes mostrar">
        <span>Mostrar:</span>
        {[[10, "Top 10"], [20, "Top 20"], ["todos", "Todos"]].map(([v, t]) => (
          <button key={v} type="button" className={`fin-periodo${cuantos === v ? " fin-periodo-activo" : ""}`} onClick={() => setCuantos(v)}>{t}</button>
        ))}
      </div>
      <div className="fin-tabla-wrap fr-tabla-top">
        <table className="fin-tabla">
          <thead>
            <tr>
              <th className="fin-num">#</th>
              {COLUMNAS_TOP.map((c) => (
                <th
                  key={c.clave}
                  className={`fr-th-orden${c.num ? " fin-num" : ""}${orden.clave === c.clave ? " fr-th-activa" : ""}`}
                  aria-sort={orden.clave === c.clave ? (orden.dir === "asc" ? "ascending" : "descending") : "none"}
                >
                  <button type="button" onClick={() => ordenarPor(c.clave)}>
                    {c.titulo}
                    <span className="fr-flecha">{orden.clave === c.clave ? (orden.dir === "asc" ? "▲" : "▼") : "↕"}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map((c) => (
              <tr key={c.cliente_id}>
                <td className="fin-num fr-posicion">{c.posicion}</td>
                <td>
                  <span className="fr-cliente">{c.cliente}</span>
                  <span className="fr-cliente-sub">{nivelTexto(c.nivel)} · {c.pagos} {c.pagos === 1 ? "pago" : "pagos"}</span>
                </td>
                <td>
                  <span className="fr-tipo-celda">
                    <span className="fg-swatch" style={{ background: COLOR_TIPO_CLIENTE[c.tipo_cliente] || "#8a817c" }} />{c.tipo}
                  </span>
                </td>
                <td>{textoMes(c.desde)}</td>
                <td className="fin-num">{c.meses}</td>
                <td className="fin-num">{M(c.promedioMensual)}</td>
                <td className="fin-num"><strong>{M(c.cobrado)}</strong></td>
                <td className="fin-num">
                  <span className="fr-pct">
                    <span className="fr-pct-barra"><span style={{ width: `${(c.pct / maxPct) * 100}%` }} /></span>
                    {(c.pct * 100).toFixed(1)}%
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={6}>{cuantos === "todos" ? `Todos los clientes · ${filas.length}` : `Subtotal top ${filas.length}`}</td>
              <td className="fin-num">{M(totalMostrado)}</td>
              <td className="fin-num">{total ? `${((totalMostrado / total) * 100).toFixed(1)}%` : "-"}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  )
}

const COLUMNAS_PAGOS = [
  { clave: "id", titulo: "Folio", num: true },
  { clave: "fecha", titulo: "Fecha" },
  { clave: "cliente", titulo: "Cliente" },
  { clave: "concepto", titulo: "Concepto" },
  { clave: "metodo", titulo: "Método" },
  { clave: "estado", titulo: "Estado" },
  { clave: "monto", titulo: "Monto", num: true },
  { clave: "observacion", titulo: "Observación" },
]
const REVISION_OPCIONES = [
  ["", "Todos los registros"],
  ["alertas", "Solo con alertas"],
  ...Object.entries(ALERTAS_PAGO).map(([k, v]) => [k, v.etiqueta]),
  ["variosMeses", ETIQUETA_VARIOS_MESES],
  ["conObservacion", "Con observación"],
]
const normalizar = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

function VistaPagos({ pagos, resumen, exportarProps, hoy, clienteFiltrado }) {
  const [busqueda, setBusqueda] = useState("")
  const [montoMin, setMontoMin] = useState("")
  const [montoMax, setMontoMax] = useState("")
  const [revision, setRevision] = useState("")
  const [orden, setOrden] = useState({ clave: "fecha", dir: "desc" })
  const [porPagina, setPorPagina] = useState(25)
  const [pagina, setPagina] = useState(1)

  const alertas = useMemo(() => detectarAlertas(pagos, hoy), [pagos, hoy])
  const conteoAlertas = useMemo(() => {
    const c = Object.fromEntries(Object.keys(ALERTAS_PAGO).map((k) => [k, 0]))
    alertas.forEach((lista) => lista.forEach((a) => { c[a] += 1 }))
    return c
  }, [alertas])

  // Pagos cuya observación indica que cubren más de un mes: Map(id → { meses, texto }).
  const variosMeses = useMemo(() => {
    const m = new Map()
    pagos.forEach((p) => { const vm = mesesEnObservacion(p.observacion); if (vm) m.set(p.id, vm) })
    return m
  }, [pagos])

  const filtrados = useMemo(() => {
    const q = normalizar(busqueda.trim().replace(/^#/, ""))
    const min = montoMin === "" ? null : Number(montoMin)
    const max = montoMax === "" ? null : Number(montoMax)
    const lista = pagos.filter((p) => {
      if (q && !normalizar(`${p.cliente} ${p.concepto} ${p.categoria} ${p.observacion || ""} ${p.id}`).includes(q)) return false
      if (min !== null && p.monto < min) return false
      if (max !== null && p.monto > max) return false
      if (revision === "alertas" && !alertas.has(p.id)) return false
      if (revision === "variosMeses" && !variosMeses.has(p.id)) return false
      if (revision === "conObservacion" && !p.observacion) return false
      if (ALERTAS_PAGO[revision] && !(alertas.get(p.id) || []).includes(revision)) return false
      return true
    })
    const signo = orden.dir === "asc" ? 1 : -1
    const num = orden.clave === "id" || orden.clave === "monto"
    return lista.sort((a, b) => {
      const cmp = num ? a[orden.clave] - b[orden.clave] : String(a[orden.clave] || "").localeCompare(String(b[orden.clave] || ""))
      return cmp * signo || b.id - a.id
    })
  }, [pagos, busqueda, montoMin, montoMax, revision, alertas, variosMeses, orden])

  const hayFiltrosTabla = busqueda || montoMin !== "" || montoMax !== "" || revision
  const paginas = Math.max(1, Math.ceil(filtrados.length / porPagina))
  const paginaActual = Math.min(pagina, paginas)
  const visibles = filtrados.slice((paginaActual - 1) * porPagina, paginaActual * porPagina)
  const sumaEstado = (pred) => filtrados.filter(pred).reduce((t, p) => t + p.monto, 0)
  const cobradoVista = sumaEstado((p) => p.estado === "pagado")
  const pendienteVista = sumaEstado((p) => p.estado === "pendiente" || p.estado === "vencido")

  const cambiar = (setter) => (e) => { setter(e.target.value); setPagina(1) }
  const limpiarTabla = () => { setBusqueda(""); setMontoMin(""); setMontoMax(""); setRevision(""); setPagina(1) }
  const ordenarPor = (clave) => {
    setOrden((o) => (o.clave === clave ? { clave, dir: o.dir === "asc" ? "desc" : "asc" } : { clave, dir: clave === "monto" || clave === "fecha" || clave === "id" ? "desc" : "asc" }))
    setPagina(1)
  }
  const descargarVista = () => {
    const { columnas, filas } = csvPagosVista(filtrados, alertas)
    descargarCsv("pagos_tabla", columnas, filas)
    toast.success(`CSV de la tabla descargado (${filtrados.length} registros).`)
  }

  return (
    <Tarjeta
      icon={Receipt} titulo={`Pagos · ${pagos.length} ${pagos.length === 1 ? "registro" : "registros"}`}
      exportar={<BotonesExportar id={clienteFiltrado ? "historial" : "general"} compacto {...exportarProps} />}
      caption={clienteFiltrado
        ? "CSV/PDF de arriba: historial del cliente filtrado (usa los filtros generales). “CSV de la tabla” descarga exactamente lo que ves aquí."
        : "CSV/PDF de arriba: reporte general con los filtros generales. “CSV de la tabla” descarga exactamente lo que ves aquí."}
    >
      {pagos.length ? (
        <>
          {/* Alertas de auditoría: clic para filtrar */}
          <div className="fp-alertas">
            {Object.entries(ALERTAS_PAGO).map(([k, a]) => (
              <button
                key={k}
                type="button"
                className={`fp-alerta fp-alerta-${k}${revision === k ? " fp-alerta-activa" : ""}`}
                disabled={!conteoAlertas[k]}
                onClick={() => { setRevision(revision === k ? "" : k); setPagina(1) }}
                title={a.descripcion}
              >
                <AlertTriangle size={13} /> {a.etiqueta} <strong>{conteoAlertas[k]}</strong>
              </button>
            ))}
            <button
              type="button"
              className={`fp-alerta fp-alerta-variosMeses${revision === "variosMeses" ? " fp-alerta-activa" : ""}`}
              disabled={!variosMeses.size}
              onClick={() => { setRevision(revision === "variosMeses" ? "" : "variosMeses"); setPagina(1) }}
              title="Según la observación capturada, el pago cubre más de un mes (ej. “PAGO DE JULIO Y AGOSTO”)."
            >
              <CalendarClock size={13} /> {ETIQUETA_VARIOS_MESES} <strong>{variosMeses.size}</strong>
            </button>
          </div>

          {/* Filtros de la tabla (inmediatos, sobre los datos ya cargados) */}
          <div className="fp-filtros">
            <label className="fp-buscar">
              <Search size={15} />
              <input type="search" placeholder="Buscar cliente, concepto, observación o folio (#123)" value={busqueda} onChange={cambiar(setBusqueda)} />
            </label>
            <label>Monto desde
              <input type="number" min="0" inputMode="decimal" placeholder="$0" value={montoMin} onChange={cambiar(setMontoMin)} />
            </label>
            <label>hasta
              <input type="number" min="0" inputMode="decimal" placeholder="Sin límite" value={montoMax} onChange={cambiar(setMontoMax)} />
            </label>
            <label>Revisión
              <select value={revision} onChange={cambiar(setRevision)}>
                {REVISION_OPCIONES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </label>
            <label>Filas
              <select value={porPagina} onChange={(e) => { setPorPagina(Number(e.target.value)); setPagina(1) }}>
                {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            {hayFiltrosTabla && <button type="button" className="fin-btn fin-btn-ghost" onClick={limpiarTabla}>Limpiar</button>}
            <button type="button" className="fin-btn fin-btn-csv fp-csv-vista" onClick={descargarVista} disabled={!filtrados.length}>
              <FileSpreadsheet size={15} /> CSV de la tabla
            </button>
          </div>

          <div className="fin-tabla-wrap">
            <table className="fin-tabla fp-tabla">
              <thead>
                <tr>
                  {COLUMNAS_PAGOS.map((c) => (
                    <th
                      key={c.clave}
                      className={`fr-th-orden${c.num ? " fin-num" : ""}${orden.clave === c.clave ? " fr-th-activa" : ""}`}
                      aria-sort={orden.clave === c.clave ? (orden.dir === "asc" ? "ascending" : "descending") : "none"}
                    >
                      <button type="button" onClick={() => ordenarPor(c.clave)}>
                        {c.titulo}<span className="fr-flecha">{orden.clave === c.clave ? (orden.dir === "asc" ? "▲" : "▼") : "↕"}</span>
                      </button>
                    </th>
                  ))}
                  <th>Alertas</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((p) => {
                  const al = alertas.get(p.id) || []
                  return (
                    <tr key={p.id} className={al.some((a) => a !== "pendiente") ? "fp-fila-alerta" : ""}>
                      <td className="fin-num fr-posicion">#{p.id}</td>
                      <td className={al.includes("futura") ? "fp-dato-alerta" : ""}>{fechaCorta(p.fecha)}</td>
                      <td>
                        <span className="fr-cliente">{p.cliente}</span>
                        <span className="fr-cliente-sub">
                          <span className="fg-swatch" style={{ background: COLOR_TIPO_CLIENTE[p.tipo_cliente] || "#8a817c" }} />
                          {tipoTexto(p.tipo_cliente)} · {nivelTexto(p.nivel)}{p.estatus_cliente && p.estatus_cliente !== "activo" ? " · inactivo" : ""}
                        </span>
                      </td>
                      <td>
                        <span className="fr-cliente">{p.concepto || "-"}</span>
                        <span className="fr-cliente-sub">{p.categoria}</span>
                      </td>
                      <td>{metodoTexto(p.metodo)}</td>
                      <td><span className={`fin-estado fin-estado-${p.estado}`}>{estadoTexto(p.estado)}</span></td>
                      <td className={`fin-num${al.includes("simbolico") ? " fp-dato-alerta" : ""}`}><strong>{M(p.monto)}</strong></td>
                      <td className="fp-observacion">
                        {variosMeses.has(p.id) && (
                          <span className="fp-badge fp-alerta-variosMeses" title="El pago cubre más de un mes según la observación.">
                            <CalendarClock size={11} /> Varios meses · {variosMeses.get(p.id).texto}
                          </span>
                        )}
                        {p.observacion
                          ? <span className="fp-observacion-texto" title={p.observacion}>{p.observacion}</span>
                          : !variosMeses.has(p.id) && <span className="fp-sin-dato">—</span>}
                      </td>
                      <td>
                        <span className="fp-badges">
                          {al.map((a) => (
                            <span key={a} className={`fp-badge fp-alerta-${a}`} title={ALERTAS_PAGO[a].descripcion}>{ALERTAS_PAGO[a].etiqueta}</span>
                          ))}
                        </span>
                      </td>
                    </tr>
                  )
                })}
                {!visibles.length && (
                  <tr><td colSpan={COLUMNAS_PAGOS.length + 1} className="fin-vacio">Ningún pago coincide con la búsqueda o filtros de la tabla.</td></tr>
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6}>Cobrado {hayFiltrosTabla ? `(${filtrados.length} registros filtrados)` : ""}</td>
                  <td className="fin-num">{M(cobradoVista)}</td>
                  <td colSpan={2} />
                </tr>
                <tr>
                  <td colSpan={6}>Pendiente / vencido</td>
                  <td className="fin-num">{M(pendienteVista)}</td>
                  <td colSpan={2} />
                </tr>
                {hayFiltrosTabla && (
                  <tr className="fp-total-general">
                    <td colSpan={6}>Total del periodo sin filtros de tabla · cobrado / pendiente</td>
                    <td className="fin-num">{M(resumen.cobrado)} / {M(resumen.pendiente)}</td>
                    <td colSpan={2} />
                  </tr>
                )}
              </tfoot>
            </table>
          </div>

          <div className="fp-paginacion">
            <span>
              Mostrando {filtrados.length ? (paginaActual - 1) * porPagina + 1 : 0}–{Math.min(paginaActual * porPagina, filtrados.length)} de {filtrados.length}
              {hayFiltrosTabla ? ` (de ${pagos.length} en el periodo)` : ""}
            </span>
            <div>
              <button type="button" className="fin-btn fin-btn-ghost" disabled={paginaActual <= 1} onClick={() => setPagina(paginaActual - 1)}>‹ Anterior</button>
              <span className="fp-pagina">Página {paginaActual} de {paginas}</span>
              <button type="button" className="fin-btn fin-btn-ghost" disabled={paginaActual >= paginas} onClick={() => setPagina(paginaActual + 1)}>Siguiente ›</button>
            </div>
          </div>
        </>
      ) : <p className="fin-vacio">No hay pagos con los filtros aplicados.</p>}
    </Tarjeta>
  )
}

function VistaClientes({ resumen: r, exportarProps, onVerHistorial }) {
  return (
    <Tarjeta
      icon={Users} titulo={`Clientes con movimientos · ${r.porCliente.length}`}
      caption="“Pago del mes” es lo cobrado en el último mes con pago de cada cliente (dentro del periodo filtrado); el total de abajo es todo lo cobrado en el periodo. Pagos, pendiente y “Último pago en el periodo” también dependen de los filtros. “Situación hoy” es el estado de cuenta actual, con la misma regla del bloqueo por pago: vencido desde la fecha de corte (último pago + 1 mes). El bloqueo se aplica desde Historial."
      exportar={<BotonesExportar id="clientes" compacto {...exportarProps} />}
    >
      {r.porCliente.length ? (
        <div className="fin-tabla-wrap">
          <table className="fin-tabla">
            <thead>
              <tr><th>Cliente</th><th>Nivel</th><th>Tipo</th><th className="fin-num">Pagos</th><th className="fin-num">Pago del mes</th><th className="fin-num">Pendiente</th><th>Último pago<br />en el periodo</th><th>Situación hoy</th><th /></tr>
            </thead>
            <tbody>
              {r.porCliente.map((c) => {
                const s = situacionCuenta(c.cuenta)
                return (
                  <tr key={c.cliente_id}>
                    <td>{c.cliente}</td>
                    <td>{nivelTexto(c.nivel)}</td>
                    <td>{tipoTexto(c.tipo_cliente)}</td>
                    <td className="fin-num">{c.pagos}</td>
                    <td className="fin-num">
                      {c.ultimoPagoMensual ? (
                        <>
                          <strong>{M(c.ultimoPagoMensual.monto)}</strong>
                          <span className="fr-cliente-sub" title={`${c.ultimoPagoMensual.pagos} ${c.ultimoPagoMensual.pagos === 1 ? "pago" : "pagos"} en ese mes · cobrado en el periodo ${M(c.cobrado)}`}>
                            {textoMes(c.ultimoPagoMensual.mes)}{c.ultimoPagoMensual.pagos > 1 ? ` · ${c.ultimoPagoMensual.pagos} pagos` : ""}
                          </span>
                        </>
                      ) : <span className="fp-sin-dato">—</span>}
                    </td>
                    <td className="fin-num">{M(c.pendiente)}</td>
                    <td>{fechaCorta(c.ultimo_pago)}</td>
                    <td>
                      <span className={`fin-estado fin-estado-${s.clase}`}>{s.texto}</span>
                      {s.detalle && <span className="fr-cliente-sub">{s.detalle}</span>}
                    </td>
                    <td><button type="button" className="fin-link" onClick={() => onVerHistorial(c.cliente_id, c.cliente)} title="Abre Pagos con todo el historial del cliente (sin filtro de periodo)">Ver historial</button></td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>Total</td>
                <td className="fin-num">{r.numCobrados}</td>
                <td className="fin-num">
                  {M(r.cobrado)}
                  <span className="fr-cliente-sub">cobrado en el periodo</span>
                </td>
                <td className="fin-num">{M(r.pendiente)}</td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : <p className="fin-vacio">No hay clientes con pagos en los filtros aplicados.</p>}
    </Tarjeta>
  )
}

function VistaExportar({ exportarProps, clienteElegido }) {
  return (
    <>
      <p className="fin-exportar-intro">
        Todos los archivos usan los filtros aplicados arriba y sus totales coinciden con los indicadores del resumen.
        El CSV se abre directamente en Excel.
      </p>
      <div className="fin-reportes">
        {REPORTES.map((rep) => {
          const bloqueado = rep.requiereCliente && !clienteElegido
          return (
            <div key={rep.id} className={`fin-reporte${bloqueado ? " fin-reporte-bloqueado" : ""}`}>
              <div className="fin-reporte-texto">
                <h4>{rep.titulo}</h4>
                <p>{rep.descripcion}</p>
                <span className="fin-reporte-csv">CSV: {rep.csvTitulo}</span>
              </div>
              <BotonesExportar id={rep.id} {...exportarProps} deshabilitado={exportarProps.deshabilitado || bloqueado} />
            </div>
          )
        })}
      </div>
    </>
  )
}
