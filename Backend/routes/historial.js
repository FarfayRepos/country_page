// Historial de cambios (bitácora de la tabla `historial`).
// Solo las cuentas de USUARIOS_HISTORIAL pueden consultarlo.
import express from 'express';
import db from '../server/db.js';
import { verificarToken, requiereHistorial } from '../server/auth.js';
import { situacionPagoActual, clientesConPagoVencido, bloquearClientesVencidos } from '../server/bloqueoPagos.js';

const router = express.Router();

router.use(verificarToken, requiereHistorial);

const fechaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const POR_PAGINA = [25, 50, 100];
// Tipos de registro (por el inicio del texto de la acción).
const TIPOS = {
  estatus: 'Cambio de estatus',
  bloqueo: 'Bloqueo automático por falta de pago',
  recuperado: 'Acceso recuperado por pago registrado',
};

// GET /api/historial?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&usuario_id=(id|sistema)&tipo=(estatus|bloqueo|recuperado)&q=&pagina=1&por_pagina=50
router.get('/', async (req, res) => {
  const { desde, hasta, usuario_id, tipo, q } = req.query;
  const porPagina = POR_PAGINA.includes(Number(req.query.por_pagina)) ? Number(req.query.por_pagina) : 50;
  const pagina = Math.max(1, parseInt(req.query.pagina, 10) || 1);

  const where = [];
  const params = [];
  if (/^\d+$/.test(usuario_id || '')) { where.push('h.usuario_id = ?'); params.push(Number(usuario_id)); }
  if (usuario_id === 'sistema') where.push('h.usuario_id IS NULL');
  if (q && String(q).trim()) { where.push('h.accion LIKE ?'); params.push(`%${String(q).trim().slice(0, 100)}%`); }
  // Filtros sin fecha (con el tipo): para la lista de días con movimientos.
  const condTipo = TIPOS[tipo] ? ["h.accion LIKE CONCAT(?, '%')"] : [];
  const sinFecha = [...where, ...condTipo];
  const filtroSinFecha = sinFecha.length ? `WHERE ${sinFecha.join(' AND ')}` : '';
  const paramsSinFecha = [...params, ...(TIPOS[tipo] ? [TIPOS[tipo]] : [])];
  // `fecha` se guarda con NOW() de MySQL, que ya está en hora de Cancún (time_zone -05:00).
  if (fechaValida(desde)) { where.push('h.fecha >= ?'); params.push(`${desde} 00:00:00`); }
  if (fechaValida(hasta)) { where.push('h.fecha < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(`${hasta} 00:00:00`); }
  // Filtros sin el tipo: para los contadores por tipo de movimiento.
  const filtroBase = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const paramsBase = [...params];
  if (TIPOS[tipo]) { where.push("h.accion LIKE CONCAT(?, '%')"); params.push(TIPOS[tipo]); }
  const filtro = where.length ? `WHERE ${where.join(' AND ')}` : '';

  try {
    const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM historial h ${filtro}`, params);

    const [registros] = await db.query(
      `SELECT h.id, h.usuario_id, h.accion,
              DATE_FORMAT(h.fecha, '%Y-%m-%d %H:%i:%s') AS fecha,
              u.username, u.nombre, u.apellido, u.rol
       FROM historial h
       LEFT JOIN usuarios u ON u.id = h.usuario_id
       ${filtro}
       ORDER BY h.fecha DESC, h.id DESC
       LIMIT ? OFFSET ?`,
      [...params, porPagina, (pagina - 1) * porPagina]
    );

    // Quiénes aparecen en el historial (para el filtro por usuario).
    const [autores] = await db.query(
      `SELECT DISTINCT h.usuario_id, u.username, u.nombre, u.apellido
       FROM historial h LEFT JOIN usuarios u ON u.id = h.usuario_id
       WHERE h.usuario_id IS NOT NULL
       ORDER BY u.username`
    );

    // Cuántos movimientos hay de cada tipo con los demás filtros aplicados.
    const [porTipo] = await db.query(
      `SELECT ${Object.keys(TIPOS).map((k) => `SUM(h.accion LIKE CONCAT(?, '%')) AS ${k}`).join(', ')}
       FROM historial h ${filtroBase}`,
      [...Object.values(TIPOS), ...paramsBase]
    );
    const conteos = Object.fromEntries(Object.keys(TIPOS).map((k) => [k, Number(porTipo[0]?.[k]) || 0]));

    // Últimos días con movimientos (para elegir rápido qué día revisar).
    const [dias] = await db.query(
      `SELECT DATE_FORMAT(h.fecha, '%Y-%m-%d') AS dia, COUNT(*) AS total
       FROM historial h ${filtroSinFecha}
       GROUP BY dia ORDER BY dia DESC LIMIT 14`,
      paramsSinFecha
    );

    // Cambios de estatus viejos (sin la situación de pago guardada): se agrega la
    // situación de pago ACTUAL del cliente para poder ver si ya pagó.
    const clienteSinPago = (accion = '') => {
      const m = /^Cambio de estatus · cliente #(\d+) \(/.exec(accion);
      return m && !/ · (pago realizado|pago pendiente|sin pagos registrados)( · |$)/.test(accion) ? Number(m[1]) : null;
    };
    const sinPago = new Set(registros.map((r) => clienteSinPago(r.accion)).filter(Boolean));
    const pagoActual = {};
    for (const clienteId of sinPago) pagoActual[clienteId] = await situacionPagoActual(clienteId);

    res.json({
      total: Number(total),
      conteos,
      dias: dias.map((d) => ({ dia: d.dia, total: Number(d.total) || 0 })),
      pagina,
      porPagina,
      registros: registros.map((r) => ({
        id: r.id,
        fecha: r.fecha,
        usuario_id: r.usuario_id,
        username: r.username || '',
        nombre: `${r.nombre || ''} ${r.apellido || ''}`.trim(),
        rol: r.rol || '',
        accion: r.accion || '',
        pago_actual: pagoActual[clienteSinPago(r.accion)] || null,
      })),
      autores: autores.map((a) => ({
        usuario_id: a.usuario_id,
        username: a.username || `#${a.usuario_id}`,
        nombre: `${a.nombre || ''} ${a.apellido || ''}`.trim(),
      })),
    });
  } catch (err) {
    console.error('❌ Error al consultar historial:', err);
    res.status(500).json({ error: 'No se pudo consultar el historial' });
  }
});

