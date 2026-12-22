import { useCallback, useEffect, useState } from "react"
import { History, RefreshCw, Search, Lock, LockOpen, UserCog, Bot, ArrowRight, CalendarClock, Receipt } from "lucide-react"
import "../../CSS/Contabilidad.css"
import "../../CSS/DashboardCaballos.css"
import "../../CSS/Finanzas.css"
import { puedeVerHistorial } from "../../utils/historial"

// Historial de cambios (tabla `historial`): quién hizo qué y cuándo.
// Solo visible para USUARIOS_HISTORIAL; el backend también lo valida.

const API = "https://elrefugiocountryclub.com/api/api/historial"
const FILTROS_VACIOS = { desde: "", hasta: "", usuario_id: "", tipo: "", q: "" }

// Tipos de movimiento: etiqueta, ícono y estilo.
const TIPOS = {
  estatus: { titulo: "Cambio de estatus", filtro: "Cambios de estatus", icono: UserCog },
  bloqueo: { titulo: "Bloqueo por falta de pago", filtro: "Bloqueos por pago", icono: Lock },
  recuperado: { titulo: "Acceso recuperado por pago", filtro: "Accesos recuperados", icono: LockOpen },
  otro: { titulo: "Movimiento", filtro: "Otros", icono: History },
}

const ESTATUS_TEXTO = { activo: "Activo", inactivo: "Inactivo", bloqueado: "Bloqueado" }

/**
 * Convierte el texto de `accion` en datos para mostrarlos por separado.
 * Formatos (separados por " · "):
 *   Cambio de estatus · cliente #ID (Nombre): activo → inactivo · por usuario (rol)
 *   Bloqueo automático por falta de pago · cliente #ID · corte F · Nombre · último pago F · [estatus a → b] · por Sistema
 *   Acceso recuperado por pago registrado · cliente #ID · Nombre · nuevo corte F · último pago F · [estatus …] · por usuario
 */
