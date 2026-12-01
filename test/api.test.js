// Testes de ponta a ponta da API (app.inject) contra um Postgres real: DATABASE_URL.
// Sem DATABASE_URL os testes são pulados. Cada execução cria e apaga uma conta própria.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { criarApp, migrar } from '../src/app.js';
import { getPool, fecharPool } from '../src/db.js';

const pulo = !process.env.DATABASE_URL;
process.env.JWT_SECRET ||= 'segredo-so-para-teste';
const email = `teste-${Date.now()}-${Math.floor(Math.random() * 1e6)}@exemplo.test`;
let app, auth = {};
const HOJE = '2026-12-01';

const chamar = async (metodo, url, payload) => {
  const r = await app.inject({ method: metodo, url, payload, headers: auth });
  return { status: r.statusCode, corpo: r.body ? JSON.parse(r.body) : null };
};

before(async () => {
  if (pulo) return;
  app = await criarApp();
  await migrar();
});
after(async () => {
  if (pulo) return;
  await getPool().query('DELETE FROM usuarios WHERE email=$1', [email]);
  await app.close();
  await fecharPool();
});

test('cadastro, login e proteção das rotas', { skip: pulo }, async () => {
  assert.equal((await chamar('GET', '/api/estado')).status, 401);
  let r = await chamar('POST', '/api/auth/cadastro', { nome: '', email: 'x', senha: '1' });
  assert.equal(r.status, 422);
  assert.ok(r.corpo.erros.nome && r.corpo.erros.email && r.corpo.erros.senha);
  r = await chamar('POST', '/api/auth/cadastro', { nome: 'Teste', email, senha: 'segredo123', hoje: HOJE });
  assert.equal(r.status, 201);
  assert.equal((await chamar('POST', '/api/auth/cadastro', { nome: 'Outro', email: email.toUpperCase(), senha: 'segredo123' })).status, 409);
  assert.equal((await chamar('POST', '/api/auth/login', { email, senha: 'errada!!' })).status, 401);
  r = await chamar('POST', '/api/auth/login', { email, senha: 'segredo123' });
  assert.equal(r.status, 200);
  auth = { authorization: 'Bearer ' + r.corpo.token };
  r = await chamar('GET', '/api/estado');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.estado.dataSimulada, HOJE);
  assert.deepEqual(r.corpo.estado.objetos, []);
});

test('objeto e amigo: validação com os textos da spec', { skip: pulo }, async () => {
  let r = await chamar('POST', '/api/objetos', { nome: ' ', categoria: '', estado: '' });
  assert.equal(r.status, 422);
  assert.equal(r.corpo.erros.nome, 'Informe o nome do objeto');
  assert.equal(r.corpo.erros.categoria, 'Informe a categoria');
  r = await chamar('POST', '/api/amigos', { nome: 'Fulano', telefone: '123' });
  assert.equal(r.corpo.erros.telefone, 'Telefone deve ter 10 ou 11 dígitos com DDD');
  r = await chamar('POST', '/api/objetos', { nome: 'Furadeira', categoria: 'Ferramentas', estado: 'Bom', foto: 'nao-e-foto' });
  assert.equal(r.corpo.erros.foto_foto, 'A foto deve ser JPG ou PNG de até 10 MB');
});

let ids = {};
test('emprestar, renovar uma única vez e devolver sem dano', { skip: pulo }, async () => {
  let r = await chamar('POST', '/api/objetos', { nome: 'Furadeira', categoria: 'Ferramentas', estado: 'Bom' });
  ids.obj = r.corpo.id;
  r = await chamar('POST', '/api/amigos', { nome: 'Carla', telefone: '(86) 99999-0001' });
  ids.ami = r.corpo.id;
  assert.equal(r.corpo.estado.amigos[0].telefone, '86999990001');
  r = await chamar('POST', '/api/emprestimos', { objetoId: ids.obj, amigoId: ids.ami, saida: HOJE, modo: 'Em dias', dias: '7', estadoSaida: 'Bom' });
  assert.equal(r.status, 200);
  ids.emp = r.corpo.id;
  const e = r.corpo.estado.emprestimos[0];
  assert.equal(e.data_prevista, '2026-12-08');
  assert.equal(e.estado, 'Ativo');
  // o mesmo objeto não sai duas vezes (RN10)
  r = await chamar('POST', '/api/emprestimos', { objetoId: ids.obj, amigoId: ids.ami, saida: HOJE, modo: 'Sem prazo', estadoSaida: 'Bom' });
  assert.equal(r.status, 409);
  // prazo inválido
  r = await chamar('POST', `/api/emprestimos/${ids.emp}/renovar`, { dias: '31' });
  assert.equal(r.corpo.erros.dias, 'A renovação deve ser de 1 a 30 dias');
  r = await chamar('POST', `/api/emprestimos/${ids.emp}/renovar`, { dias: '7' });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.estado.emprestimos[0].data_prevista, '2026-12-15');
  r = await chamar('POST', `/api/emprestimos/${ids.emp}/renovar`, { dias: '7' }); // só uma renovação (RN33)
  assert.equal(r.status, 409);
  r = await chamar('POST', `/api/emprestimos/${ids.emp}/devolucao`, { estado: 'Bom' });
  assert.equal(r.status, 200);
  const dev = r.corpo.estado.emprestimos[0];
  assert.equal(dev.estado, 'Devolvido');
  assert.equal(dev.desfecho_dano, null);
  assert.equal(r.corpo.estado.objetos[0].estado_atual, 'Bom');
});

