import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "react-toastify"
import {
  BarChart3, CalendarClock, CheckCircle, CreditCard, Download, FileSpreadsheet, FileText,
  Filter, Lock, PieChart, Receipt, RefreshCw, Users, Wallet, X, AlertTriangle, TrendingUp,
} from "lucide-react"
import "../../CSS/Contabilidad.css"
import "../../CSS/DashboardCaballos.css"
import "../../CSS/Finanzas.css"
import { MiniBars, MiniDonut, MiniHBars, ChartEmpty } from "./MiniCharts"
import { formatearMoneda } from "../../utils/moneda"
import { descargarCsv } from "../../utils/csv"
import { generarReportePdf, fechaCorta } from "../../utils/reportePdf"
import { obtenerUsernameToken } from "../../utils/sesion"
import {
  USUARIOS_REPORTES_FINANCIEROS, NIVELES, TIPOS_CLIENTE, METODOS, ESTADOS_PAGO, ESTATUS_CLIENTE,
  PERIODOS, FILTROS_VACIOS, aQuery, textoPeriodo, filtrosActivos, calcularResumen, indicadores,
  REPORTES, reporte, nivelTexto, tipoTexto, metodoTexto, estadoTexto, pct,
} from "../../utils/finanzas"

// Módulo de Finanzas (sección 12): filtros avanzados, indicadores y
// exportación CSV/PDF. Solo para las cuentas de USUARIOS_REPORTES_FINANCIEROS;
// el backend (/api/finanzas) valida el permiso de nuevo en cada petición.
const API = "https://elrefugiocountryclub.com/api/api/finanzas"
const CLAVE_FILTROS = "finanzas_filtros"
const CLAVE_VISTA = "finanzas_vista"
const PALETTE = ["#6b4423", "#9caf88", "#e0a458", "#3b7a9c", "#c17b4a", "#7d5ba6", "#5a9b8e"]
const FILAS_POR_PAGINA = 50

const VISTAS = [
  { key: "resumen", label: "Resumen", icon: BarChart3 },
  { key: "pagos", label: "Pagos", icon: Receipt },
  { key: "clientes", label: "Clientes", icon: Users },
  { key: "exportar", label: "Exportar reportes", icon: Download },
]