// GET /api/historial/vencidos — clientes ACTIVOS con el pago vencido hoy
// (siguen entrando porque el bloqueo no se ha aplicado).
router.get('/vencidos', async (req, res) => {
  try {
    res.json({ clientes: await clientesConPagoVencido() });
  } catch (err) {
    console.error('❌ Error al consultar clientes con pago vencido:', err);
    res.status(500).json({ error: 'No se pudo consultar los clientes con pago vencido' });
  }
});

// POST /api/historial/bloquear-vencidos  { ids: [..] }
// Bloquea (activo → inactivo) a los clientes elegidos que sigan activos y con el
// pago vencido; cada bloqueo queda en el historial a nombre de quien lo aplicó.
router.post('/bloquear-vencidos', async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  if (!ids || !ids.length || ids.length > 2000 || !ids.every((id) => Number.isInteger(Number(id)) && Number(id) > 0)) {
    return res.status(400).json({ error: 'Elige al menos un cliente para bloquear.' });
  }
  try {
    const r = await bloquearClientesVencidos({ ids, actor: req.usuario });
    res.json(r);
  } catch (err) {
    console.error('❌ Error al bloquear clientes con pago vencido:', err);
    res.status(500).json({ error: 'No se pudo aplicar el bloqueo' });
  }
});

export default router;
