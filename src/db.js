import pg from 'pg';
import { readFileSync } from 'node:fs';

let pool;
// A URL do Neon traz channel_binding=require, que o driver pg não suporta; sslmode=require continua valendo.
function urlDoBanco() {
  const u = new URL(process.env.DATABASE_URL);
  u.searchParams.delete('channel_binding');
  return u.toString();
}
export function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL não definida');
    pool = new pg.Pool({ connectionString: urlDoBanco(), max: 5, idleTimeoutMillis: 20000, connectionTimeoutMillis: 15000 });
    pool.on('error', () => {}); // conexões ociosas derrubadas pelo Neon não podem matar o processo
  }
  return pool;
}
export async function migrar() {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  await getPool().query(sql);
}
// Executa fn dentro de uma transação, já com o usuário travado (FOR UPDATE) para serializar as escritas dele.
export async function transacao(fn) {
  const c = await getPool().connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
export async function fecharPool() { if (pool) { await pool.end(); pool = null; } }
