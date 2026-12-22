// src/utils/reportePdf.js
// Base común de los reportes en PDF del panel (clientes, caballos, reservas,
// finanzas): encabezado con el logo, indicadores, tablas (simples, agrupadas o
// en varias secciones) y pie de página.
// jsPDF se carga bajo demanda para no sumar su peso al bundle inicial.
import logoUrl from "../img/El_refugio_logo.png";
import { formatearMoneda } from "./moneda";

const CAFE = [107, 68, 35];
const CAFE_CLARO = [250, 245, 240];
const FONDO_GRUPO = [240, 230, 220];
const GRIS = [120, 113, 108];

/** Carga el logo como dataURL junto con sus dimensiones originales. */
const cargarLogo = () =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d").drawImage(img, 0, 0);
      resolve({ data: canvas.toDataURL("image/png"), w: img.naturalWidth, h: img.naturalHeight });
    };
    img.onerror = reject;
    img.src = logoUrl;
  });

/** "2026-10-19" (o ISO completo) → "19/10/2026" */
export const fechaCorta = (valor) => {
  if (!valor) return "-";
  const [a, m, d] = String(valor).slice(0, 10).split("-");
  return a && m && d ? `${d}/${m}/${a}` : "-";
};

export const moneda = (valor) => formatearMoneda(valor, "-");

export const plural = (n, singular, pluralTxt = `${singular}s`) => `${n} ${n === 1 ? singular : pluralTxt}`;

/** Fecha local en formato YYYY-MM-DD, para el nombre del archivo. */
const hoyISO = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * Genera y descarga el PDF.
 *
 * @param {Object}   opciones
 * @param {string}   opciones.titulo        Título grande del encabezado
 * @param {string}   [opciones.periodo]     Periodo consultado, ej. "01/11/2026 – 30/11/2026"
 * @param {string[]} opciones.filtros       Textos de los filtros aplicados
 * @param {string}   opciones.conteo        Ej. "45 clientes"
 * @param {Array}    [opciones.indicadores] [{ etiqueta, valor }] recuadros de resumen bajo el encabezado
 * @param {Array}    [opciones.columnas]    [{ titulo, ancho?, align? }] sin contar la columna "#"
 * @param {Array}    [opciones.filas]       Filas (arrays de texto) para una lista simple
 * @param {Array}    [opciones.grupos]      [{ titulo, filas, pie? }] una tabla por grupo, mismas columnas
 * @param {Array}    [opciones.secciones]   [{ titulo, columnas, filas, pie?, numerar? }] tablas con columnas propias
 * @param {Object}   [opciones.pie]         Fila final { texto, columna?, valor? }
 * @param {string}   opciones.vacio         Mensaje cuando no hay filas
 * @param {string}   opciones.archivo       Nombre base del archivo (sin fecha ni extensión)
 */
