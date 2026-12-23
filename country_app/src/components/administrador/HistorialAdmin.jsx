import { useCallback, useEffect, useRef, useState } from "react"
import { Lock, Search, ChevronLeft, ChevronRight, RefreshCw, FileSpreadsheet, FileText, Download, X, ShieldAlert } from "lucide-react"
import { toast } from "react-toastify"
import "../../CSS/Contabilidad.css"
import "../../CSS/DashboardCaballos.css"
import "../../CSS/Finanzas.css"
import { puedeVerHistorial } from "../../utils/historial"
import { descargarCsv } from "../../utils/csv"
import { generarReportePdf } from "../../utils/reportePdf"

// Historial de cambios (tabla `historial`), revisado por día.
// Solo visible para USUARIOS_HISTORIAL; el backend también lo valida.

const API = "https://elrefugiocountryclub.com/api/api/historial"
const POR_PAGINA = 100
// Rango máximo que se puede descargar de una vez.
const MAX_DIAS_RANGO = 366
// Cada cuánto se vuelve a consultar (para ver los cambios del día al momento).
const REFRESCO_MS = 60 * 1000
const ESTATUS_TEXTO = { activo: "Activo", inactivo: "Inactivo", bloqueado: "Bloqueado" }

/**
 * Convierte el texto de `accion` en datos para mostrarlos por separado.
 * Formatos (separados por " · "):
 *   Cambio de estatus · cliente #ID (Nombre): activo → inactivo · [inactivo por falta de pago (corte F)]
 *     · [pago realizado | pago pendiente | sin pagos registrados] · [último pago F] · [próximo corte F | venció F] · por usuario (rol)
 *   Bloqueo automático por falta de pago · cliente #ID · corte F · Nombre · último pago F · [estatus a → b] · por Sistema
 *   Acceso recuperado por pago registrado · cliente #ID · Nombre · nuevo corte F · último pago F · [estatus …] · por usuario
 */
function interpretar(accion = "") {
  const partes = accion.split(" · ")
  const cabeza = partes[0]
  const d = {
    tipo: "otro", texto: accion, cliente: "", clienteId: "", de: "", a: "", corte: "", nuevoCorte: "", ultimoPago: "",
    notaEstatus: "", sinPagos: false, pago: "", vencio: "", porPago: false, cortePorPago: "",
  }

  if (cabeza === "Cambio de estatus") {
    const m = /^(\w+) #(\d+) \((.*)\): (\S+) → (\S+)$/.exec(partes[1] || "")
    if (!m) return d
    Object.assign(d, { tipo: "estatus", rol: m[1], clienteId: m[2], cliente: m[3], de: m[4], a: m[5] })
    // Situación de pago guardada al momento del cambio (registros nuevos)
    partes.slice(2).forEach((p) => {
      let x
      if ((x = /^inactivo por falta de pago(?: \(corte (.+)\))?$/.exec(p))) { d.porPago = true; d.cortePorPago = x[1] || "" }
      else if (p === "pago realizado") d.pago = "realizado"
      else if (p === "pago pendiente") d.pago = "pendiente"
      else if (p === "sin pagos registrados") d.pago = "sin_pagos"
      else if ((x = /^último pago (.+)$/.exec(p))) d.ultimoPago = x[1]
      else if ((x = /^próximo corte (.+)$/.exec(p))) d.nuevoCorte = x[1]
      else if ((x = /^venció (.+)$/.exec(p))) d.vencio = x[1]
    })
    return d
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
const hoyCancun = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10)
const moverDia = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

// "Ayer, martes 22 de diciembre de 2026"
function tituloDia(iso) {
  const hoy = hoyCancun()
  const [a, m, d] = iso.split("-").map(Number)
  const largo = `${DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]} ${d} de ${MESES[m - 1]} de ${a}`
  if (iso === hoy) return `Hoy, ${largo}`
  if (iso === moverDia(hoy, -1)) return `Ayer, ${largo}`
  return largo.charAt(0).toUpperCase() + largo.slice(1)
}

// "2026-12-01" → "1 de diciembre de 2026"
function diaLargo(iso) {
  const [a, m, d] = iso.split("-").map(Number)
  return `${d} de ${MESES[m - 1]} de ${a}`
}
const diasEntre = (desde, hasta) => Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86400000) + 1
const textoRango = ({ desde, hasta }) => (desde === hasta ? tituloDia(desde) : `${diaLargo(desde)} al ${diaLargo(hasta)}`)
// Atajos de periodo para la descarga.
function atajosRango(dia, hoy) {
  const mes = hoy.slice(0, 8)
  const finMesAnterior = moverDia(`${mes}01`, -1)
  return [
    { id: "dia", texto: "Día seleccionado", desde: dia, hasta: dia },
    { id: "7", texto: "Últimos 7 días", desde: moverDia(hoy, -6), hasta: hoy },
    { id: "mes", texto: "Este mes", desde: `${mes}01`, hasta: hoy },
    { id: "mesAnt", texto: "Mes anterior", desde: `${finMesAnterior.slice(0, 8)}01`, hasta: finMesAnterior },
  ]
}