function interpretar(accion = "") {
  const partes = accion.split(" · ")
  const cabeza = partes[0]
  const d = { tipo: "otro", texto: accion, cliente: "", clienteId: "", de: "", a: "", corte: "", nuevoCorte: "", ultimoPago: "", notaEstatus: "", sinPagos: false }

  if (cabeza === "Cambio de estatus") {
    const m = /^(\w+) #(\d+) \((.*)\): (\S+) → (\S+)$/.exec(partes[1] || "")
    if (!m) return d
    return { ...d, tipo: "estatus", rol: m[1], clienteId: m[2], cliente: m[3], de: m[4], a: m[5] }
  }
  if (cabeza.startsWith("Bloqueo automático")) d.tipo = "bloqueo"
  else if (cabeza.startsWith("Acceso recuperado")) d.tipo = "recuperado"
  else return d

  partes.slice(1).forEach((p) => {
    let m
    if ((m = /^cliente #(\d+)$/.exec(p))) d.clienteId = m[1]
    else if ((m = /^nuevo corte (.+)$/.exec(p))) d.nuevoCorte = m[1]
    else if ((m = /^corte (.+)$/.exec(p))) d.corte = m[1]
    else if ((m = /^último pago (.+)$/.exec(p))) d.ultimoPago = m[1]
    else if ((m = /^estatus (\S+) → (\S+)$/.exec(p))) { d.de = m[1]; d.a = m[2] }
    else if (p.startsWith("estatus sin cambios")) d.notaEstatus = p.charAt(0).toUpperCase() + p.slice(1)
    else if (p === "sin pagos registrados") d.sinPagos = true
    else if (p.startsWith("por ")) { /* quién: viene de usuario_id */ }
    else if (!d.cliente) d.cliente = p
  })
  return d
}

// `fecha` viene de NOW() de MySQL, que ya está en hora de Cancún.
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"]
const hora = (txt) => (txt || "").slice(11, 16)
const diaIso = (txt) => (txt || "").slice(0, 10)
const hoyCancun = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10)
function tituloDia(iso) {
  if (!iso) return "Sin fecha"
  const hoy = hoyCancun()
  const ayer = new Date(Date.parse(`${hoy}T12:00:00Z`) - 86400000).toISOString().slice(0, 10)
  const [a, m, d] = iso.split("-").map(Number)
  const fecha = new Date(Date.UTC(a, m - 1, d))
  const largo = `${DIAS[fecha.getUTCDay()]} ${d} de ${MESES[m - 1]} de ${a}`
  if (iso === hoy) return `Hoy · ${largo}`
  if (iso === ayer) return `Ayer · ${largo}`
  return largo.charAt(0).toUpperCase() + largo.slice(1)
}

const iniciales = (texto = "") =>
  texto.replace(/[._-]+/g, " ").trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("") || "?"

function PildoraEstatus({ valor }) {
  if (!valor) return null
  return <span className={`hs-pill hs-pill-${valor}`}>{ESTATUS_TEXTO[valor] || valor}</span>
}

function Movimiento({ r }) {
  const d = interpretar(r.accion)
  const t = TIPOS[d.tipo]
  const Icono = t.icono
  const esSistema = !r.usuario_id

  return (
    <li className={`hs-item hs-${d.tipo}`}>
      <span className="hs-icono" aria-hidden="true"><Icono size={18} /></span>

      <div className="hs-cuerpo">
        <div className="hs-linea1">
          <span className="hs-tipo">{t.titulo}</span>
          {d.cliente ? (
            <span className="hs-cliente">
              {d.cliente}
              {d.clienteId && <span className="hs-id">#{d.clienteId}</span>}
            </span>
          ) : d.tipo === "otro" && <span className="hs-texto">{d.texto}</span>}
        </div>

        {d.tipo !== "otro" && (
          <div className="hs-linea2">
            {d.de && d.a && (
              <span className="hs-cambio" title={`Estatus: ${d.de} → ${d.a}`}>
                <PildoraEstatus valor={d.de} />
                <ArrowRight size={14} className="hs-flecha" />
                <PildoraEstatus valor={d.a} />
              </span>
            )}
            {d.notaEstatus && <span className="hs-dato hs-dato-nota">{d.notaEstatus}</span>}
            {d.corte && <span className="hs-dato"><CalendarClock size={13} /> Corte {d.corte}</span>}
            {d.nuevoCorte && <span className="hs-dato"><CalendarClock size={13} /> Nuevo corte {d.nuevoCorte}</span>}
            {d.ultimoPago && <span className="hs-dato"><Receipt size={13} /> Último pago {d.ultimoPago}</span>}
            {d.sinPagos && <span className="hs-dato">Sin pagos registrados</span>}
          </div>
        )}
      </div>

      <div className="hs-meta">
        <span className={`hs-quien${esSistema ? " hs-quien-sistema" : ""}`} title={esSistema ? "Movimiento automático del sistema" : [r.nombre, r.rol].filter(Boolean).join(" · ")}>
          <span className="hs-avatar">{esSistema ? <Bot size={14} /> : iniciales(r.username || r.nombre)}</span>
          <span className="hs-quien-texto">
            <strong>{esSistema ? "Sistema" : r.username || `#${r.usuario_id}`}</strong>
            <small>{esSistema ? "Automático" : r.rol || ""}</small>
          </span>
        </span>
        <span className="hs-hora">{hora(r.fecha)}</span>
      </div>
    </li>
  )
}

export default function HistorialAdmin() {
  const autorizado = puedeVerHistorial()
  const [borrador, setBorrador] = useState(FILTROS_VACIOS)
  const [filtros, setFiltros] = useState(FILTROS_VACIOS)
  const [pagina, setPagina] = useState(1)
  const [porPagina, setPorPagina] = useState(50)
  const [datos, setDatos] = useState(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState(null)

  const cargar = useCallback(async () => {
    setCargando(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ pagina: String(pagina), por_pagina: String(porPagina) })
      Object.entries(filtros).forEach(([k, v]) => { if (v) qs.set(k, v) })
      const res = await fetch(`${API}?${qs}`)
      if (res.status === 403) throw new Error("Tu cuenta no tiene permiso para consultar el historial.")
      if (!res.ok) throw new Error(`No se pudo cargar el historial (error ${res.status}).`)
      setDatos(await res.json())
    } catch (e) {
      setDatos(null)
      setError(e.message || "No se pudo conectar con el servidor.")
    } finally {
      setCargando(false)
    }
  }, [filtros, pagina, porPagina])

  useEffect(() => { if (autorizado) cargar() }, [autorizado, cargar])

  if (!autorizado) {
    return (
      <div className="fin-denegado">
        <Lock size={28} />
        <p>El historial de cambios solo está disponible para las cuentas autorizadas.</p>
      </div>
    )
  }

  const aplicar = (e) => { e.preventDefault(); setFiltros(borrador); setPagina(1) }
  const limpiar = () => { setBorrador(FILTROS_VACIOS); setFiltros(FILTROS_VACIOS); setPagina(1) }
  // Los contadores filtran al instante por tipo de movimiento.
  const elegirTipo = (tipo) => {
    const nuevo = { ...filtros, tipo: filtros.tipo === tipo ? "" : tipo }
    setFiltros(nuevo)
    setBorrador({ ...borrador, tipo: nuevo.tipo })
    setPagina(1)
  }
  const hayFiltros = Object.values(filtros).some(Boolean)
  const total = datos?.total || 0
  const paginas = Math.max(1, Math.ceil(total / porPagina))
  const campo = (k) => ({ value: borrador[k], onChange: (e) => setBorrador({ ...borrador, [k]: e.target.value }) })
  const conteos = datos?.conteos || {}
  const totalTipos = Object.values(conteos).reduce((s, n) => s + n, 0)

  // Agrupar por día (los registros ya vienen del más reciente al más antiguo).
  const grupos = []
  ;(datos?.registros || []).forEach((r) => {
    const dia = diaIso(r.fecha)
    if (!grupos.length || grupos[grupos.length - 1].dia !== dia) grupos.push({ dia, registros: [] })
    grupos[grupos.length - 1].registros.push(r)
  })

  return (
    <div className="fin-wrap">
      <div className="fin-header">
        <div>
          <h2 className="fin-title">Historial de cambios</h2>
          <p className="fin-subtitle">Quién hizo cada cambio y cuándo · {total} {total === 1 ? "registro" : "registros"}</p>
        </div>
        <button type="button" className="fin-btn fin-btn-ghost" onClick={cargar} disabled={cargando}>
          <RefreshCw size={15} className={cargando ? "fin-spin" : ""} /> Actualizar
        </button>
      </div>

      {/* Contadores por tipo: clic para filtrar */}
      <div className="hs-resumen" role="group" aria-label="Filtrar por tipo de movimiento">
        <button type="button" className={`hs-contador hs-contador-todos${!filtros.tipo ? " hs-contador-activo" : ""}`} onClick={() => elegirTipo("")}>
          <span className="hs-contador-icono"><History size={18} /></span>
          <span><strong>{totalTipos}</strong><small>Todos los movimientos</small></span>
        </button>
        {["estatus", "bloqueo", "recuperado"].map((k) => {
          const Icono = TIPOS[k].icono
          return (
            <button
              key={k} type="button"
              className={`hs-contador hs-contador-${k}${filtros.tipo === k ? " hs-contador-activo" : ""}`}
              onClick={() => elegirTipo(k)}
              aria-pressed={filtros.tipo === k}
            >
              <span className="hs-contador-icono"><Icono size={18} /></span>
              <span><strong>{conteos[k] ?? 0}</strong><small>{TIPOS[k].filtro}</small></span>
            </button>
          )
        })}
      </div>

      <div className="home-insight-card dc-card fin-card">
        <form className="fp-filtros" onSubmit={aplicar}>
          <label className="fp-buscar">
            <Search size={15} />
            <input type="search" placeholder="Buscar cliente, #id o usuario…" {...campo("q")} />
          </label>
          <label>Desde<input type="date" {...campo("desde")} /></label>
          <label>Hasta<input type="date" {...campo("hasta")} /></label>
          <label>Hecho por
            <select {...campo("usuario_id")}>
              <option value="">Todos</option>
              <option value="sistema">Sistema (automático)</option>
              {(datos?.autores || []).map((a) => (
                <option key={a.usuario_id} value={a.usuario_id}>{a.username}{a.nombre ? ` · ${a.nombre}` : ""}</option>
              ))}
            </select>
          </label>
          <label>Filas
            <select value={porPagina} onChange={(e) => { setPorPagina(Number(e.target.value)); setPagina(1) }}>
              {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button type="submit" className="fin-btn fin-btn-primary" disabled={cargando}>Aplicar</button>
          {hayFiltros && <button type="button" className="fin-btn fin-btn-ghost" onClick={limpiar}>Limpiar</button>}
        </form>

        {error ? (
          <p className="fin-vacio">{error}</p>
        ) : !datos ? (
          <p className="fin-vacio">Cargando historial…</p>
        ) : !datos.registros.length ? (
          <p className="fin-vacio">
            {hayFiltros ? "Ningún movimiento coincide con los filtros." : "Todavía no hay registros. Aquí aparecerán los cambios de estatus hechos por el personal, los bloqueos automáticos por falta de pago y los accesos recuperados al registrar el pago."}
          </p>
        ) : (
          <>
            <div className="hs-lista">
              {grupos.map((g) => (
                <section key={g.dia} className="hs-dia">
                  <h4 className="hs-dia-titulo">
                    {tituloDia(g.dia)}
                    <span>{g.registros.length} {g.registros.length === 1 ? "movimiento" : "movimientos"}</span>
                  </h4>
                  <ul>
                    {g.registros.map((r) => <Movimiento key={r.id} r={r} />)}
                  </ul>
                </section>
              ))}
            </div>
            <div className="fp-paginacion">
              <span>Mostrando {(pagina - 1) * porPagina + 1}–{Math.min(pagina * porPagina, total)} de {total}</span>
              <div>
                <button type="button" className="fin-btn fin-btn-ghost" disabled={pagina <= 1 || cargando} onClick={() => setPagina(pagina - 1)}>‹ Anterior</button>
                <span className="fp-pagina">Página {pagina} de {paginas}</span>
                <button type="button" className="fin-btn fin-btn-ghost" disabled={pagina >= paginas || cargando} onClick={() => setPagina(pagina + 1)}>Siguiente ›</button>
              </div>
            </div>
          </>
        )}
        <p className="home-insight-caption">Horas en hora de Cancún. Solo lo consultan las cuentas autorizadas.</p>
      </div>
    </div>
  )
}
