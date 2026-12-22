// Datos financieros para el dashboard de Finanzas y sus exportaciones (CSV/PDF).
// Solo las cuentas de USUARIOS_REPORTES_FINANCIEROS pueden consultarlos.
//
// El backend filtra y devuelve los registros; los totales los calcula el
// frontend con una sola función a partir de estos mismos registros, de modo que
// las tarjetas, las gráficas, los CSV y los PDF siempre coinciden.
import express from 'express';
import db from '../server/db.js';
import { verificarToken, requiereReportesFinancieros } from '../server/auth.js';
import { ultimoPagoSql, HOY_CANCUN_SQL, clientesBloqueadosPorPago } from '../server/bloqueoPagos.js';

const router = express.Router();

router.use(verificarToken, requiereReportesFinancieros);

// "YYYY-MM-DD" y además una fecha que exista (descarta 2026-13-99, 2026-02-30...)
const fechaValida = (valor) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor || '')) return false;
  const [a, m, d] = valor.split('-').map(Number);
  const fecha = new Date(Date.UTC(a, m - 1, d));
  return fecha.getUTCFullYear() === a && fecha.getUTCMonth() === m - 1 && fecha.getUTCDate() === d;
};
const NIVELES = ['iniciacion', 'ponyclub', 'paseo', 'intermedio', 'avanzado'];
const TIPOS_CLIENTE = ['general', 'propietario', 'renta'];
const METODOS = ['efectivo', 'transferencia', 'link_pago'];
const ESTADOS_PAGO = ['pagado', 'pendiente', 'vencido'];
const ESTATUS_CLIENTE = ['activo', 'inactivo'];

// El concepto se captura a mano ("MENSUALIDAD", "MENSUALDIAD", "Mensualidad julio"...).
// Se agrupa en categorías para poder filtrar y sumar por concepto.
export const CATEGORIAS_CONCEPTO = [
  'Mensualidad',
  'Mensualidad e inscripción',
  'Inscripción',
  'Pago histórico migrado',
  'Otro',
];

const categoriaConcepto = (concepto = '') => {
  const t = concepto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  // Cubre "INSCRIPCION" y sus errores de captura (INCRIPCION, INSCRPCION, "EINSCRIPCION")
  const inscripcion = /(\b|E)INS?CR[IP]/.test(t);
  // Cubre "MENSUALIDAD" y sus errores de captura (MENSUALDIAD, MESUALIDAD, MNESUALIDAD...)
  const mensualidad = /\bM[A-Z]{0,2}[NS][A-Z]*[DL][A-Z]*D\b/.test(t) || t.includes('MENSUAL') || /\bMES DE\b/.test(t);
  if (inscripcion && mensualidad) return 'Mensualidad e inscripción';
  if (inscripcion) return 'Inscripción';
  if (t.includes('MIGRAD')) return 'Pago histórico migrado';
  if (mensualidad) return 'Mensualidad';
  return 'Otro';
};

/** Lee y valida los filtros de la query. Ignora los valores no válidos. */
const leerFiltros = (q) => {
  const f = {};
  if (fechaValida(q.desde)) f.desde = q.desde;
  if (fechaValida(q.hasta)) f.hasta = q.hasta;
  if (/^\d+$/.test(q.cliente_id || '')) f.cliente_id = Number(q.cliente_id);
  if (NIVELES.includes(q.nivel)) f.nivel = q.nivel;
  if (TIPOS_CLIENTE.includes(q.tipo_cliente)) f.tipo_cliente = q.tipo_cliente;
  if (CATEGORIAS_CONCEPTO.includes(q.concepto)) f.concepto = q.concepto;
  if (METODOS.includes(q.metodo)) f.metodo = q.metodo;
  if (ESTADOS_PAGO.includes(q.estado)) f.estado = q.estado;
  if (ESTATUS_CLIENTE.includes(q.estatus_cliente)) f.estatus_cliente = q.estatus_cliente;
  return f;
};

/** Condiciones sobre el cliente (usuarios u), comunes a pagos y cuentas. */
const condicionesCliente = (f) => {
  const where = ["u.rol = 'cliente'"];
  const params = [];
  if (f.cliente_id) { where.push('u.id = ?'); params.push(f.cliente_id); }
  if (f.nivel) { where.push('u.tipo_nivel = ?'); params.push(f.nivel); }
  if (f.tipo_cliente) { where.push('u.tipo_cliente = ?'); params.push(f.tipo_cliente); }
  if (f.estatus_cliente === 'activo') where.push("u.estatus = 'activo'");
  if (f.estatus_cliente === 'inactivo') where.push("u.estatus <> 'activo'");
  return { where, params };
};

const nombre = (r) => `${r.nombre || ''} ${r.apellido || ''}`.replace(/\s+/g, ' ').trim() || `Cliente #${r.cliente_id}`;

