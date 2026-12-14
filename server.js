// Capa de lógica de negocio (API REST)
const express = require('express'), bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken');
const { q, tx, SERIALIZABLE } = require('./db');
const SECRET = process.env.JWT_SECRET || require('crypto').randomBytes(32).toString('hex');
const app = express();
app.use(express.json());
app.use(express.static(__dirname + '/public'));

const fail = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
const money = v => { const n = Number(v), c = Math.round(n * 100);
  if (!(n > 0 && n < 1e8) || Math.abs(n * 100 - c) > 1e-6) fail('Monto inválido'); return c / 100; };
const date = v => { const d = new Date(v + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(d) || d.toISOString().slice(0, 10) !== v) fail('Fecha inválida'); return v; };
const text = (v, max) => { const s = String(v ?? '').trim(); if (!s || s.length > max) fail('Texto obligatorio o demasiado largo'); return s; };
const sum = (rows, k) => rows.reduce((a, r) => a + Math.round(r[k] * 100), 0) / 100;

app.post('/api/login', async (req, res) => {
  const [u] = await q('SELECT * FROM usuarios WHERE correo=? AND activo=1', [String(req.body?.correo || '')]);
  if (!u || !await bcrypt.compare(String(req.body.password || ''), u.password_hash)) fail('Credenciales incorrectas', 401);
  res.json({ token: jwt.sign({ id: u.id_usuario }, SECRET, { expiresIn: '2h' }), id: u.id_usuario, rol: u.rol, nombre: u.nombre_completo });
});

// Autenticación: el rol se lee de la BD en cada petición
app.use('/api', async (req, res, next) => {
  let id;
  try { id = jwt.verify((req.headers.authorization || '').slice(7), SECRET).id; } catch { fail('Sesión no válida', 401); }
  const [u] = await q('SELECT id_usuario,rol FROM usuarios WHERE id_usuario=? AND activo=1', [id]);
  if (!u) fail('Sesión no válida', 401);
  req.user = u; next();
});

// Estado de cuenta: admin ve todos, el miembro solo el suyo (anti-IDOR)
app.get('/api/miembros/:id/estado-cuenta', async (req, res) => {
  const id = Number(req.params.id);
  if (req.user.rol !== 'ADMIN' && id !== req.user.id_usuario) fail('Acceso denegado', 403);
  const cargos = await q('SELECT * FROM cargos WHERE id_usuario=? ORDER BY fecha_emision,id_cargo', [id]);
  const abonos = await q(`SELECT p.id_pago,p.fecha_pago,c.concepto,d.monto_abonado,p.metodo_pago,p.referencia
    FROM pagos p JOIN detalle_pagos d ON d.id_pago=p.id_pago JOIN cargos c ON c.id_cargo=d.id_cargo WHERE p.id_usuario=? ORDER BY p.fecha_pago`, [id]);
  res.json({ cargos, abonos, saldo: sum(cargos, 'saldo_pendiente') });
});

// Todo lo siguiente es exclusivo del administrador
app.use('/api', (req, res, next) => { if (req.user.rol !== 'ADMIN') fail('Acceso denegado', 403); next(); });

app.get('/api/tablero', async (req, res) => {
  const [t] = await q(`SELECT (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos) recaudado,
    (SELECT COALESCE(SUM(monto),0) FROM egresos) gastado, (SELECT COALESCE(SUM(saldo_pendiente),0) FROM cargos) por_cobrar`);
  res.json({ ...t, disponible: Math.round((t.recaudado - t.gastado) * 100) / 100 });
});

app.get('/api/miembros', async (req, res) => res.json(await q(`SELECT u.id_usuario,u.numero_socio,u.nombre_completo,u.correo,u.cuota_mensual_base,u.activo,
  COALESCE(SUM(c.saldo_pendiente),0) adeudo FROM usuarios u LEFT JOIN cargos c ON c.id_usuario=u.id_usuario
  WHERE u.rol='MIEMBRO' GROUP BY u.id_usuario,u.numero_socio,u.nombre_completo,u.correo,u.cuota_mensual_base,u.activo ORDER BY u.nombre_completo`)));

app.post('/api/miembros', async (req, res) => {
  const b = req.body, pw = String(b.password || '');
  if (pw.length < 8) fail('La contraseña requiere 8 caracteres o más');
  await q('INSERT INTO usuarios (numero_socio,nombre_completo,correo,password_hash,cuota_mensual_base) VALUES (?,?,?,?,?)',
    [text(b.numero_socio, 20), text(b.nombre_completo, 120), text(b.correo, 100), await bcrypt.hash(pw, 10), money(b.cuota_mensual_base)]);
  res.json({ ok: true });
});

