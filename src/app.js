import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import compress from '@fastify/compress';
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { getPool, transacao, migrar } from './db.js';
import { hojeSaoPaulo, dataRazoavel, somarDias, limpar, FOTO_MAX_CHARS } from './dominio.js';
import * as S from './servicos.js';

const scryptAsync = promisify(scrypt);
async function hashSenha(senha) {
  const sal = randomBytes(16).toString('hex');
  const h = await scryptAsync(senha, sal, 64);
  return `scrypt$${sal}$${h.toString('hex')}`;
}
async function conferirSenha(senha, guardado) {
  const [, sal, h] = String(guardado).split('$');
  if (!sal || !h) return false;
  const calc = await scryptAsync(senha, sal, 64);
  const esperado = Buffer.from(h, 'hex');
  return calc.length === esperado.length && timingSafeEqual(calc, esperado);
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function criarApp({ logger = false } = {}) {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET não definida');
  const app = Fastify({ logger, trustProxy: true, bodyLimit: FOTO_MAX_CHARS + 2 * 1024 * 1024 }); // cabe uma foto de 10 MB em base64 + o resto do JSON
  // POST/DELETE sem corpo mas com content-type JSON (o navegador faz isso) não pode dar 400
  const jsonPadrao = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, corpo, feito) => {
    if (corpo === '') return feito(null, undefined);
    jsonPadrao(req, corpo, feito);
  });
  // cabeçalhos de segurança (o front usa script e estilo embutidos e a fonte do Google)
  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  });
  await app.register(jwt, { secret: process.env.JWT_SECRET, sign: { expiresIn: '30d' } });
  await app.register(compress, { global: true, threshold: 1024 }); // gzip/br: o HTML e o Motion carregam bem mais rápido no celular
  await app.register(rateLimit, { global: false, hook: 'preHandler' }); // preHandler: precisa do corpo (e-mail) para a chave do login

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof S.ErroNegocio) return reply.code(err.status).send(err.corpo);
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ erro: err.statusCode === 429 ? 'Muitas tentativas. Espere um instante.' : 'Requisição inválida' });
    req.log.error(err);
    return reply.code(500).send({ erro: 'Erro interno. Tente de novo.' });
  });

  app.get('/api/health', async () => { await getPool().query('SELECT 1'); return { ok: true }; });

  // ---------- autenticação ----------
  // Login: 10 tentativas por minuto para cada par IP + e-mail (freia força bruta sem punir quem divide o mesmo IP);
  // a conta de demonstração tem a senha pública, então tem folga. Cadastro: 30 por minuto por IP.
  const limiteLogin = { config: { rateLimit: {
    max: (req) => (limpar(req.body?.email).toLowerCase() === S.DEMO.email ? 300 : 10),
    timeWindow: '1 minute',
    keyGenerator: (req) => `${req.ip}|${limpar(req.body?.email).toLowerCase()}`,
  } } };
  const limite = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
  app.post('/api/auth/cadastro', limite, async (req, reply) => {
    const b = req.body || {}; const erros = {};
    const nome = limpar(b.nome), email = limpar(b.email).toLowerCase(), senha = String(b.senha ?? '');
    if (!nome) erros.nome = 'Informe seu nome'; else if (nome.length > 60) erros.nome = 'O nome pode ter no máximo 60 caracteres';
    if (!EMAIL.test(email) || email.length > 120) erros.email = 'Informe um e-mail válido';
    if (senha.length < 6) erros.senha = 'A senha deve ter pelo menos 6 caracteres'; else if (senha.length > 200) erros.senha = 'Senha longa demais';
    if (Object.keys(erros).length) return reply.code(422).send({ erros });
    if (email === S.DEMO.email) return reply.code(409).send({ erros: { email: 'Já existe uma conta com esse e-mail' } });
    const hoje = dataRazoavel(b.hoje) ? b.hoje : hojeSaoPaulo();
    const hash = await hashSenha(senha);
    const id = await transacao(async (c) => {
      const r = await c.query(
        'INSERT INTO usuarios (nome, email, senha_hash, data_simulada, avisos_ate) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (email) DO NOTHING RETURNING id',
        [nome, email, hash, hoje, somarDias(hoje, -45)]);
      if (!r.rowCount) return null;
      if (b.exemplo) await S.semear(c, { id: r.rows[0].id }, hoje);
      return r.rows[0].id;
    });
    if (!id) return reply.code(409).send({ erros: { email: 'Já existe uma conta com esse e-mail' } });
    return reply.code(201).send({ token: app.jwt.sign({ uid: String(id) }) });
  });
  app.post('/api/auth/login', limiteLogin, async (req, reply) => {
    const b = req.body || {}; const email = limpar(b.email).toLowerCase();
    if (email === S.DEMO.email) await S.renovarDemoSeVelha(email, await hashSenha(S.DEMO.senha)); // conta de demonstração sempre fresca
    const r = await getPool().query('SELECT id, senha_hash FROM usuarios WHERE email=$1', [email]);
    const ok = r.rowCount ? await conferirSenha(String(b.senha ?? ''), r.rows[0].senha_hash) : await conferirSenha('x', 'scrypt$00$00'); // tempo parecido
    if (!ok) return reply.code(401).send({ erro: 'E-mail ou senha incorretos' });
    return { token: app.jwt.sign({ uid: String(r.rows[0].id) }) };
  });

  // ---------- rotas autenticadas ----------
  await app.register(async (api) => {
    api.addHook('onRequest', async (req, reply) => {
      try { await req.jwtVerify(); } catch { return reply.code(401).send({ erro: 'Sessão expirada. Entre de novo.' }); }
    });
    const uid = (req) => req.user.uid;
    // ids chegam como "e12" ou "12"; só dígitos passam
    const idDe = (v, prefixo) => { const s = String(v).replace(prefixo ? new RegExp('^' + prefixo) : /^[oaerd]/, ''); if (!/^\d{1,15}$/.test(s)) throw new S.ErroNegocio(404, { erro: 'Registro não encontrado' }); return s; };
    const run = (req, fn) => S.comUsuario(uid(req), fn);

    api.get('/api/estado', async (req) => run(req, async () => {}));
    api.get('/api/categorias', async () => S.CATEGORIAS_PUBLICAS);

    api.post('/api/objetos', (req) => run(req, (c, u) => S.criarObjeto(c, u, req.body || {})));
    api.put('/api/objetos/:id', (req) => run(req, (c, u) => S.editarObjeto(c, u, idDe(req.params.id, 'o'), req.body || {})));
    api.delete('/api/objetos/:id', (req) => run(req, (c, u) => S.excluirCadastro(c, u, 'objetos', idDe(req.params.id, 'o'))));
    api.post('/api/objetos/:id/arquivar', (req) => run(req, (c, u) => S.arquivar(c, u, 'objetos', idDe(req.params.id, 'o'), true)));
    api.post('/api/objetos/:id/desarquivar', (req) => run(req, (c, u) => S.arquivar(c, u, 'objetos', idDe(req.params.id, 'o'), false)));

    api.post('/api/amigos', (req) => run(req, (c, u) => S.criarAmigo(c, u, req.body || {})));
    api.put('/api/amigos/:id', (req) => run(req, (c, u) => S.editarAmigo(c, u, idDe(req.params.id, 'a'), req.body || {})));
    api.delete('/api/amigos/:id', (req) => run(req, (c, u) => S.excluirCadastro(c, u, 'amigos', idDe(req.params.id, 'a'))));
    api.post('/api/amigos/:id/arquivar', (req) => run(req, (c, u) => S.arquivar(c, u, 'amigos', idDe(req.params.id, 'a'), true)));
    api.post('/api/amigos/:id/desarquivar', (req) => run(req, (c, u) => S.arquivar(c, u, 'amigos', idDe(req.params.id, 'a'), false)));
    api.post('/api/amigos/:id/bloquear', (req) => run(req, (c, u) => S.bloquear(c, u, idDe(req.params.id, 'a'), req.body || {})));
    api.post('/api/amigos/:id/desbloquear', (req) => run(req, (c, u) => S.desbloquear(c, u, idDe(req.params.id, 'a'))));
    api.post('/api/amigos/:id/remover-dados', (req) => run(req, (c, u) => S.removerDados(c, u, idDe(req.params.id, 'a'))));

    api.post('/api/emprestimos', (req) => run(req, (c, u) => S.criarEmprestimo(c, u, req.body || {})));
    api.post('/api/emprestimos/:id/renovar', (req) => run(req, (c, u) => S.renovar(c, u, idDe(req.params.id, 'e'), req.body || {})));
    api.post('/api/emprestimos/:id/prazo', (req) => run(req, (c, u) => S.definirPrazo(c, u, idDe(req.params.id, 'e'), req.body || {})));
    api.post('/api/emprestimos/:id/devolucao', (req) => run(req, (c, u) => S.devolver(c, u, idDe(req.params.id, 'e'), req.body || {})));
    api.put('/api/emprestimos/:id/desfecho', (req) => run(req, (c, u) => S.trocarDesfecho(c, u, idDe(req.params.id, 'e'), req.body || {})));
    api.put('/api/emprestimos/:id/contestacao', (req) => run(req, (c, u) => S.contestar(c, u, idDe(req.params.id, 'e'), req.body || {})));
    api.post('/api/emprestimos/:id/perda', (req) => run(req, (c, u) => S.marcarPerda(c, u, idDe(req.params.id, 'e'))));
    api.put('/api/emprestimos/:id/silenciar', (req) => run(req, (c, u) => S.silenciar(c, u, idDe(req.params.id, 'e'), !!(req.body || {}).silenciar)));
    api.delete('/api/emprestimos/:id', (req) => run(req, (c, u) => S.excluirEmprestimo(c, u, idDe(req.params.id, 'e'))));

    api.put('/api/data', (req) => run(req, (c, u) => S.mudarData(c, u, req.body || {})));
    api.post('/api/avisos/ler', (req) => run(req, (c, u) => S.lerAvisos(c, u)));
    api.put('/api/config', (req) => run(req, (c, u) => S.configurar(c, u, req.body || {})));
    api.post('/api/exemplo', (req) => run(req, (c, u) => S.restaurarExemplo(c, u, req.body || {})));
    api.post('/api/amigos/nome-repetido', (req) => run(req, async (c, u) => ({ repetido: await S.nomeRepetido(c, u, (req.body || {}).nome, (req.body || {}).ignorarId ? idDe(req.body.ignorarId, 'a') : null) })));
  });

  // ---------- front estático ----------
  await app.register(fastifyStatic, { root: fileURLToPath(new URL('../public/', import.meta.url)), maxAge: 0 });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ erro: 'Rota não encontrada' });
    return reply.sendFile('index.html');
  });
  return app;
}
export { migrar };