test('devolução com dano exige desfecho; contestação não muda o dano', { skip: pulo }, async () => {
  let r = await chamar('POST', '/api/emprestimos', { objetoId: ids.obj, amigoId: ids.ami, saida: HOJE, modo: 'Sem prazo', estadoSaida: 'Bom' });
  const emp = r.corpo.id;
  r = await chamar('POST', `/api/emprestimos/${emp}/devolucao`, { estado: 'Danificado' });
  assert.equal(r.corpo.erros.desfecho, 'Escolha o desfecho do dano');
  r = await chamar('POST', `/api/emprestimos/${emp}/devolucao`, { estado: 'Danificado', desfecho: 'Reparo combinado' });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.estado.objetos[0].estado_atual, 'Danificado');
  assert.equal(r.corpo.estado.emprestimos.find((e) => e.id === emp).desfecho_dano, 'Reparo combinado');
  r = await chamar('PUT', `/api/emprestimos/${emp}/contestacao`, { texto: 'Já estava assim' });
  assert.equal(r.status, 200);
  r = await chamar('PUT', `/api/emprestimos/${emp}/desfecho`, { desfecho: 'Resolvido' });
  assert.equal(r.corpo.estado.emprestimos.find((e) => e.id === emp).desfecho_dano, 'Resolvido');
  // LGPD: remover dados anonimiza o amigo e apaga a contestação (RN65)
  r = await chamar('POST', `/api/amigos/${ids.ami}/remover-dados`);
  assert.equal(r.status, 200);
  const a = r.corpo.estado.amigos[0];
  assert.equal(a.nome, 'Contato removido #1');
  assert.equal(a.anonimizado, true);
  assert.equal(r.corpo.estado.emprestimos.find((e) => e.id === emp).contestacao, null);
});

test('a data simulada atrasa o empréstimo e gera avisos; perda; exclusão no mesmo dia', { skip: pulo }, async () => {
  let r = await chamar('POST', '/api/amigos', { nome: 'Pedro' });
  const pedro = r.corpo.id;
  r = await chamar('POST', '/api/objetos', { nome: 'Livro', categoria: 'Livros e revistas', estado: 'Novo' });
  const livro = r.corpo.id;
  r = await chamar('POST', '/api/emprestimos', { objetoId: livro, amigoId: pedro, saida: HOJE, modo: 'Em dias', dias: '2', estadoSaida: 'Novo' });
  const emp = r.corpo.id;
  // excluir no mesmo dia devolve o estado do objeto (RN75)
  r = await chamar('POST', '/api/emprestimos', { objetoId: livro, amigoId: pedro, saida: HOJE, modo: 'Sem prazo', estadoSaida: 'Novo' });
  assert.equal(r.status, 409);
  r = await chamar('PUT', '/api/data', { delta: 6 }); // 2026-12-07: prazo foi 12-03; atrasa em 12-07
  assert.equal(r.status, 200);
  let e = r.corpo.estado.emprestimos.find((x) => x.id === emp);
  assert.equal(e.estado, 'Atrasado');
  assert.equal(e.data_atrasado, '2026-12-07');
  assert.ok(r.corpo.estado.avisos.some((x) => x.empId === emp && x.tipo === 'atraso'));
  assert.equal((await chamar('POST', `/api/emprestimos/${emp}/renovar`, { dias: '5' })).corpo.erro, 'Empréstimo atrasado não pode ser renovado');
  assert.equal((await chamar('DELETE', `/api/emprestimos/${emp}`)).status, 409); // já não é do mesmo dia
  r = await chamar('POST', `/api/emprestimos/${emp}/perda`);
  assert.equal(r.status, 200);
  e = r.corpo.estado.emprestimos.find((x) => x.id === emp);
  assert.equal(e.estado, 'Perdido');
  // perdido: o objeto não volta a ser emprestado (MVP)
  r = await chamar('POST', '/api/emprestimos', { objetoId: livro, amigoId: pedro, saida: '2026-12-07', modo: 'Sem prazo', estadoSaida: 'Novo' });
  assert.equal(r.status, 409);
  r = await chamar('PUT', '/api/data', { hoje: HOJE });
  assert.equal(r.corpo.estado.dataSimulada, HOJE);
});