app.patch('/api/miembros/:id', async (req, res) => {
  const b = req.body;
  await q(`UPDATE usuarios SET activo=COALESCE(?,activo), cuota_mensual_base=COALESCE(?,cuota_mensual_base) WHERE id_usuario=? AND rol='MIEMBRO'`,
    [b.activo === undefined ? null : !!b.activo, b.cuota_mensual_base === undefined ? null : money(b.cuota_mensual_base), req.params.id]);
  res.json({ ok: true });
});

app.post('/api/cargos/mensuales', async (req, res) => {
  const mes = Number(req.body.mes), anio = Number(req.body.anio);
  if (!Number.isInteger(mes) || mes < 1 || mes > 12 || !Number.isInteger(anio) || anio < 2000 || anio > 2100) fail('Periodo inválido');
  const venc = req.body.fecha_vencimiento ? date(req.body.fecha_vencimiento) : null;
  const r = await q(`INSERT INTO cargos (id_usuario,tipo_cargo,concepto,periodo_mes,periodo_anio,monto_total,saldo_pendiente,fecha_emision,fecha_vencimiento)
    SELECT u.id_usuario,'CUOTA_MENSUAL',?,?,?,u.cuota_mensual_base,u.cuota_mensual_base,CAST(GETDATE() AS DATE),? FROM usuarios u
    WHERE u.rol='MIEMBRO' AND u.activo=1 AND u.cuota_mensual_base>0 AND NOT EXISTS
    (SELECT 1 FROM cargos c WHERE c.id_usuario=u.id_usuario AND c.periodo_mes=? AND c.periodo_anio=?)`,
    [`Cuota Ordinaria ${mes}/${anio}`, mes, anio, venc, mes, anio]);
  res.json({ creados: r.affectedRows });
});

app.post('/api/cargos/extraordinarios', async (req, res) => {
  const b = req.body, monto = money(b.monto), id = b.id_usuario ? Number(b.id_usuario) : null;
  const r = await q(`INSERT INTO cargos (id_usuario,tipo_cargo,concepto,monto_total,saldo_pendiente,fecha_emision,fecha_vencimiento)
    SELECT id_usuario,'EXTRAORDINARIO',?,?,?,?,? FROM usuarios WHERE rol='MIEMBRO' AND activo=1 AND (? IS NULL OR id_usuario=?)`,
    [text(b.concepto, 150), monto, monto, date(b.fecha_emision), b.fecha_vencimiento ? date(b.fecha_vencimiento) : null, id, id]);
  res.json({ creados: r.affectedRows });
});

// Abonos: transacción ACID con bloqueo de filas
app.post('/api/pagos', async (req, res) => {
  const { id_usuario, metodo_pago, referencia } = req.body;
  if (!['EFECTIVO', 'TRANSFERENCIA', 'TARJETA'].includes(metodo_pago)) fail('Método inválido');
  if (String(referencia || '').length > 80) fail('Referencia demasiado larga');
  const abonos = (Array.isArray(req.body.abonos) ? req.body.abonos : [])
    .map(a => ({ id: Number(a.id_cargo), monto: money(a.monto) })).sort((a, b) => a.id - b.id);
  if (!abonos.length || new Set(abonos.map(a => a.id)).size !== abonos.length) fail('Indica abonos sin cargos repetidos');
  const id_pago = await tx(async run => {
    const r = await run('INSERT INTO pagos (id_usuario,registrado_por,fecha_pago,monto_total_recibido,metodo_pago,referencia) VALUES (?,?,SYSDATETIME(),?,?,?); SELECT SCOPE_IDENTITY() AS id_pago',
      [id_usuario, req.user.id_usuario, sum(abonos, 'monto'), metodo_pago, referencia || null]);
    for (const a of abonos) {
      const [c] = await run('SELECT * FROM cargos WITH (UPDLOCK, ROWLOCK) WHERE id_cargo=? AND id_usuario=?', [a.id, id_usuario]);
      if (!c) fail('El cargo no pertenece al miembro');
      const saldo = Math.round(c.saldo_pendiente * 100) - Math.round(a.monto * 100);
      if (saldo < 0) fail(`El abono excede el saldo de "${c.concepto}"`);
      await run('INSERT INTO detalle_pagos (id_pago,id_cargo,monto_abonado) VALUES (?,?,?)', [r[0].id_pago, a.id, a.monto]);
      await run('UPDATE cargos SET monto_pagado=?, saldo_pendiente=?, estatus=? WHERE id_cargo=?',
        [(Math.round(c.monto_total * 100) - saldo) / 100, saldo / 100, saldo ? 'PARCIAL' : 'LIQUIDADO', a.id]);
    }
    return r[0].id_pago;
  });
  res.json({ id_pago });
});