// "05/11/2026" → "5/noviembre/2026"
function fechaLarga(txt) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(txt || "")
  return m ? `${Number(m[1])}/${MESES[Number(m[2]) - 1]}/${m[3]}` : txt || ""
}

// "ALBERTO MAURER BUDIB" → "Alberto Maurer Budib"
const nombrePropio = (txt = "") =>
  txt.toLocaleLowerCase("es-MX").replace(/(^|[\s-])(\p{L})/gu, (_, sep, letra) => sep + letra.toLocaleUpperCase("es-MX"))

/**
 * Situación de pago de un cambio de estatus: la guardada al momento del cambio,
 * o en registros viejos (sin ese dato) la actual del cliente.
 */
function pagoDeCambio(d, actual) {
  if (d.pago) {
    return { estado: d.pago, ultimoPago: d.ultimoPago, corte: d.pago === "pendiente" ? d.vencio : d.nuevoCorte, guardado: true }
  }
  if (actual) return { estado: actual.estado, ultimoPago: actual.ultimoPago, corte: actual.corte, guardado: false }
  return { estado: "", ultimoPago: d.ultimoPago, corte: "", guardado: false }
}

function Cliente({ d }) {
  return (
    <div className="hx-cliente">
      <strong>{nombrePropio(d.cliente) || "Sin nombre"}</strong>
      {d.clienteId && <small>#{d.clienteId}</small>}
    </div>
  )
}

function Cambio({ de, a }) {
  if (!de || !a) return <span className="hx-vacio">—</span>
  return <span className={`hx-cambio hx-cambio-${a}`}>{ESTATUS_TEXTO[de] || de} → {ESTATUS_TEXTO[a] || a}</span>
}

const quien = (r) => (r.usuario_id ? r.username || `#${r.usuario_id}` : "Sistema")

function FilaEstatus({ r }) {
  const d = interpretar(r.accion)
  const p = pagoDeCambio(d, r.pago_actual)
  const aviso = p.guardado ? "Situación de pago al momento del cambio" : "Situación de pago actual (registro anterior a que se guardara el pago)"
  return (
    <tr>
      <td className="hx-hora" data-label="Hora">{hora(r.fecha)}</td>
      <td data-label="Cliente"><Cliente d={d} /></td>
      <td data-label="Cambio"><Cambio de={d.de} a={d.a} /></td>
      <td className="hx-fecha" data-label="Último pago">{fechaLarga(p.ultimoPago) || <span className="hx-vacio">Sin pagos</span>}</td>
      <td data-label="¿Actualizó pago?" title={aviso}><div className="hx-pago">
        {p.estado === "realizado" && <><span className="hx-si">Sí</span>{p.corte && <small className="hx-sub">Próximo corte {fechaLarga(p.corte)}</small>}</>}
        {p.estado === "pendiente" && <><span className="hx-no">No</span>{p.corte && <small className="hx-sub">Venció {fechaLarga(p.corte)}</small>}</>}
        {p.estado === "sin_pagos" && <span className="hx-sin">Sin pagos</span>}
        {!p.estado && <span className="hx-vacio">—</span>}
      </div></td>
      <td className="hx-quien" data-label="Hecho por">{quien(r)}</td>
    </tr>
  )
}

function FilaBloqueo({ r }) {
  const d = interpretar(r.accion)
  return (
    <tr>
      <td className="hx-hora" data-label="Hora">{hora(r.fecha)}</td>
      <td data-label="Cliente"><Cliente d={d} /></td>
      <td data-label="Cambio"><Cambio de={d.de} a={d.a} /></td>
      <td className="hx-fecha" data-label="Último pago">{fechaLarga(d.ultimoPago) || <span className="hx-vacio">Sin pagos</span>}</td>
      <td className="hx-fecha" data-label="Venció">{fechaLarga(d.corte) || "—"}</td>
    </tr>
  )
}

function FilaRecuperado({ r }) {
  const d = interpretar(r.accion)
  return (
    <tr>
      <td className="hx-hora" data-label="Hora">{hora(r.fecha)}</td>
      <td data-label="Cliente"><Cliente d={d} /></td>
      <td data-label="Cambio">{d.de ? <Cambio de={d.de} a={d.a} /> : <span className="hx-vacio">{d.notaEstatus || "—"}</span>}</td>
      <td className="hx-fecha" data-label="Último pago">{fechaLarga(d.ultimoPago) || "—"}</td>
      <td className="hx-fecha" data-label="Nuevo corte">{fechaLarga(d.nuevoCorte) || "—"}</td>
      <td className="hx-quien" data-label="Registró el pago">{quien(r)}</td>
    </tr>
  )
}

// ---------- Uso de la plataforma (clientes con pago vencido) ----------
const isoCorto = (iso) => (iso ? fechaLarga(iso.split("-").reverse().join("/")) : "")
function textoUso(uso) {
  if (!uso) return ""
  const partes = []
  if (uso.reservasRecientes) partes.push(`${uso.reservasRecientes} ${uso.reservasRecientes === 1 ? "reserva" : "reservas"} en 30 días`)
  if (uso.proximaClase) partes.push(`próxima clase ${isoCorto(uso.proximaClase)}`)
  if (uso.ultimaReserva) partes.push(`última reserva hecha el ${isoCorto(uso.ultimaReserva)}`)
  else partes.push("nunca ha reservado")
  return partes.join(" · ")
}

// ---------- Exportación (CSV / PDF) del día elegido ----------
// "05/11/2026" → "2026-11-05" (formato que Excel reconoce como fecha)
const fechaIso = (txt) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(txt || "")
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""
}
const TIPO_TEXTO = { estatus: "Cambio de estatus", bloqueo: "Bloqueo por falta de pago", recuperado: "Acceso recuperado por pago", otro: "Otro" }
const PAGO_TEXTO = { realizado: "Sí", pendiente: "No", sin_pagos: "Sin pagos" }