const KPI_ESTILO = {
  cobrado: { icon: Wallet, accent: "horses" },
  pagos: { icon: CheckCircle, accent: "total" },
  ticket: { icon: TrendingUp, accent: "total" },
  pendiente: { icon: CalendarClock, accent: "soon" },
  clientes: { icon: Users, accent: "horses" },
  vencidos: { icon: AlertTriangle, accent: "overdue" },
}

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
  const [paginaPagos, setPaginaPagos] = useState(1)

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
      setPaginaPagos(1)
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
    () => (datos ? calcularResumen(datos.pagos, datos.cuentas) : null),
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
  } : null), [datos, resumen])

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
  const verHistorial = (clienteId) => {
    const nuevo = { ...aplicados, cliente_id: String(clienteId) }
    setAplicados(nuevo)
    setBorrador(nuevo)
    setVista("pagos")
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
        <VistaResumen resumen={resumen} exportarProps={exportarProps} />
      )}
      {resumen && vista === "pagos" && (
        <VistaPagos
          pagos={datos.pagos} resumen={resumen} exportarProps={exportarProps}
          pagina={paginaPagos} setPagina={setPaginaPagos}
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

function VistaResumen({ resumen: r, exportarProps }) {
  const meses = r.porMes.slice(-12).map((m) => ({ label: m.etiqueta.split(" ")[0], tipLabel: m.etiqueta, value: m.cobrado }))
  const conceptos = r.porConcepto.map((c, i) => ({ label: c.concepto, value: c.cobrado, color: PALETTE[i % PALETTE.length] }))
  const metodos = r.porMetodo.map((m, i) => ({ label: metodoTexto(m.metodo), value: m.cobrado, color: PALETTE[(i + 1) % PALETTE.length] }))
  const top = r.porCliente.filter((c) => c.cobrado > 0).slice(0, 8).map((c) => ({ label: c.cliente, value: c.cobrado }))

  return (
    <>
      <div className="fin-kpis">
        {indicadores(r).map((k) => {
          const { icon: Icono, accent } = KPI_ESTILO[k.clave]
          return (
            <div key={k.clave} className={`kpi-card kpi-card-${accent} fin-kpi`}>
              <div className="kpi-icon"><Icono size={22} /></div>
              <div className="kpi-body">
                <span className="kpi-number">{k.valor}</span>
                <span className="kpi-label">{k.etiqueta}</span>
              </div>
            </div>
          )
        })}
      </div>

      <div className="dc-grid-2">
        <Tarjeta
          icon={BarChart3} titulo="Ingresos cobrados por mes"
          caption={r.porMes.length > 12 ? "Últimos 12 meses del periodo (el reporte incluye todos)" : "Monto cobrado en cada mes"}
          exportar={<BotonesExportar id="mensual" compacto {...exportarProps} />}
        >
          <div className="home-insight-chart">
            {meses.length ? <MiniBars data={meses} color="#6b4423" formato={M} /> : <ChartEmpty loading={false} />}
          </div>
        </Tarjeta>
        <Tarjeta
          icon={PieChart} titulo="Ingresos por concepto" caption="Concepto agrupado a partir del texto capturado"
          exportar={<BotonesExportar id="conceptos" compacto {...exportarProps} />}
        >
          <div className="home-insight-chart">
            {conceptos.length ? <MiniHBars data={conceptos} formato={M} /> : <ChartEmpty loading={false} />}
          </div>
        </Tarjeta>
      </div>

      <div className="dc-grid-2">
        <Tarjeta
          icon={CreditCard} titulo="Ingresos por método de pago"
          exportar={<BotonesExportar id="metodos" compacto {...exportarProps} />}
        >
          <div className="home-insight-chart">
            {metodos.length ? (
              <div className="mini-chart-with-legend">
                <MiniDonut segments={metodos} centerValue={r.numCobrados} centerLabel="pagos" formato={M} />
                <ul className="mini-legend">
                  {metodos.map((s) => (
                    <li key={s.label}><span className="mini-dot" style={{ background: s.color }} />{s.label}: {M(s.value)} ({pct(s.value, r.cobrado)})</li>
                  ))}
                </ul>
              </div>
            ) : <ChartEmpty loading={false} />}
          </div>
        </Tarjeta>
        <Tarjeta
          icon={Users} titulo="Clientes con más pagos" caption="Top 8 en pantalla · el reporte incluye los 20 primeros"
          exportar={<BotonesExportar id="top" compacto {...exportarProps} />}
        >
          <div className="home-insight-chart">
            {top.length ? <MiniHBars data={top} color="#9caf88" formato={M} /> : <ChartEmpty loading={false} />}
          </div>
        </Tarjeta>
      </div>

      <Tarjeta
        icon={AlertTriangle} titulo={`Mensualidades vencidas hoy · ${r.vencidos.length}`}
        caption="Clientes activos cuyo último pago registrado tiene más de un mes. No depende del periodo elegido."
        exportar={<BotonesExportar id="pendientes" compacto {...exportarProps} />}
      >
        {r.vencidos.length ? (
          <div className="fin-tabla-wrap fin-tabla-corta">
            <table className="fin-tabla">
              <thead><tr><th>Cliente</th><th>Nivel</th><th>Último pago</th><th>Venció</th><th className="fin-num">Días de atraso</th></tr></thead>
              <tbody>
                {r.vencidos.map((c) => (
                  <tr key={c.cliente_id}>
                    <td>{c.cliente}</td><td>{nivelTexto(c.nivel)}</td>
                    <td>{fechaCorta(c.ultimo_pago)}</td><td>{fechaCorta(c.proximo_pago)}</td>
                    <td className="fin-num">{c.dias_vencido}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="fin-vacio">Ningún cliente activo con la mensualidad vencida.</p>}
      </Tarjeta>
    </>
  )
}

function VistaPagos({ pagos, resumen, exportarProps, pagina, setPagina, clienteFiltrado }) {
  const visibles = pagos.slice(0, pagina * FILAS_POR_PAGINA)
  return (
    <Tarjeta
      icon={Receipt} titulo={`Pagos · ${pagos.length} ${pagos.length === 1 ? "registro" : "registros"}`}
      exportar={<BotonesExportar id={clienteFiltrado ? "historial" : "general"} compacto {...exportarProps} />}
      caption={clienteFiltrado ? "Descarga el historial individual del cliente filtrado." : "Descarga el reporte general con el detalle de estos pagos."}
    >
      {pagos.length ? (
        <>
          <div className="fin-tabla-wrap">
            <table className="fin-tabla">
              <thead>
                <tr><th>Fecha</th><th>Cliente</th><th>Concepto</th><th>Categoría</th><th>Método</th><th>Estado</th><th className="fin-num">Monto</th></tr>
              </thead>
              <tbody>
                {visibles.map((p) => (
                  <tr key={p.id}>
                    <td>{fechaCorta(p.fecha)}</td>
                    <td>{p.cliente}</td>
                    <td>{p.concepto || "-"}</td>
                    <td>{p.categoria}</td>
                    <td>{metodoTexto(p.metodo)}</td>
                    <td><span className={`fin-estado fin-estado-${p.estado}`}>{estadoTexto(p.estado)}</span></td>
                    <td className="fin-num">{M(p.monto)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6}>Cobrado · Pendiente</td>
                  <td className="fin-num">{M(resumen.cobrado)} · {M(resumen.pendiente)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {visibles.length < pagos.length && (
            <button type="button" className="fin-btn fin-btn-ghost fin-mas" onClick={() => setPagina(pagina + 1)}>
              Mostrar más ({pagos.length - visibles.length} restantes)
            </button>
          )}
        </>
      ) : <p className="fin-vacio">No hay pagos con los filtros aplicados.</p>}
    </Tarjeta>
  )
}

function VistaClientes({ resumen: r, exportarProps, onVerHistorial }) {
  const situacion = (cuenta) => {
    if (!cuenta?.ultimo_pago) return { texto: "Sin pagos", clase: "pendiente" }
    if (cuenta.dias_vencido > 0) return { texto: `Vencido ${cuenta.dias_vencido} d`, clase: "vencido" }
    return { texto: "Al corriente", clase: "pagado" }
  }
  return (
    <Tarjeta
      icon={Users} titulo={`Clientes con movimientos · ${r.porCliente.length}`}
      caption="Cobrado y pendiente dentro del periodo; la situación es el estado de cuenta al día de hoy."
      exportar={<BotonesExportar id="clientes" compacto {...exportarProps} />}
    >
      {r.porCliente.length ? (
        <div className="fin-tabla-wrap">
          <table className="fin-tabla">
            <thead>
              <tr><th>Cliente</th><th>Nivel</th><th>Tipo</th><th className="fin-num">Pagos</th><th className="fin-num">Cobrado</th><th className="fin-num">Pendiente</th><th>Último pago</th><th>Situación</th><th /></tr>
            </thead>
            <tbody>
              {r.porCliente.map((c) => {
                const s = situacion(c.cuenta)
                return (
                  <tr key={c.cliente_id}>
                    <td>{c.cliente}</td>
                    <td>{nivelTexto(c.nivel)}</td>
                    <td>{tipoTexto(c.tipo_cliente)}</td>
                    <td className="fin-num">{c.pagos}</td>
                    <td className="fin-num">{M(c.cobrado)}</td>
                    <td className="fin-num">{M(c.pendiente)}</td>
                    <td>{fechaCorta(c.ultimo_pago)}</td>
                    <td><span className={`fin-estado fin-estado-${s.clase}`}>{s.texto}</span></td>
                    <td><button type="button" className="fin-link" onClick={() => onVerHistorial(c.cliente_id)}>Ver historial</button></td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>Total</td>
                <td className="fin-num">{r.numCobrados}</td>
                <td className="fin-num">{M(r.cobrado)}</td>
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