export async function generarReportePdf({
  titulo, periodo, filtros = [], conteo, indicadores, columnas, filas, grupos, secciones, pie, vacio, archivo,
}) {
  const [{ jsPDF }, { autoTable }, logo] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
    cargarLogo().catch(() => null),
  ]);

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "letter" });
  const ancho = doc.internal.pageSize.getWidth();
  const alto = doc.internal.pageSize.getHeight();
  const margen = 14;
  const hoy = new Date();
  const hoyTexto = hoy.toLocaleDateString("es-MX", { day: "2-digit", month: "2-digit", year: "numeric" });
  const horaTexto = hoy.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });

  // ---------- Encabezado ----------
  let x = margen;
  if (logo) {
    const h = 22;
    const w = (logo.w / logo.h) * h;
    doc.addImage(logo.data, "PNG", margen, 10, w, h);
    x = margen + w + 6;
  }
  doc.setTextColor(...CAFE);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(titulo, x, 19);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...GRIS);
  doc.text(`El Refugio Country Club · Generado el ${hoyTexto} a las ${horaTexto}`, x, 25);
  const lineaFiltros = doc.splitTextToSize(
    [periodo && `Periodo: ${periodo}`, ...filtros, conteo].filter(Boolean).join("  ·  "),
    ancho - x - margen
  );
  doc.text(lineaFiltros, x, 30);
  let y = Math.max(38, 30 + lineaFiltros.length * 4.2 + 4);

  // ---------- Indicadores ----------
  if (indicadores?.length) {
    const gap = 4;
    const caja = (ancho - margen * 2 - gap * (indicadores.length - 1)) / indicadores.length;
    indicadores.forEach((ind, i) => {
      const cx = margen + i * (caja + gap);
      doc.setFillColor(...CAFE_CLARO);
      doc.setDrawColor(230, 222, 214);
      doc.roundedRect(cx, y, caja, 17, 2, 2, "FD");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(...GRIS);
      doc.text(doc.splitTextToSize(ind.etiqueta, caja - 6)[0], cx + 3, y + 5.5);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11.5);
      doc.setTextColor(...CAFE);
      doc.text(doc.splitTextToSize(String(ind.valor), caja - 6)[0], cx + 3, y + 13);
    });
    doc.setFont("helvetica", "normal");
    y += 23;
  }

  // ---------- Tablas ----------
  // Prepara encabezado, estilos y fila de pie para un juego de columnas.
  const prepararColumnas = (cols, numerar = true) => {
    const desfase = numerar ? 1 : 0;
    const totalColumnas = cols.length + desfase;
    const encabezado = [...(numerar ? ["#"] : []), ...cols.map((c) => c.titulo)];
    const columnStyles = numerar ? { 0: { halign: "center", cellWidth: 10 } } : {};
    cols.forEach((c, i) => {
      columnStyles[i + desfase] = { halign: c.align || "left", cellWidth: c.ancho ?? "auto" };
    });

    const filaPie = ({ texto, columna, valor }) => {
      if (columna === undefined) return [{ content: texto, colSpan: totalColumnas, styles: { halign: "right" } }];
      const idx = columna + desfase;
      const resto = totalColumnas - idx - 1;
      return [
        ...(idx > 0 ? [{ content: texto, colSpan: idx, styles: { halign: "right" } }] : []),
        { content: idx > 0 ? valor : `${texto}  ${valor}`, styles: { halign: cols[columna].align || "left" } },
        ...(resto > 0 ? [{ content: "", colSpan: resto }] : []),
      ];
    };

    const preparar = (lista) => (numerar ? lista.map((fila, i) => [i + 1, ...fila]) : lista);

    return { totalColumnas, encabezado, columnStyles, filaPie, preparar };
  };

  const opcionesBase = (columnStyles) => ({
    margin: { left: margen, right: margen, bottom: 16 },
    theme: "grid",
    styles: { fontSize: 8.5, cellPadding: 2.2, lineColor: [230, 222, 214], lineWidth: 0.2, textColor: [55, 48, 43], overflow: "linebreak" },
    headStyles: { fillColor: CAFE, textColor: 255, fontStyle: "bold" },
    footStyles: { fillColor: FONDO_GRUPO, textColor: CAFE, fontStyle: "bold" },
    alternateRowStyles: { fillColor: CAFE_CLARO },
    columnStyles,
    showFoot: "lastPage",
    // Encabezado de columnas alineado igual que su columna
    didParseCell: ({ section, column, cell }) => {
      if (section !== "head" || cell.colSpan > 1) return;
      cell.styles.halign = columnStyles[column.index]?.halign || "left";
    },
  });

  // Tabla con título de grupo en el encabezado (se repite si continúa en otra página).
  const tablaConTitulo = (tituloTabla, prep, filasTabla, pieTabla) => {
    // Evita dejar solo el título de una tabla al pie de la página
    if (y > alto - 50) {
      doc.addPage();
      y = 14;
    }
    autoTable(doc, {
      ...opcionesBase(prep.columnStyles),
      startY: y,
      head: [
        [{
          content: tituloTabla,
          colSpan: prep.totalColumnas,
          styles: { fillColor: FONDO_GRUPO, textColor: CAFE, fontSize: 10.5, halign: "left" },
        }],
        prep.encabezado,
      ],
      body: filasTabla.length
        ? prep.preparar(filasTabla)
        : [[{ content: vacio, colSpan: prep.totalColumnas, styles: { halign: "center" } }]],
      foot: pieTabla && filasTabla.length ? [prep.filaPie(pieTabla)] : undefined,
    });
    y = doc.lastAutoTable.finalY + 7;
  };

  if (secciones) {
    // Varias tablas, cada una con sus columnas
    secciones.forEach((s) => tablaConTitulo(s.titulo, prepararColumnas(s.columnas, s.numerar ?? true), s.filas, s.pie));
  } else {
    const prep = prepararColumnas(columnas);
    const hayFilas = grupos ? grupos.some((g) => g.filas.length) : filas?.length;

    if (!hayFilas || !grupos) {
      autoTable(doc, {
        ...opcionesBase(prep.columnStyles),
        startY: y,
        head: [prep.encabezado],
        body: hayFilas
          ? prep.preparar(filas)
          : [[{ content: vacio, colSpan: prep.totalColumnas, styles: { halign: "center" } }]],
        foot: hayFilas && pie ? [prep.filaPie(pie)] : undefined,
      });
    } else {
      // Una tabla por grupo, todas con las mismas columnas
      grupos.filter((g) => g.filas.length).forEach((g) => tablaConTitulo(g.titulo, prep, g.filas, g.pie));

      if (pie) {
        if (y > alto - 30) {
          doc.addPage();
          y = 14;
        }
        autoTable(doc, {
          ...opcionesBase(prep.columnStyles),
          startY: y,
          body: [prep.filaPie(pie)],
          bodyStyles: { fillColor: CAFE, textColor: 255, fontStyle: "bold", fontSize: 9.5 },
          alternateRowStyles: {},
        });
      }
    }
  }

  // ---------- Pie de página ----------
  const paginas = doc.getNumberOfPages();
  for (let p = 1; p <= paginas; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(...GRIS);
    doc.text("El Refugio Country Club · Documento confidencial", margen, alto - 8);
    doc.text(`Página ${p} de ${paginas}`, ancho - margen, alto - 8, { align: "right" });
  }

  doc.save(`${archivo}_${hoyISO(hoy)}.pdf`);
}
