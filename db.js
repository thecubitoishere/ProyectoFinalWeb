// Capa de persistencia (SQL Server)
const sql = require('mssql');
const instanceName = process.env.DB_INSTANCE;
const config = {
  server: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'control_asociacion',
  port: instanceName ? undefined : Number(process.env.DB_PORT || 1433),
  options: { encrypt: true, trustServerCertificate: true, instanceName }
};
let ready;
const connect = () => ready ||= new sql.ConnectionPool(config).connect().catch(e => { ready = null; throw e; });

// Las consultas usan "?" y aquí se convierten en parámetros @p0, @p1...
async function exec(request, text, params) {
  let i = 0;
  params.forEach((v, n) => request.input('p' + n, v ?? null));
  const r = await request.query(text.replace(/\?/g, () => '@p' + i++));
  const rows = r.recordset || [];
  // Fechas como texto: 'AAAA-MM-DD' o 'AAAA-MM-DD HH:MM:SS'
  for (const row of rows)
    for (const [k, v] of Object.entries(row))
      if (v instanceof Date)
        row[k] = v.toISOString().slice(0, r.recordset.columns[k].type === sql.Date ? 10 : 19).replace('T', ' ');
  rows.affectedRows = r.rowsAffected[0] || 0;
  return rows;
}
const q = async (text, p = []) => exec((await connect()).request(), text, p);

async function tx(fn, level = sql.ISOLATION_LEVEL.READ_COMMITTED) {
  const t = new sql.Transaction(await connect());
  await t.begin(level);
  try {
    const r = await fn((s, p = []) => exec(new sql.Request(t), s, p));
    await t.commit();
    return r;
  } catch (e) { await t.rollback().catch(() => {}); throw e; }
}
module.exports = { q, tx, SERIALIZABLE: sql.ISOLATION_LEVEL.SERIALIZABLE };
