import { useState } from "react";
import { FileDown, Loader } from "lucide-react";
import "../CSS/BotonDescargarPdf.css";

/**
 * Botón "Descargar PDF" de los listados del panel.
 * `onDescargar` genera el archivo (puede ser async); mientras tanto el botón
 * queda deshabilitado. Si falla, se llama a `onError`.
 */
const BotonDescargarPdf = ({ onDescargar, onError, disabled = false }) => {
  const [generando, setGenerando] = useState(false);

  const descargar = async () => {
    setGenerando(true);
    try {
      await onDescargar();
    } catch (error) {
      console.error("Error al generar el PDF:", error);
      onError?.(error);
    } finally {
      setGenerando(false);
    }
  };

  return (
    <button
      type="button"
      className="pdf-descarga-btn"
      onClick={descargar}
      disabled={disabled || generando}
      title="Descargar en PDF la lista con los filtros aplicados"
    >
      {generando ? <Loader size={14} className="spin" /> : <FileDown size={14} />}
      <span>{generando ? "Generando..." : "Descargar PDF"}</span>
    </button>
  );
};

export default BotonDescargarPdf;