// GET /api/finanzas?desde&hasta&cliente_id&nivel&tipo_cliente&concepto&metodo&estado&estatus_cliente
router.get('/', async (req, res) => {
  const f = leerFiltros(req.query);

  try {
    // ---------- Pagos ----------
    const pagosCond = condicionesCliente(f);
    if (f.desde) { pagosCond.where.push('c.fecha_pago >= ?'); pagosCond.params.push(f.desde); }
    if (f.hasta) { pagosCond.where.push('c.fecha_pago <= ?'); pagosCond.params.push(f.hasta); }
    if (f.metodo) { pagosCond.where.push('c.metodo_pago = ?'); pagosCond.params.push(f.metodo); }
    if (f.estado) { pagosCond.where.push('c.estatus_pago = ?'); pagosCond.params.push(f.estado); }

    const [filasPagos] = await db.query(
      `SELECT
         c.id,
         c.cliente_id,
         DATE_FORMAT(c.fecha_pago, '%Y-%m-%d') AS fecha,
         c.monto,
         c.concepto,
         c.estatus_pago,
         c.metodo_pago,
         c.observaciones,
         u.nombre,
         u.apellido,
         u.tipo_nivel,
         u.tipo_cliente,
         u.estatus
       FROM contabilidad c
       JOIN usuarios u ON u.id = c.cliente_id
       WHERE ${pagosCond.where.join(' AND ')}
       ORDER BY c.fecha_pago DESC, c.id DESC`,
      pagosCond.params
    );

    const pagos = filasPagos
      .map((r) => ({
        id: r.id,
        cliente_id: r.cliente_id,
        cliente: nombre(r),
        nivel: r.tipo_nivel || '',
        tipo_cliente: r.tipo_cliente || '',
        estatus_cliente: r.estatus || '',
        fecha: r.fecha,
        monto: Number(r.monto) || 0,
        concepto: r.concepto || '',
        categoria: categoriaConcepto(r.concepto || ''),
        metodo: r.metodo_pago || '',
        estado: r.estatus_pago || '',
        observacion: (r.observaciones || '').replace(/\s+/g, ' ').trim(),
      }))
      .filter((p) => !f.concepto || p.categoria === f.concepto);

    // ---------- Estado de cuenta por cliente ----------
    // Estado de cuenta HOY con la misma regla que el bloqueo automático
    // (server/bloqueoPagos.js): último pago "pagado" por fecha (sin fechas absurdas),
    // corte = último pago + 1 mes, vencido DESDE el día de corte, en hora de Cancún.
    const cuentasCond = condicionesCliente(f);
    const [filasCuentas] = await db.query(
      `SELECT
         u.id AS cliente_id,
         u.nombre,
         u.apellido,
         u.tipo_nivel,
         u.tipo_cliente,
         u.estatus,
         DATE_FORMAT(c.fecha_pago, '%Y-%m-%d') AS ultimo_pago,
         DATE_FORMAT(DATE_ADD(c.fecha_pago, INTERVAL 1 MONTH), '%Y-%m-%d') AS proximo_pago,
         DATEDIFF(${HOY_CANCUN_SQL}, DATE_ADD(c.fecha_pago, INTERVAL 1 MONTH)) AS dias_vencido
       FROM usuarios u
       LEFT JOIN contabilidad c ON c.id = ${ultimoPagoSql('u.id')}
       WHERE ${cuentasCond.where.join(' AND ')}
       ORDER BY u.nombre, u.apellido`,
      cuentasCond.params
    );

    // Clientes que están inactivos por el bloqueo automático de pago (no por el personal).
    const bloqueadosPago = await clientesBloqueadosPorPago();

    const cuentas = filasCuentas.map((r) => ({
      cliente_id: r.cliente_id,
      cliente: nombre(r),
      nivel: r.tipo_nivel || '',
      tipo_cliente: r.tipo_cliente || '',
      estatus_cliente: r.estatus || '',
      ultimo_pago: r.ultimo_pago,
      proximo_pago: r.proximo_pago,
      // Días desde la fecha de corte (0 = hoy es el corte). Vencido desde el día de corte.
      dias_vencido: r.dias_vencido === null ? null : Number(r.dias_vencido),
      vencido: r.dias_vencido !== null && Number(r.dias_vencido) >= 0,
      bloqueo_pago: bloqueadosPago.has(r.cliente_id),
    }));

    // ---------- Meses con pago de cada cliente (todo el historial) ----------
    // Para las rachas de "meses seguidos sin fallar". Usa los filtros del
    // cliente pero no el periodo: la racha necesita los meses anteriores.
    // Se excluyen fechas futuras (errores de captura).
    const mesesCond = condicionesCliente(f);
    const [filasMeses] = await db.query(
      `SELECT c.cliente_id, DATE_FORMAT(c.fecha_pago, '%Y-%m') AS mes, SUM(c.monto) AS monto
       FROM contabilidad c
       JOIN usuarios u ON u.id = c.cliente_id
       WHERE ${mesesCond.where.join(' AND ')}
         AND c.estatus_pago = 'pagado'
         AND c.fecha_pago <= ${HOY_CANCUN_SQL}
       GROUP BY c.cliente_id, mes
       ORDER BY c.cliente_id, mes`,
      mesesCond.params
    );
    const mesesPagados = {};
    const montosMes = {}; // { cliente_id: { "2026-01": monto } }
    filasMeses.forEach((r) => {
      (mesesPagados[r.cliente_id] ||= []).push(r.mes);
      (montosMes[r.cliente_id] ||= {})[r.mes] = Math.round((Number(r.monto) || 0) * 100) / 100;
    });

    // ---------- Catálogo de clientes para el selector ----------
    const [filasClientes] = await db.query(
      `SELECT id AS cliente_id, nombre, apellido FROM usuarios WHERE rol = 'cliente' ORDER BY nombre, apellido`
    );

    // "Hoy" en hora de Cancún (CURDATE() del servidor está en UTC).
    const [[{ hoy }]] = await db.query(`SELECT DATE_FORMAT(${HOY_CANCUN_SQL}, '%Y-%m-%d') AS hoy`);

    res.json({
      hoy,
      filtros: f,
      pagos,
      cuentas,
      mesesPagados,
      montosMes,
      catalogos: {
        clientes: filasClientes.map((r) => ({ id: r.cliente_id, nombre: nombre(r) })),
        conceptos: CATEGORIAS_CONCEPTO,
      },
    });
  } catch (err) {
    console.error('Error al obtener datos financieros:', err);
    res.status(500).json({ error: 'Error al obtener los datos financieros' });
  }
});

export default router;
