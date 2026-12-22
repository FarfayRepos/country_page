import { useCallback, useEffect, useState } from "react"
import { History, RefreshCw, Search, Lock } from "lucide-react"
import "../../CSS/Contabilidad.css"
import "../../CSS/DashboardCaballos.css"
import "../../CSS/Finanzas.css"
import { puedeVerHistorial } from "../../utils/historial"

// Historial de cambios (tabla `historial`): quién hizo qué y cuándo.
// Solo visible para USUARIOS_HISTORIAL; el backend también lo valida.

const API = "https://elrefugiocountryclub.com/api/api/historial"
const FILTROS_VACIOS = { desde: "", hasta: "", usuario_id: "", tipo: "", q: "" }

// La base guarda NOW() en UTC; se muestra en hora de Cancún.
const fechaHora = (txt) => {
  if (!txt) return "-"
  const fecha = new Date(`${txt.replace(" ", "T")}Z`)
  if (Number.isNaN(fecha.getTime())) return txt
  return fecha.toLocaleString("es-MX", {
    timeZone: "America/Cancun", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  })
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
  const hayFiltros = Object.values(filtros).some(Boolean)
  const total = datos?.total || 0
  const paginas = Math.max(1, Math.ceil(total / porPagina))
  const campo = (k) => ({ value: borrador[k], onChange: (e) => setBorrador({ ...borrador, [k]: e.target.value }) })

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

      <div className="home-insight-card dc-card fin-card">
        <div className="home-insight-head fin-card-head">
          <span className="home-insight-icon"><History size={18} /></span>
          <span className="home-insight-title">Registros</span>
        </div>

        <form className="fp-filtros" onSubmit={aplicar}>
          <label className="fp-buscar">
            <Search size={15} />
            <input type="search" placeholder="Buscar en la acción (cliente, estatus…)" {...campo("q")} />
          </label>
          <label>Desde<input type="date" {...campo("desde")} /></label>
          <label>Hasta<input type="date" {...campo("hasta")} /></label>
          <label>Tipo
            <select {...campo("tipo")}>
              <option value="">Todos</option>
              <option value="estatus">Cambios de estatus (personal)</option>
              <option value="bloqueo">Bloqueos por falta de pago</option>
              <option value="recuperado">Accesos recuperados por pago</option>
            </select>
          </label>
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
            {hayFiltros ? "Ningún registro coincide con los filtros." : "Todavía no hay registros. Aquí aparecerán los cambios de estatus hechos por el personal, los bloqueos automáticos por falta de pago y los accesos recuperados al registrar el pago."}
          </p>
        ) : (
          <>
            <div className="fin-tabla-wrap">
              <table className="fin-tabla fp-tabla">
                <thead>
                  <tr><th>Fecha</th><th>Hecho por</th><th>Acción</th></tr>
                </thead>
                <tbody>
                  {datos.registros.map((r) => (
                    <tr key={r.id}>
                      <td style={{ whiteSpace: "nowrap" }}>{fechaHora(r.fecha)}</td>
                      <td>
                        <span className="fr-cliente">{r.username || (r.usuario_id ? `#${r.usuario_id}` : "Sistema")}</span>
                        <span className="fr-cliente-sub">{r.usuario_id ? [r.nombre, r.rol].filter(Boolean).join(" · ") : "Automático"}</span>
                      </td>
                      <td>
                        {r.accion.startsWith("Bloqueo automático") && <span className="fp-badge fp-alerta-futura" style={{ marginRight: 6 }}>Bloqueo</span>}
                        {r.accion.startsWith("Acceso recuperado") && <span className="fp-badge fp-alerta-variosMeses" style={{ marginRight: 6 }}>Recuperado</span>}
                        {r.accion.startsWith("Cambio de estatus") && <span className="fp-badge fp-alerta-pendiente" style={{ marginRight: 6 }}>Estatus</span>}
                        {r.accion}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
        <p className="home-insight-caption">Fechas en hora de Cancún. Solo lo consultan las cuentas autorizadas.</p>
      </div>
    </div>
  )
}
