import { useState } from "react"
import { COLOR_COBRADO } from "../../utils/finanzas"

// Gráficas del Resumen de Finanzas. HTML + CSS (estilos en CSS/Finanzas.css).
/**
 * Lista con barras (ranking): nombre, barra, monto y detalle.
 * Una sola serie → un solo color para todas las barras.
 * filas: [{ clave, etiqueta, valor, detalle?, prefijo? }]
 */
export function BarrasRanking({ filas, formato, color = COLOR_COBRADO, total }) {
  const max = Math.max(...filas.map((f) => f.valor), 1)
  return (
    <ol className="fg-ranking">
      {filas.map((f) => (
        <li key={f.clave} className="fg-ranking-fila" title={`${f.etiqueta}: ${formato(f.valor)}`}>
          <div className="fg-ranking-texto">
            {f.prefijo && <span className="fg-ranking-prefijo">{f.prefijo}</span>}
            <span className="fg-ranking-nombre">{f.etiqueta}</span>
            <span className="fg-ranking-valor">{formato(f.valor)}</span>
          </div>
          <div className="fg-ranking-track">
            <div className="fg-ranking-barra" style={{ width: `${Math.max((f.valor / max) * 100, 1.5)}%`, background: f.color || color }} />
          </div>
          <div className="fg-ranking-detalle">
            {total ? `${((f.valor / total) * 100).toFixed(1)}% del total` : ""}
            {total && f.detalle ? " · " : ""}
            {f.detalle}
          </div>
          {f.extra && (
            <div className="fg-ranking-extra">
              {f.extra.map((x) => (
                <span key={x.etiqueta}>
                  {x.etiqueta}: <strong>{x.valor}</strong>{x.nota && <em> ({x.nota})</em>}
                </span>
              ))}
            </div>
          )}
        </li>
      ))}
    </ol>
  )
}

/**
 * Barra segmentada (parte de un todo, ≤ 6 partes) con leyenda que trae
 * nombre, monto y porcentaje de cada parte.
 * partes: [{ clave, etiqueta, valor, color, detalle? }]
 */
export function BarraSegmentada({ partes, formato }) {
  const total = partes.reduce((t, p) => t + p.valor, 0) || 1
  const [activa, setActiva] = useState(null)
  return (
    <div className="fg-segmentada">
      <div className="fg-segmentada-barra" onMouseLeave={() => setActiva(null)}>
        {partes.map((p) => {
          const pct = (p.valor / total) * 100
          return (
            <div
              key={p.clave}
              className={`fg-segmento${activa && activa !== p.clave ? " fg-segmento-tenue" : ""}`}
              style={{ flexGrow: p.valor, background: p.color }}
              onMouseEnter={() => setActiva(p.clave)}
              title={`${p.etiqueta}: ${formato(p.valor)} (${pct.toFixed(1)}%)`}
            >
              {pct >= 12 && <span>{Math.round(pct)}%</span>}
            </div>
          )
        })}
      </div>
      <ul className="fg-segmentada-leyenda">
        {partes.map((p) => (
          <li
            key={p.clave}
            className={activa === p.clave ? "fg-leyenda-activa" : ""}
            onMouseEnter={() => setActiva(p.clave)}
            onMouseLeave={() => setActiva(null)}
          >
            <span className="fg-swatch" style={{ background: p.color }} />
            <span className="fg-seg-nombre">{p.etiqueta}</span>
            <span className="fg-seg-valor">{formato(p.valor)}</span>
            <span className="fg-seg-pct">{((p.valor / total) * 100).toFixed(1)}%</span>
            {p.detalle && <span className="fg-seg-detalle">{p.detalle}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Una barra 100% por fila, dividida en partes (ej. cada tipo de cliente
 * dividido por método de pago). Leyenda única arriba.
 * filas: [{ clave, etiqueta, total, partes: [{ clave, etiqueta, valor, color }] }]
 */
export function BarrasDivididas({ filas, leyenda, formato }) {
  return (
    <div className="fg-divididas">
      <ul className="fg-leyenda">
        {leyenda.map((l) => <li key={l.clave}><span className="fg-swatch" style={{ background: l.color }} />{l.etiqueta}</li>)}
      </ul>
      {filas.map((f) => (
        <div key={f.clave} className="fg-dividida-fila">
          <div className="fg-dividida-texto">
            <span className="fg-ranking-nombre">{f.etiqueta}</span>
            <span className="fg-ranking-valor">{formato(f.total)}</span>
          </div>
          <div className="fg-dividida-barra">
            {f.partes.filter((p) => p.valor > 0).map((p) => {
              const pct = f.total ? (p.valor / f.total) * 100 : 0
              return (
                <div
                  key={p.clave}
                  className="fg-segmento"
                  style={{ flexGrow: p.valor, background: p.color }}
                  title={`${f.etiqueta} · ${p.etiqueta}: ${formato(p.valor)} (${pct.toFixed(1)}%)`}
                >
                  {pct >= 14 && <span>{Math.round(pct)}%</span>}
                </div>
              )
            })}
          </div>
          <div className="fg-ranking-detalle">
            {f.partes.filter((p) => p.valor > 0).map((p) => `${p.etiqueta} ${formato(p.valor)}`).join(" · ")}
          </div>
        </div>
      ))}
    </div>
  )
}