// Un movimiento como datos planos (los mismos que se ven en pantalla).
function filaPlana(r) {
  const d = interpretar(r.accion)
  const p = d.tipo === "estatus" ? pagoDeCambio(d, r.pago_actual) : null
  return {
    fecha: r.fecha.slice(0, 10),
    hora: hora(r.fecha),
    tipo: d.tipo,
    clienteId: d.clienteId ? Number(d.clienteId) : "",
    cliente: nombrePropio(d.cliente),
    de: ESTATUS_TEXTO[d.de] || d.de || "",
    a: ESTATUS_TEXTO[d.a] || d.a || d.notaEstatus || "",
    ultimoPago: p ? p.ultimoPago : d.ultimoPago,
    actualizoPago: p ? PAGO_TEXTO[p.estado] || "" : "",
    vencio: p ? (p.estado === "pendiente" ? p.corte : "") : d.corte,
    proximoCorte: p ? (p.estado === "realizado" ? p.corte : "") : d.nuevoCorte,
    datoPago: p && p.estado ? (p.guardado ? "Al momento del cambio" : "Situación actual") : "",
    quien: quien(r),
    estado: p?.estado || "",
  }
}

// Clientes cuyo último cambio de estatus del día fue reactivarlos sin haber pagado.
function reactivadosSinPago(registrosEstatus) {
  const lista = []
  const vistos = new Set()
  registrosEstatus.forEach((r) => {
    const d = interpretar(r.accion)
    if (!d.clienteId || vistos.has(d.clienteId)) return
    vistos.add(d.clienteId)
    // Solo reactivaciones hechas por el personal (no la reactivación general del Sistema).
    if (!r.usuario_id) return
    const p = pagoDeCambio(d, r.pago_actual)
    if (d.a === "activo" && p.estado === "pendiente") lista.push({ id: r.id, clienteId: d.clienteId, nombre: nombrePropio(d.cliente), vencio: p.corte })
  })
  return lista
}

const SECCIONES = {
  bloqueo: { titulo: "bloqueos por pago", nota: "Agrupados para que no oculten los cambios hechos a mano.", columnas: ["Hora", "Cliente", "Cambio", "Último pago", "Venció"], Fila: FilaBloqueo },
  recuperado: { titulo: "accesos recuperados", nota: "Clientes que volvieron a tener acceso al registrar su pago.", columnas: ["Hora", "Cliente", "Cambio", "Último pago", "Nuevo corte", "Registró el pago"], Fila: FilaRecuperado },
}