app.get('/api/egresos', async (req, res) => res.json(await q('SELECT * FROM egresos ORDER BY fecha_egreso DESC')));
app.post('/api/egresos', async (req, res) => {
  const b = req.body;
  await tx(run => run(`INSERT INTO egresos (registrado_por,concepto,categoria,monto,fecha_egreso,comprobante_ref) VALUES (?,?,?,?,CAST(CONCAT(?,'T',CONVERT(varchar(8),GETDATE(),108)) AS DATETIME2(0)),?)`,
    [req.user.id_usuario, text(b.concepto, 150), text(b.categoria, 60), money(b.monto), date(b.fecha), text(b.comprobante_ref, 100)]));
  res.json({ ok: true });
});

app.get('/api/corte', async (req, res) => {
  const ini = date(req.query.inicio), fin = date(req.query.fin);
  if (fin < ini) fail('La fecha final es anterior a la inicial');
  const data = await tx(async run => {
    const [s] = await run(`SELECT (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos WHERE fecha_pago<?) -
      (SELECT COALESCE(SUM(monto),0) FROM egresos WHERE fecha_egreso<?) saldo`, [ini, ini]);
    const ingresos = await run(`SELECT p.fecha_pago,u.nombre_completo miembro,c.concepto,p.metodo_pago,d.monto_abonado monto
      FROM pagos p JOIN detalle_pagos d ON d.id_pago=p.id_pago JOIN cargos c ON c.id_cargo=d.id_cargo JOIN usuarios u ON u.id_usuario=p.id_usuario
      WHERE CAST(p.fecha_pago AS DATE) BETWEEN ? AND ? ORDER BY p.fecha_pago`, [ini, fin]);
    const egresos = await run('SELECT fecha_egreso,concepto,categoria,comprobante_ref,monto FROM egresos WHERE CAST(fecha_egreso AS DATE) BETWEEN ? AND ? ORDER BY fecha_egreso', [ini, fin]);
    const [t] = await run('SELECT COALESCE(SUM(monto_total_recibido),0) total FROM pagos WHERE CAST(fecha_pago AS DATE) BETWEEN ? AND ?', [ini, fin]);
    const c = v => Math.round(v * 100), te = sum(egresos, 'monto');
    const r = { inicio: ini, fin, saldo_inicial: s.saldo, total_ingresos: t.total, total_egresos: te,
      flujo_neto: (c(t.total) - c(te)) / 100, saldo_final: (c(s.saldo) + c(t.total) - c(te)) / 100, ingresos, egresos };
    if (!req.query.csv) await run('INSERT INTO cortes_caja (generado_por,fecha_inicio,fecha_fin,saldo_inicial,ingresos,egresos,saldo_final) VALUES (?,?,?,?,?,?,?)',
      [req.user.id_usuario, ini, fin, r.saldo_inicial, r.total_ingresos, te, r.saldo_final]);
    return r;
  }, SERIALIZABLE);
  if (!req.query.csv) return res.json(data);
  const cell = v => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const rows = [['Corte de caja', ini, fin], ['Saldo inicial', data.saldo_inicial], ['Ingresos', data.total_ingresos], ['Egresos', data.total_egresos],
    ['Flujo neto', data.flujo_neto], ['Saldo final', data.saldo_final], [], ['INGRESOS'], ['Fecha', 'Miembro', 'Concepto', 'Método', 'Monto'],
    ...data.ingresos.map(Object.values), [], ['EGRESOS'], ['Fecha', 'Concepto', 'Categoría', 'Comprobante', 'Monto'], ...data.egresos.map(Object.values)];
  res.type('text/csv').attachment(`corte_${ini}_${fin}.csv`).send('\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n'));
});

app.use((e, req, res, next) => {
  const dup = e.number === 2627 || e.number === 2601, status = e.status || (dup ? 409 : 500);
  if (status === 500) console.error(e);
  res.status(status).json({ error: dup ? 'Registro duplicado' : status === 500 ? 'Error interno' : e.message });
});
app.listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
