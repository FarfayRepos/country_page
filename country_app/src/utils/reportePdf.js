// src/utils/reportePdf.js
// Base común de los reportes en PDF del panel (clientes, caballos, reservas):
// encabezado con el logo, tablas (simples o agrupadas) y pie de página.
// jsPDF se carga bajo demanda para no sumar su peso al bundle inicial.
import logoUrl from "../img/El_refugio_logo.png";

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

export const moneda = (valor) => {
  const num = parseFloat(valor);
  return isNaN(num) ? "-" : `$${num.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
};

export const plural = (n, singular, pluralTxt = `${singular}s`) => `${n} ${n === 1 ? singular : pluralTxt}`;

/** Fecha local en formato YYYY-MM-DD, para el nombre del archivo. */
const hoyISO = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * Genera y descarga el PDF.
 *
 * @param {Object}   opciones
 * @param {string}   opciones.titulo        Título grande del encabezado
 * @param {string[]} opciones.filtros       Textos de los filtros aplicados
 * @param {string}   opciones.conteo        Ej. "45 clientes"
 * @param {Array}    opciones.columnas      [{ titulo, ancho?, align? }] sin contar la columna "#"
 * @param {Array}    [opciones.filas]       Filas (arrays de texto) para una lista simple
 * @param {Array}    [opciones.grupos]      [{ titulo, filas, pie? }] para una tabla por grupo
 * @param {Object}   [opciones.pie]         Fila final { texto, columna?, valor? }
 * @param {string}   opciones.vacio         Mensaje cuando no hay filas
 * @param {string}   opciones.archivo       Nombre base del archivo (sin fecha ni extensión)
 */
export async function generarReportePdf({ titulo, filtros = [], conteo, columnas, filas, grupos, pie, vacio, archivo }) {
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
  doc.text(`El Refugio Country Club · Generado el ${hoyTexto}`, x, 25);
  const lineaFiltros = doc.splitTextToSize([...filtros, conteo].filter(Boolean).join("  ·  "), ancho - x - margen);
  doc.text(lineaFiltros, x, 30);

  // ---------- Tablas ----------
  const totalColumnas = columnas.length + 1;
  const encabezado = ["#", ...columnas.map((c) => c.titulo)];

  const columnStyles = { 0: { halign: "center", cellWidth: 10 } };
  columnas.forEach((c, i) => {
    columnStyles[i + 1] = { halign: c.align || "left", cellWidth: c.ancho ?? "auto" };
  });

  const filaPie = ({ texto, columna, valor }) => {
    if (columna === undefined) return [{ content: texto, colSpan: totalColumnas, styles: { halign: "right" } }];
    const idx = columna + 1; // por la columna "#"
    const resto = totalColumnas - idx - 1;
    return [
      { content: texto, colSpan: idx, styles: { halign: "right" } },
      { content: valor, styles: { halign: columnas[columna].align || "left" } },
      ...(resto > 0 ? [{ content: "", colSpan: resto }] : []),
    ];
  };

  const numerar = (lista) => lista.map((fila, i) => [i + 1, ...fila]);

  const opcionesBase = {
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
  };

  const hayFilas = grupos ? grupos.some((g) => g.filas.length) : filas?.length;

  if (!hayFilas || !grupos) {
    autoTable(doc, {
      ...opcionesBase,
      startY: 38,
      head: [encabezado],
      body: hayFilas
        ? numerar(filas)
        : [[{ content: vacio, colSpan: totalColumnas, styles: { halign: "center" } }]],
      foot: hayFilas && pie ? [filaPie(pie)] : undefined,
    });
  } else {
    // Una tabla por grupo. El título del grupo va en el encabezado para que
    // se repita si la tabla continúa en otra página.
    let y = 38;
    grupos
      .filter((g) => g.filas.length)
      .forEach((g) => {
        // Evita dejar solo el título de un grupo al pie de la página
        if (y > alto - 50) {
          doc.addPage();
          y = 14;
        }
        autoTable(doc, {
          ...opcionesBase,
          startY: y,
          head: [
            [{
              content: g.titulo,
              colSpan: totalColumnas,
              styles: { fillColor: FONDO_GRUPO, textColor: CAFE, fontSize: 10.5, halign: "left" },
            }],
            encabezado,
          ],
          body: numerar(g.filas),
          foot: g.pie ? [filaPie(g.pie)] : undefined,
        });
        y = doc.lastAutoTable.finalY + 7;
      });

    if (pie) {
      if (y > alto - 30) {
        doc.addPage();
        y = 14;
      }
      autoTable(doc, {
        ...opcionesBase,
        startY: y,
        body: [filaPie(pie)],
        bodyStyles: { fillColor: CAFE, textColor: 255, fontStyle: "bold", fontSize: 9.5 },
        alternateRowStyles: {},
      });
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