export default function HistorialAdmin() {
  const autorizado = puedeVerHistorial()
  // "hoy" sigue al día actual (también al pasar la medianoche); si no, "YYYY-MM-DD".
  const [dia, setDia] = useState("hoy")
  const [busqueda, setBusqueda] = useState("")
  const [q, setQ] = useState("")
  // Por tipo: { registros, total, pagina } ya cargados del día.
  const [listas, setListas] = useState({})
  const [conteos, setConteos] = useState(null)
  const [abiertas, setAbiertas] = useState({ bloqueo: false, recuperado: false })
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState(null)
  const [exportando, setExportando] = useState("")
  // Panel de descarga: rango de fechas a exportar.
  const [panel, setPanel] = useState(false)
  const [rango, setRango] = useState({ desde: "", hasta: "" })
  const panelRef = useRef(null)
  // Clientes activos con el pago vencido (siguen entrando hasta aplicar el bloqueo).
  const [vencidos, setVencidos] = useState(null)
  const [confirmar, setConfirmar] = useState(false)
  const [elegidos, setElegidos] = useState(() => new Set())
  const [bloqueando, setBloqueando] = useState(false)
  const abiertasRef = useRef(abiertas)
  abiertasRef.current = abiertas

  const hoy = hoyCancun()
  const diaReal = dia === "hoy" ? hoy : dia

  // Consulta una página de un tipo de movimiento del día elegido (o de un rango, al descargar).
  const pedir = useCallback(async (tipo, pagina = 1, rango = null) => {
    const fecha = dia === "hoy" ? hoyCancun() : dia
    const desde = rango?.desde || fecha
    const hasta = rango?.hasta || fecha
    const qs = new URLSearchParams({ tipo, desde, hasta, pagina: String(pagina), por_pagina: String(POR_PAGINA) })
    if (q) qs.set("q", q)
    const res = await fetch(`${API}?${qs}`)
    if (res.status === 403) throw new Error("Tu cuenta no tiene permiso para consultar el historial.")
    if (!res.ok) throw new Error(`No se pudo cargar el historial (error ${res.status}).`)
    return res.json()
  }, [dia, q])

  const cargarVencidos = useCallback(async () => {
    try {
      const res = await fetch(`${API}/vencidos`)
      if (res.ok) setVencidos((await res.json()).clientes || [])
    } catch { /* la tarjeta se queda como estaba */ }
  }, [])

  const cargar = useCallback(async ({ silencioso = false } = {}) => {
    if (!silencioso) setCargando(true)
    setError(null)
    cargarVencidos()
    try {
      const tipos = ["estatus", ...Object.keys(SECCIONES).filter((k) => abiertasRef.current[k])]
      const resultados = await Promise.all(tipos.map((t) => pedir(t)))
      setConteos(resultados[0].conteos || {})
      setListas(Object.fromEntries(tipos.map((t, i) => [t, { registros: resultados[i].registros, total: resultados[i].total, pagina: 1 }])))
    } catch (e) {
      if (!silencioso) { setListas({}); setConteos(null) }
      setError(e.message || "No se pudo conectar con el servidor.")
    } finally {
      if (!silencioso) setCargando(false)
    }
  }, [pedir, cargarVencidos])

  useEffect(() => { if (autorizado) cargar() }, [autorizado, cargar])

  // Actualización automática mientras la pestaña está visible.
  useEffect(() => {
    if (!autorizado) return undefined
    const tick = () => { if (document.visibilityState === "visible") cargar({ silencioso: true }) }
    const intervalo = setInterval(tick, REFRESCO_MS)
    document.addEventListener("visibilitychange", tick)
    return () => { clearInterval(intervalo); document.removeEventListener("visibilitychange", tick) }
  }, [autorizado, cargar])

  // Cierra el panel de descarga al hacer clic fuera o con Escape.
  useEffect(() => {
    if (!panel) return undefined
    const fuera = (e) => { if (panelRef.current && !panelRef.current.contains(e.target)) setPanel(false) }
    const escape = (e) => { if (e.key === "Escape") setPanel(false) }
    document.addEventListener("mousedown", fuera)
    document.addEventListener("keydown", escape)
    return () => { document.removeEventListener("mousedown", fuera); document.removeEventListener("keydown", escape) }
  }, [panel])

  if (!autorizado) {
    return (
      <div className="fin-denegado">
        <Lock size={28} />
        <p>El historial de cambios solo está disponible para las cuentas autorizadas.</p>
      </div>
    )
  }

  const elegirDia = (valor) => {
    if (!valor || valor > hoy) return
    setDia(valor === hoy ? "hoy" : valor)
    setAbiertas({ bloqueo: false, recuperado: false })
  }
  const buscar = (e) => { e.preventDefault(); setQ(busqueda.trim()) }

  const alternar = async (tipo) => {
    const abrir = !abiertas[tipo]
    setAbiertas({ ...abiertas, [tipo]: abrir })
    if (!abrir || listas[tipo]) return
    try {
      const r = await pedir(tipo)
      setListas((prev) => ({ ...prev, [tipo]: { registros: r.registros, total: r.total, pagina: 1 } }))
    } catch (e) { setError(e.message) }
  }
  const cargarMas = async (tipo) => {
    const actual = listas[tipo]
    try {
      const r = await pedir(tipo, actual.pagina + 1)
      setListas((prev) => ({ ...prev, [tipo]: { registros: [...actual.registros, ...r.registros], total: r.total, pagina: actual.pagina + 1 } }))
    } catch (e) { setError(e.message) }
  }

  const c = conteos || {}
  const totalDia = (c.estatus || 0) + (c.bloqueo || 0) + (c.recuperado || 0)
  const estatus = listas.estatus?.registros || []

  // Revisar: clientes cuyo último cambio del día fue reactivarlos sin haber pagado.
  const revisar = reactivadosSinPago(estatus)

  // Descarga TODOS los movimientos del día elegido (con la búsqueda aplicada),
  // pidiéndolos al servidor, que valida que la cuenta tenga acceso al historial.
  // ---------- Bloqueo de clientes con pago vencido ----------
  const abrirConfirmar = () => {
    setElegidos(new Set((vencidos || []).map((v) => v.id)))
    setConfirmar(true)
  }
  const alternarElegido = (id) => {
    const nuevo = new Set(elegidos)
    if (nuevo.has(id)) nuevo.delete(id); else nuevo.add(id)
    setElegidos(nuevo)
  }
  const bloquearVencidos = async () => {
    if (!elegidos.size) return
    setBloqueando(true)
    try {
      const res = await fetch(`${API}/bloquear-vencidos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...elegidos] }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 403) throw new Error("Tu cuenta no tiene permiso para aplicar el bloqueo.")
      if (!res.ok) throw new Error(json.error || `No se pudo aplicar el bloqueo (error ${res.status}).`)
      const n = json.bloqueados?.length || 0
      toast.success(`${n} ${n === 1 ? "cliente bloqueado" : "clientes bloqueados"} por falta de pago.`)
      if (json.omitidos) toast.info(`${json.omitidos} no se ${json.omitidos === 1 ? "bloqueó" : "bloquearon"}: ya no estaba${json.omitidos === 1 ? "" : "n"} activo${json.omitidos === 1 ? "" : "s"} o ya pagó.`)
      setConfirmar(false)
      setDia("hoy")
      cargar()
    } catch (e) {
      toast.error(e.message || "No se pudo aplicar el bloqueo.")
    } finally {
      setBloqueando(false)
    }
  }

  const errorRango = !rango.desde || !rango.hasta
    ? "Elige las dos fechas."
    : rango.desde > rango.hasta
      ? "La fecha inicial no puede ser posterior a la final."
      : rango.hasta > hoy
        ? "No se pueden elegir fechas futuras."
        : diasEntre(rango.desde, rango.hasta) > MAX_DIAS_RANGO
          ? `El rango máximo es de ${MAX_DIAS_RANGO} días.`
          : ""
  const abrirPanel = () => {
    if (!panel) setRango({ desde: diaReal, hasta: diaReal })
    setPanel(!panel)
  }

  const exportar = async (formato) => {
    if (errorRango) { toast.error(errorRango); return }
    const r0 = { ...rango }
    const varios = r0.desde !== r0.hasta
    setExportando(formato)
    try {
      const porTipo = {}
      for (const tipo of ["estatus", "bloqueo", "recuperado"]) {
        const lista = []
        for (let pagina = 1; ; pagina++) {
          const r = await pedir(tipo, pagina, r0)
          lista.push(...r.registros)
          if (!r.registros.length || lista.length >= r.total) break
        }
        porTipo[tipo] = lista
      }
      const todos = [...porTipo.estatus, ...porTipo.bloqueo, ...porTipo.recuperado]
      if (!todos.length) { toast.info(`No hay movimientos para descargar ${varios ? "en ese rango" : "en ese día"}.`); return }
      const base = `historial_${r0.desde}${varios ? `_al_${r0.hasta}` : ""}${q ? "_busqueda" : ""}`

      if (formato === "csv") {
        const filas = todos
          .sort((x, y) => (x.fecha < y.fecha ? 1 : x.fecha > y.fecha ? -1 : y.id - x.id))
          .map(filaPlana)
          .map((f) => [f.fecha, f.hora, TIPO_TEXTO[f.tipo], f.clienteId, f.cliente, f.de, f.a, f.actualizoPago,
            fechaIso(f.ultimoPago), fechaIso(f.vencio), fechaIso(f.proximoCorte), f.datoPago, f.quien])
        descargarCsv(base, ["Fecha", "Hora", "Tipo de movimiento", "ID cliente", "Cliente", "Estatus anterior", "Estatus nuevo",
          "¿Actualizó pago?", "Último pago", "Venció", "Próximo corte", "Dato de pago", "Hecho por"], filas)
      } else {
        const plano = (lista) => lista.map(filaPlana)
        const est = plano(porTipo.estatus)
        const blo = plano(porTipo.bloqueo)
        const rec = plano(porTipo.recuperado)
        const sinPago = reactivadosSinPago(porTipo.estatus)
        // La fuente del PDF (Helvetica) no tiene "→".
        const cambio = (f) => (f.de ? `${f.de} -> ${f.a}` : f.a || "-")
        // En un rango la columna lleva también la fecha.
        const cuando = (f) => (varios ? `${f.fecha.slice(8, 10)}/${f.fecha.slice(5, 7)}/${f.fecha.slice(0, 4)} ${f.hora}` : f.hora)
        const colCuando = varios ? { titulo: "Fecha y hora", ancho: 30 } : { titulo: "Hora", ancho: 16 }
        const pagoTxt = (f) => [f.actualizoPago || "-", f.vencio && `venció ${f.vencio}`, f.proximoCorte && `próximo corte ${f.proximoCorte}`,
          f.datoPago === "Situación actual" && "(situación actual)"].filter(Boolean).join(" · ")
        const secciones = [
          sinPago.length && { titulo: `Revisar: reactivados con pago vencido  ·  ${sinPago.length}`, numerar: false,
            columnas: [{ titulo: "Cliente" }, { titulo: "ID", ancho: 18, align: "center" }, { titulo: "Venció", ancho: 40 }],
            filas: sinPago.map((x) => [x.nombre, `#${x.clienteId}`, x.vencio || "-"]) },
          est.length && { titulo: `Cambios de estatus  ·  ${est.length}`,
            columnas: [colCuando, { titulo: "Cliente" }, { titulo: "Cambio", ancho: 42 }, { titulo: "Último pago", ancho: 26 },
              { titulo: "¿Actualizó pago?", ancho: 62 }, { titulo: "Hecho por", ancho: 34 }],
            filas: est.map((f) => [cuando(f), `${f.cliente} #${f.clienteId}`, cambio(f), f.ultimoPago || "Sin pagos", pagoTxt(f), f.quien]) },
          blo.length && { titulo: `Bloqueos por falta de pago  ·  ${blo.length}`,
            columnas: [colCuando, { titulo: "Cliente" }, { titulo: "Cambio", ancho: 42 }, { titulo: "Último pago", ancho: 30 }, { titulo: "Venció", ancho: 30 }],
            filas: blo.map((f) => [cuando(f), `${f.cliente} #${f.clienteId}`, cambio(f), f.ultimoPago || "Sin pagos", f.vencio || "-"]) },
          rec.length && { titulo: `Accesos recuperados por pago  ·  ${rec.length}`,
            columnas: [colCuando, { titulo: "Cliente" }, { titulo: "Cambio", ancho: 60 }, { titulo: "Último pago", ancho: 28 },
              { titulo: "Nuevo corte", ancho: 28 }, { titulo: "Registró el pago", ancho: 34 }],
            filas: rec.map((f) => [cuando(f), `${f.cliente} #${f.clienteId}`, cambio(f), f.ultimoPago || "-", f.proximoCorte || "-", f.quien]) },
        ].filter(Boolean)
        await generarReportePdf({
          titulo: "Historial de cambios",
          periodo: textoRango(r0),
          filtros: q ? [`Búsqueda: "${q}"`] : [],
          conteo: `${todos.length} ${todos.length === 1 ? "movimiento" : "movimientos"}`,
          indicadores: [
            { etiqueta: "Movimientos", valor: todos.length },
            { etiqueta: "Bloqueos por pago", valor: blo.length },
            { etiqueta: "Cambios de estatus", valor: est.length },
            { etiqueta: "Accesos recuperados", valor: rec.length },
            { etiqueta: "Reactivados con pago vencido", valor: sinPago.length },
          ],
          secciones,
          vacio: "No hay movimientos en este día.",
          archivo: base,
        })
      }
      setPanel(false)
      toast.success(`${formato.toUpperCase()} descargado (${todos.length} ${todos.length === 1 ? "movimiento" : "movimientos"}).`)
    } catch (e) {
      toast.error(e.message || "No se pudo generar el archivo.")
    } finally {
      setExportando("")
    }
  }

  return (
    <div className="fin-wrap hx">
      <div className="hx-header">
        <div>
          <h2 className="fin-title">Historial de cambios</h2>
          <p className="fin-subtitle">{tituloDia(diaReal)}</p>
        </div>
        <div className="hx-dia">
          <button type="button" className="hx-flecha" onClick={() => elegirDia(moverDia(diaReal, -1))} aria-label="Día anterior">
            <ChevronLeft size={18} />
          </button>
          <input type="date" className="hx-fecha-input" max={hoy} value={diaReal} onChange={(e) => elegirDia(e.target.value)} aria-label="Día a revisar" />
          <button type="button" className="hx-flecha" onClick={() => elegirDia(moverDia(diaReal, 1))} disabled={diaReal >= hoy} aria-label="Día siguiente">
            <ChevronRight size={18} />
          </button>
          <div className="hx-descarga" ref={panelRef}>
            <button type="button" className="fin-btn fin-btn-ghost hx-descargar" onClick={abrirPanel} aria-expanded={panel} aria-haspopup="dialog">
              <Download size={15} /> Descargar
            </button>
            {panel && (
              <div className="hx-panel" role="dialog" aria-label="Descargar historial">
                <div className="hx-panel-cabeza">
                  <strong>Descargar historial</strong>
                  <button type="button" className="hx-panel-cerrar" onClick={() => setPanel(false)} aria-label="Cerrar"><X size={16} /></button>
                </div>
                <div className="hx-atajos">
                  {atajosRango(diaReal, hoy).map((x) => (
                    <button key={x.id} type="button"
                      className={`hx-atajo${rango.desde === x.desde && rango.hasta === x.hasta ? " hx-atajo-activo" : ""}`}
                      onClick={() => setRango({ desde: x.desde, hasta: x.hasta })}>
                      {x.texto}
                    </button>
                  ))}
                </div>
                <div className="hx-rango">
                  <label>Desde<input type="date" max={hoy} value={rango.desde} onChange={(e) => setRango({ ...rango, desde: e.target.value })} /></label>
                  <label>Hasta<input type="date" max={hoy} value={rango.hasta} onChange={(e) => setRango({ ...rango, hasta: e.target.value })} /></label>
                </div>
                <p className={`hx-rango-nota${errorRango ? " hx-rango-error" : ""}`}>
                  {errorRango || `${textoRango(rango)} · ${diasEntre(rango.desde, rango.hasta)} ${diasEntre(rango.desde, rango.hasta) === 1 ? "día" : "días"}${q ? ` · solo lo que coincide con "${q}"` : ""}`}
                </p>
                <div className="hx-panel-botones">
                  <button type="button" className="fin-btn fin-btn-csv" onClick={() => exportar("csv")} disabled={Boolean(exportando) || Boolean(errorRango)}>
                    <FileSpreadsheet size={15} /> {exportando === "csv" ? "Descargando…" : "CSV"}
                  </button>
                  <button type="button" className="fin-btn fin-btn-pdf" onClick={() => exportar("pdf")} disabled={Boolean(exportando) || Boolean(errorRango)}>
                    <FileText size={15} /> {exportando === "pdf" ? "Generando…" : "PDF"}
                  </button>
                </div>
              </div>
            )}
          </div>
          <button type="button" className="fin-btn fin-btn-primary hx-actualizar" onClick={() => cargar()} disabled={cargando}>
            {cargando && <RefreshCw size={15} className="fin-spin" />} Actualizar
          </button>
        </div>
      </div>

      {/* Resumen del día */}
      <div className="hx-card hx-resumen">
        <div className="hx-cifras">
          <span className="hx-cifra hx-cifra-total"><b>{totalDia}</b> movimientos</span>
          <span className="hx-cifra hx-c-bloqueo"><b>{c.bloqueo || 0}</b> bloqueos por pago</span>
          <span className="hx-cifra hx-c-estatus"><b>{c.estatus || 0}</b> cambios de estatus</span>
          <span className="hx-cifra hx-c-recuperado"><b>{c.recuperado || 0}</b> accesos recuperados</span>
        </div>
        {totalDia > 0 && (
          <div className="hx-barra" role="img" aria-label={`${c.bloqueo || 0} bloqueos, ${c.estatus || 0} cambios de estatus, ${c.recuperado || 0} accesos recuperados`}>
            {["bloqueo", "estatus", "recuperado"].map((k) => c[k] > 0 && (
              <span key={k} className={`hx-barra-${k}`} style={{ flexGrow: c[k] }} title={`${c[k]} ${k === "bloqueo" ? "bloqueos por pago" : k === "estatus" ? "cambios de estatus" : "accesos recuperados"}`} />
            ))}
          </div>
        )}
      </div>

      {error && <p className="hx-error">{error}</p>}

      <div className="hx-cuerpo">
        <div className="hx-principal">
          <form className="hx-buscar" onSubmit={buscar}>
            <Search size={16} />
            <input type="search" placeholder="Buscar cliente, #id o usuario…" value={busqueda}
              onChange={(e) => { setBusqueda(e.target.value); if (!e.target.value) setQ("") }} />
          </form>

          {/* Cambios de estatus hechos por el personal */}
          <section className="hx-card hx-tabla-card">
            <h3 className="hx-titulo hx-c-estatus">Cambios de estatus ({c.estatus || 0})</h3>
            {!conteos ? (
              <p className="hx-nada">{cargando ? "Cargando…" : "Sin datos."}</p>
            ) : !estatus.length ? (
              <p className="hx-nada">{q ? "Ningún cambio de estatus coincide con la búsqueda." : `Sin cambios de estatus ${diaReal === hoy ? "hoy por ahora" : "este día"}.`}</p>
            ) : (
              <table className="hx-tabla">
                <thead><tr><th>Hora</th><th>Cliente</th><th>Cambio</th><th>Último pago</th><th>¿Actualizó pago?</th><th>Hecho por</th></tr></thead>
                <tbody>{estatus.map((r) => <FilaEstatus key={r.id} r={r} />)}</tbody>
              </table>
            )}
            {listas.estatus && listas.estatus.registros.length < listas.estatus.total && (
              <button type="button" className="hx-mas" onClick={() => cargarMas("estatus")}>Ver más</button>
            )}
          </section>

          {/* Movimientos automáticos, agrupados */}
          {Object.entries(SECCIONES).map(([k, s]) => (c[k] || 0) > 0 && (
            <section key={k} className={`hx-card hx-grupo hx-grupo-${k}`}>
              <div className="hx-grupo-cabeza">
                <div>
                  <h3 className="hx-titulo">{c[k]} {s.titulo}</h3>
                  <p>{s.nota}</p>
                </div>
                <button type="button" className="hx-ver" onClick={() => alternar(k)} aria-expanded={abiertas[k]}>
                  {abiertas[k] ? "Ocultar" : `Ver los ${c[k]}`}
                </button>
              </div>
              {abiertas[k] && (
                !listas[k] ? <p className="hx-nada">Cargando…</p> : (
                  <>
                    <table className="hx-tabla">
                      <thead><tr>{s.columnas.map((col) => <th key={col}>{col}</th>)}</tr></thead>
                      <tbody>{listas[k].registros.map((r) => <s.Fila key={r.id} r={r} />)}</tbody>
                    </table>
                    {listas[k].registros.length < listas[k].total && (
                      <button type="button" className="hx-mas" onClick={() => cargarMas(k)}>Ver más</button>
                    )}
                  </>
                )
              )}
            </section>
          ))}
        </div>

        <div className="hx-lateral">
        {/* Clientes con pago vencido que siguen entrando */}
        <aside className="hx-card hx-vencidos">
          <h3><ShieldAlert size={18} /> Pagos vencidos</h3>
          {vencidos === null ? (
            <p>Consultando…</p>
          ) : vencidos.length ? (
            <>
              <p>
                <b>{vencidos.length}</b> {vencidos.length === 1 ? "cliente activo tiene" : "clientes activos tienen"} el pago vencido
                y {vencidos.length === 1 ? "puede" : "pueden"} seguir entrando.
              </p>
              <div className="hx-uso-resumen">
                <span className="hx-uso hx-uso-si"><b>{vencidos.filter((v) => v.uso?.activo).length}</b> usan la plataforma</span>
                <span className="hx-uso hx-uso-no"><b>{vencidos.filter((v) => !v.uso?.activo).length}</b> sin uso reciente</span>
              </div>
              <button type="button" className="hx-bloquear" onClick={abrirConfirmar}>
                <Lock size={16} /> Ver y bloquear clientes con pago vencido
              </button>
            </>
          ) : (
            <p className="hx-vencidos-ok">Ningún cliente activo tiene el pago vencido.</p>
          )}
          <small>El bloqueo no es automático: solo se aplica al presionar este botón. “Usa la plataforma” = reservó en los últimos 30 días o tiene una clase próxima.</small>
        </aside>

        {/* Para revisar */}
        <aside className="hx-card hx-revisar">
          <h3>Revisar</h3>
          <p>Reactivados con pago vencido</p>
          {revisar.length ? revisar.map((x) => (
            <div key={x.id} className="hx-revisar-item">
              <strong>{x.nombre}</strong>
              {x.vencio && <span>Venció {fechaLarga(x.vencio)}</span>}
            </div>
          )) : <div className="hx-revisar-item hx-revisar-ok">Nadie por revisar este día.</div>}
        </aside>
        </div>
      </div>

      {confirmar && vencidos && (
        <div className="hx-modal-fondo" onMouseDown={(e) => { if (e.target === e.currentTarget && !bloqueando) setConfirmar(false) }}>
          <div className="hx-modal" role="dialog" aria-modal="true" aria-labelledby="hx-modal-titulo">
            <div className="hx-panel-cabeza">
              <strong id="hx-modal-titulo">Bloquear clientes con pago vencido</strong>
              <button type="button" className="hx-panel-cerrar" onClick={() => setConfirmar(false)} disabled={bloqueando} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <p className="hx-modal-texto">
              Los clientes marcados pasarán a <b>Inactivo</b> y ya no podrán iniciar sesión ni reservar.
              En cuanto se registre su pago se reactivan solos. Desmarca a quien no quieras bloquear.
            </p>
            <div className="hx-modal-lista">
              {[
                { clave: "si", titulo: "Usan la plataforma", lista: vencidos.filter((v) => v.uso?.activo) },
                { clave: "no", titulo: "Sin uso reciente", lista: vencidos.filter((v) => !v.uso?.activo) },
              ].filter((g) => g.lista.length).map((g) => {
                const todosGrupo = g.lista.every((v) => elegidos.has(v.id))
                return (
                  <section key={g.clave} className={`hx-modal-grupo hx-modal-grupo-${g.clave}`}>
                    <label className="hx-modal-todos">
                      <input type="checkbox" checked={todosGrupo}
                        onChange={() => {
                          const nuevo = new Set(elegidos)
                          g.lista.forEach((v) => (todosGrupo ? nuevo.delete(v.id) : nuevo.add(v.id)))
                          setElegidos(nuevo)
                        }} />
                      {g.titulo} ({g.lista.length})
                    </label>
                    <ul>
                      {g.lista.map((v) => (
                        <li key={v.id}>
                          <label>
                            <input type="checkbox" checked={elegidos.has(v.id)} onChange={() => alternarElegido(v.id)} />
                            <span className="hx-modal-cliente">
                              <strong>
                                {nombrePropio(v.nombre) || "Sin nombre"} <small>#{v.id}</small>
                                <span className={`hx-uso ${v.uso?.activo ? "hx-uso-si" : "hx-uso-no"}`}>{v.uso?.activo ? "Usa la plataforma" : "Sin uso reciente"}</span>
                              </strong>
                              <small>
                                Venció {isoCorto(v.corte)}
                                {" · "}{v.diasVencido === 0 ? "hoy" : `hace ${v.diasVencido} ${v.diasVencido === 1 ? "día" : "días"}`}
                                {v.reactivadoAMano && <em> · ya lo habían reactivado</em>}
                              </small>
                              <small className="hx-modal-uso">{textoUso(v.uso)}</small>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </section>
                )
              })}
            </div>
            <div className="hx-modal-botones">
              <button type="button" className="fin-btn fin-btn-ghost" onClick={() => setConfirmar(false)} disabled={bloqueando}>Cancelar</button>
              <button type="button" className="hx-bloquear" onClick={bloquearVencidos} disabled={bloqueando || !elegidos.size}>
                <Lock size={16} /> {bloqueando ? "Bloqueando…" : `Bloquear ${elegidos.size} ${elegidos.size === 1 ? "cliente" : "clientes"}`}
              </button>
            </div>
          </div>
        </div>
      )}

      <p className="home-insight-caption">Horas en hora de Cancún · se actualiza sola cada minuto. Solo la consultan las cuentas autorizadas.</p>
    </div>
  )
}