test('exclusão de empréstimo no mesmo dia restaura o estado do objeto', { skip: pulo }, async () => {
  let r = await chamar('POST', '/api/amigos', { nome: 'Marta' });
  const marta = r.corpo.id;
  r = await chamar('POST', '/api/objetos', { nome: 'Violão', categoria: 'Outros', estado: 'Desgastado' });
  const violao = r.corpo.id;
  r = await chamar('POST', '/api/emprestimos', { objetoId: violao, amigoId: marta, saida: HOJE, modo: 'Sem prazo', estadoSaida: 'Bom' });
  const emp = r.corpo.id;
  r = await chamar('DELETE', `/api/emprestimos/${emp}`);
  assert.equal(r.status, 200);
  assert.equal(r.corpo.estado.objetos.find((o) => o.id === violao).estado_atual, 'Desgastado');
});

test('dados são isolados por usuário', { skip: pulo }, async () => {
  const outro = `outro-${Date.now()}@exemplo.test`;
  try {
    let r = await app.inject({ method: 'POST', url: '/api/auth/cadastro', payload: { nome: 'Outro', email: outro, senha: 'segredo123', hoje: HOJE } });
    const h = { authorization: 'Bearer ' + JSON.parse(r.body).token };
    r = await app.inject({ method: 'GET', url: '/api/estado', headers: h });
    assert.equal(JSON.parse(r.body).estado.objetos.length, 0);
    r = await app.inject({ method: 'PUT', url: '/api/objetos/' + ids.obj, headers: h, payload: { nome: 'Roubado', categoria: 'Outros', estado: 'Bom' } });
    assert.equal(r.statusCode, 404);
  } finally {
    await getPool().query('DELETE FROM usuarios WHERE email=$1', [outro]);
  }
});

test('dados de exemplo cobrem todos os estados', { skip: pulo }, async () => {
  const r = await chamar('POST', '/api/exemplo', { hoje: HOJE });
  assert.equal(r.status, 200);
  const est = r.corpo.estado;
  const por = (s) => est.emprestimos.filter((e) => e.estado === s).length;
  assert.equal(por('Atrasado'), 2);
  assert.equal(por('Ativo'), 3);
  assert.equal(por('Devolvido'), 2);
  assert.equal(por('Perdido'), 1);
  assert.equal(est.objetos.length, 10);
  assert.ok(est.avisos.length > 0);
});

test('conta de demonstração: login cria os dados fictícios', { skip: pulo }, async () => {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'demo@empresta.ai', senha: 'demo1234' } });
  assert.equal(r.statusCode, 200);
  const e = await app.inject({ method: 'GET', url: '/api/estado', headers: { authorization: 'Bearer ' + JSON.parse(r.body).token } });
  assert.equal(JSON.parse(e.body).estado.emprestimos.length, 8);
  const c = await app.inject({ method: 'POST', url: '/api/auth/cadastro', payload: { nome: 'X', email: 'demo@empresta.ai', senha: 'qualquer1' } });
  assert.equal(c.statusCode, 409);
});

test('regressões: corpo vazio com content-type json, prefixo de id, limites de data e foto', { skip: pulo }, async () => {
  const U = await app.inject({ method: 'POST', url: '/api/auth/cadastro', payload: { nome: 'Reg', email: `reg-${Date.now()}@exemplo.test`, senha: 'segredo123', hoje: HOJE } });
  const h = { authorization: 'Bearer ' + JSON.parse(U.body).token, 'content-type': 'application/json' };
  try {
    let r = await app.inject({ method: 'POST', url: '/api/objetos', headers: h, payload: { nome: 'X', categoria: 'Jogos', estado: 'Bom' } });
    const id = JSON.parse(r.body).id;
    r = await app.inject({ method: 'POST', url: `/api/objetos/${id}/arquivar`, headers: h }); // sem corpo
    assert.equal(r.statusCode, 200);
    r = await app.inject({ method: 'DELETE', url: `/api/objetos/${id}`, headers: h });
    assert.equal(r.statusCode, 200);
    r = await app.inject({ method: 'POST', url: '/api/emprestimos/o1/perda', headers: h });
    assert.equal(r.statusCode, 404);
    r = await app.inject({ method: 'PUT', url: '/api/data', headers: h, payload: { hoje: '9999-12-31' } });
    assert.equal(r.statusCode, 422);
    r = await app.inject({ method: 'POST', url: '/api/objetos', headers: h, payload: { nome: 'F', categoria: 'Jogos', estado: 'Bom', foto: 'data:image/png;base64,' + 'A'.repeat(15_000_000) } });
    assert.ok(r.statusCode === 422 || r.statusCode === 413);
    r = await app.inject({ method: 'GET', url: '/' });
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  } finally {
    await getPool().query("DELETE FROM usuarios WHERE email LIKE 'reg-%@exemplo.test'");
  }
});
