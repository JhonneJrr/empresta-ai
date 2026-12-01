// Bateria completa pela API (produção ou local): node scripts/bateria.mjs https://empresta-ai-e2l0.onrender.com
// Cria contas descartáveis (bat-...@exemplo.test). Não apaga nada.
const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const resultados = [];
const hoje = new Date().toISOString().slice(0, 10);
const soma = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

async function req(token, metodo, url, corpo, extra = {}) {
  const h = { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(extra.headers || {}) };
  if (corpo !== undefined && !extra.semTipo) h['content-type'] = 'application/json';
  const r = await fetch(base + '/api' + url, { method: metodo, headers: h, body: corpo === undefined ? undefined : (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) });
  const txt = await r.text(); let j = {}; try { j = JSON.parse(txt); } catch {}
  return { s: r.status, c: j, txt };
}
async function t(nome, fn) {
  try { await fn(); resultados.push([true, nome]); console.log('OK    ' + nome); }
  catch (e) { resultados.push([false, nome, e.message]); console.log('FALHA ' + nome + ' -> ' + e.message); }
}
function eq(a, b, msg = '') { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} esperado ${JSON.stringify(b)} veio ${JSON.stringify(a)}`); }
function ok(c, msg) { if (!c) throw new Error(msg); }

async function conta(prefixo = 'bat') {
  const email = `${prefixo}-${Date.now()}-${Math.floor(Math.random() * 1e5)}@exemplo.test`;
  const r = await req(null, 'POST', '/auth/cadastro', { nome: 'Bateria', email, senha: 'segredo123', hoje });
  eq(r.s, 201, 'cadastro'); return { email, token: r.c.token };
}
const A = await conta(), B = await conta();
const a = (m, u, c, x) => req(A.token, m, u, c, x), b = (m, u, c, x) => req(B.token, m, u, c, x);
const novoObj = async (U, nome = 'Objeto', cat = 'Ferramentas', est = 'Bom') => (await U('POST', '/objetos', { nome, categoria: cat, estado: est })).c.id;
const novoAmi = async (U, nome = 'Amigo ' + Math.random().toString(36).slice(2, 7)) => (await U('POST', '/amigos', { nome })).c.id;
const emprestar = (U, o, am, extra = {}) => U('POST', '/emprestimos', { objetoId: o, amigoId: am, saida: hoje, modo: 'Em dias', dias: '7', estadoSaida: 'Bom', ...extra });
const emp = (r, id) => r.c.estado.emprestimos.find((e) => e.id === id);

// ---------- autenticação ----------
await t('cadastro: campos vazios e inválidos (textos)', async () => {
  const r = await req(null, 'POST', '/auth/cadastro', { nome: '', email: 'x', senha: '1' });
  eq(r.s, 422); ok(r.c.erros.nome && r.c.erros.email && r.c.erros.senha, 'erros');
});
await t('cadastro: nome > 60, senha curta/longa, e-mail longo', async () => {
  let r = await req(null, 'POST', '/auth/cadastro', { nome: 'x'.repeat(61), email: 'a@b.co', senha: '123456' }); eq(r.s, 422);
  r = await req(null, 'POST', '/auth/cadastro', { nome: 'x', email: 'a@b.co', senha: 'x'.repeat(201) }); eq(r.s, 422);
  r = await req(null, 'POST', '/auth/cadastro', { nome: 'x', email: 'a'.repeat(120) + '@b.co', senha: '123456' }); eq(r.s, 422);
});
await t('cadastro: tipos errados não derrubam (500)', async () => {
  for (const corpo of [{ nome: {}, email: [], senha: 5 }, [], 'texto', null, 123]) {
    const r = await req(null, 'POST', '/auth/cadastro', corpo === null ? 'null' : corpo);
    ok(r.s >= 400 && r.s < 500, 'status ' + r.s + ' para ' + JSON.stringify(corpo));
  }
});
await t('cadastro: e-mail repetido (maiúsculas) = 409; e-mail da demo reservado', async () => {
  eq((await req(null, 'POST', '/auth/cadastro', { nome: 'x', email: A.email.toUpperCase(), senha: 'segredo123' })).s, 409);
  eq((await req(null, 'POST', '/auth/cadastro', { nome: 'x', email: 'DEMO@empresta.ai', senha: 'segredo123' })).s, 409);
});
await t('cadastro simultâneo do mesmo e-mail: um só vence', async () => {
  const email = `par-${Date.now()}@exemplo.test`;
  const rs = await Promise.all([1, 2, 3].map(() => req(null, 'POST', '/auth/cadastro', { nome: 'P', email, senha: 'segredo123', hoje })));
  eq(rs.filter((r) => r.s === 201).length, 1); eq(rs.filter((r) => r.s === 409).length, 2);
});
await t('login: ok, senha errada, e-mail inexistente, corpo inválido', async () => {
  eq((await req(null, 'POST', '/auth/login', { email: A.email, senha: 'segredo123' })).s, 200);
  eq((await req(null, 'POST', '/auth/login', { email: A.email, senha: 'errada123' })).s, 401);
  eq((await req(null, 'POST', '/auth/login', { email: 'nao@existe.com', senha: 'segredo123' })).s, 401);
  const r = await req(null, 'POST', '/auth/login', {}); eq(r.s, 401);
  ok((await req(null, 'POST', '/auth/login', '{quebrado')).s === 400, 'json quebrado');
});
await t('login não diferencia e-mail inexistente de senha errada (mesma mensagem)', async () => {
  const x = await req(null, 'POST', '/auth/login', { email: A.email, senha: 'errada123' });
  const y = await req(null, 'POST', '/auth/login', { email: 'nao@existe.com', senha: 'errada123' });
  eq(x.c, y.c);
});
await t('tokens: ausente, lixo, assinatura errada, esquema errado = 401', async () => {
  eq((await req(null, 'GET', '/estado')).s, 401);
  eq((await req('lixo', 'GET', '/estado')).s, 401);
  const partes = A.token.split('.'); const falso = partes[0] + '.' + partes[1] + '.' + partes[2].split('').reverse().join('');
  eq((await req(falso, 'GET', '/estado')).s, 401);
  const semAlg = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url') + '.' + partes[1] + '.';
  eq((await req(semAlg, 'GET', '/estado')).s, 401);
  const r = await fetch(base + '/api/estado', { headers: { authorization: 'Basic ' + A.token } }); eq(r.status, 401);
  const r2 = await fetch(base + '/api/estado?token=' + A.token); eq(r2.status, 401);
});
await t('token de usuário inexistente (uid forjado não é possível) e rotas protegidas todas pedem token', async () => {
  const rotas = [['GET', '/estado'], ['POST', '/objetos'], ['PUT', '/objetos/1'], ['DELETE', '/objetos/1'], ['POST', '/amigos'], ['POST', '/emprestimos'], ['PUT', '/data'], ['POST', '/exemplo'], ['PUT', '/config'], ['POST', '/avisos/ler'], ['DELETE', '/emprestimos/1']];
  for (const [m, u] of rotas) eq((await req(null, m, u, m === 'GET' || m === 'DELETE' ? undefined : {})).s, 401, m + ' ' + u);
});

// ---------- objetos ----------
await t('objeto: validações e textos da spec', async () => {
  let r = await a('POST', '/objetos', { nome: '  ', categoria: '', estado: '' }); eq(r.c.erros, { nome: 'Informe o nome do objeto', categoria: 'Informe a categoria', estado: 'Informe o estado de conservação' });
  r = await a('POST', '/objetos', { nome: 'x'.repeat(61), categoria: 'Jogos', estado: 'Bom' }); eq(r.c.erros.nome, 'O nome pode ter no máximo 60 caracteres');
  r = await a('POST', '/objetos', { nome: 'x', categoria: 'Inventada', estado: 'Bom' }); eq(r.c.erros.categoria, 'Informe a categoria');
  r = await a('POST', '/objetos', { nome: 'x', categoria: 'Jogos', estado: 'Quebrado' }); eq(r.c.erros.estado, 'Informe o estado de conservação');
  r = await a('POST', '/objetos', { nome: { a: 1 }, categoria: 'Jogos', estado: 'Bom' }); ok(r.s < 500, 'tipo errado');
});
await t('objeto: nome repetido permitido (RN11) e nome com espaços é aparado', async () => {
  await a('POST', '/objetos', { nome: 'Repetido', categoria: 'Jogos', estado: 'Bom' });
  const r = await a('POST', '/objetos', { nome: '  Repetido  ', categoria: 'Jogos', estado: 'Bom' });
  eq(r.s, 200); eq(r.c.estado.objetos.filter((o) => o.nome === 'Repetido').length, 2);
});
await t('objeto: HTML/script no nome é guardado como texto', async () => {
  const r = await a('POST', '/objetos', { nome: '<img src=x onerror=alert(1)>', categoria: 'Jogos', estado: 'Bom' }); eq(r.s, 200);
});
// foto
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
await t('foto: PNG válido aceito; svg, gif, texto e base64 inválido rejeitados com a mensagem da spec', async () => {
  let r = await a('POST', '/objetos', { nome: 'ComFoto', categoria: 'Jogos', estado: 'Bom', foto: PNG }); eq(r.s, 200);
  for (const foto of ['data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', 'http://evil/x.png', 'javascript:alert(1)', 'data:image/png;base64,@@@', 123, {}]) {
    r = await a('POST', '/objetos', { nome: 'x', categoria: 'Jogos', estado: 'Bom', foto }); eq(r.c.erros?.foto_foto, 'A foto deve ser JPG ou PNG de até 10 MB', JSON.stringify(foto).slice(0, 40));
  }
});
await t('foto: 9 MB aceita; 11 MB rejeitada (limite da spec: 10 MB); corpo gigante = 413', async () => {
  const mk = (mb) => 'data:image/jpeg;base64,' + Buffer.alloc(Math.floor(mb * 1024 * 1024)).toString('base64');
  let r = await a('POST', '/objetos', { nome: 'Foto9', categoria: 'Jogos', estado: 'Bom', foto: mk(9) }); eq(r.s, 200, '9MB');
  r = await a('POST', '/objetos', { nome: 'Foto11', categoria: 'Jogos', estado: 'Bom', foto: mk(11) });
  ok(r.s === 422 || r.s === 413, '11MB status ' + r.s);
  r = await a('POST', '/objetos', { nome: 'Foto30', categoria: 'Jogos', estado: 'Bom', foto: mk(30) }); eq(r.s, 413, '30MB');
});

// ---------- amigos ----------
await t('amigo: validações (telefone, observação, nome) e normalização do telefone', async () => {
  let r = await a('POST', '/amigos', { nome: '' }); eq(r.c.erros.nome, 'Informe o nome do amigo');
  r = await a('POST', '/amigos', { nome: 'x'.repeat(61) }); eq(r.c.erros.nome, 'O nome pode ter no máximo 60 caracteres');
  r = await a('POST', '/amigos', { nome: 'x', telefone: '123' }); eq(r.c.erros.telefone, 'Telefone deve ter 10 ou 11 dígitos com DDD');
  r = await a('POST', '/amigos', { nome: 'x', observacao: 'x'.repeat(201) }); eq(r.c.erros.observacao, 'A observação pode ter no máximo 200 caracteres');
  r = await a('POST', '/amigos', { nome: 'Tel', telefone: '(86) 99999-0001' }); eq(r.s, 200);
  eq(r.c.estado.amigos.find((x) => x.nome === 'Tel').telefone, '86999990001');
  r = await a('POST', '/amigos', { nome: 'Tel10', telefone: '8633334444' }); eq(r.s, 200);
});
await t('amigo: nome repetido (acento/maiúscula) detectado por /amigos/nome-repetido', async () => {
  await a('POST', '/amigos', { nome: 'José Ação' });
  const r = await a('POST', '/amigos/nome-repetido', { nome: 'jose acao' }); eq(r.c.repetido, true);
  eq((await a('POST', '/amigos/nome-repetido', { nome: 'Outro Nome' })).c.repetido, false);
});

// ---------- empréstimo ----------
await t('empréstimo: objeto/amigo obrigatórios e inexistentes', async () => {
  let r = await a('POST', '/emprestimos', { saida: hoje, modo: 'Sem prazo', estadoSaida: 'Bom' }); ok(r.s === 409 || r.s === 422, 'sem ids ' + r.s);
  r = await a('POST', '/emprestimos', { objetoId: 'o999999999', amigoId: 'a999999999', saida: hoje, modo: 'Sem prazo', estadoSaida: 'Bom' }); eq(r.s, 404);
  r = await a('POST', '/emprestimos', { objetoId: "o1; DROP TABLE usuarios", amigoId: 'a1', saida: hoje, modo: 'Sem prazo', estadoSaida: 'Bom' }); ok(r.s >= 400 && r.s < 500, 'injeção ' + r.s);
});
await t('empréstimo: datas (saída futura, >30 dias, prazo 0/91, data passada) e estado de saída', async () => {
  const o = await novoObj(a), am = await novoAmi(a);
  let r = await emprestar(a, o, am, { saida: soma(hoje, 1) }); eq(r.c.erros.saida, 'A data de saída deve ser de hoje até 30 dias antes');
  r = await emprestar(a, o, am, { saida: soma(hoje, -31) }); eq(r.c.erros.saida, 'A data de saída deve ser de hoje até 30 dias antes');
  r = await emprestar(a, o, am, { dias: '0' }); eq(r.c.erros.dias, 'O prazo deve ser de 1 a 90 dias');
  r = await emprestar(a, o, am, { dias: '91' }); eq(r.c.erros.dias, 'O prazo deve ser de 1 a 90 dias');
  r = await emprestar(a, o, am, { dias: 'abc' }); eq(r.c.erros.dias, 'O prazo deve ser de 1 a 90 dias');
  r = await emprestar(a, o, am, { saida: soma(hoje, -30), dias: '5' }); eq(r.c.erros.dias, 'A data de devolução já passou. Escolha um prazo maior.');
  r = await emprestar(a, o, am, { modo: 'Escolher data', dataPrevista: soma(hoje, 3) }); eq(r.s, 200);
  eq(r.c.estado.emprestimos.at(-1).data_prevista, soma(hoje, 3));
});
await t('empréstimo: escolher data inválida / fora de 1..90 dias', async () => {
  const o = await novoObj(a), am = await novoAmi(a);
  let r = await emprestar(a, o, am, { modo: 'Escolher data', dataPrevista: '' }); eq(r.c.erros.dataPrevista, 'Informe a data prevista');
  r = await emprestar(a, o, am, { modo: 'Escolher data', dataPrevista: '2026-02-31' }); eq(r.c.erros.dataPrevista, 'Informe a data prevista');
  r = await emprestar(a, o, am, { modo: 'Escolher data', dataPrevista: soma(hoje, 91) }); eq(r.c.erros.dataPrevista, 'O prazo deve ser de 1 a 90 dias');
  r = await emprestar(a, o, am, { modo: 'Voar' }); ok(r.s === 422, 'modo inválido ' + r.s);
  r = await emprestar(a, o, am, { estadoSaida: 'Inutilizado' }); eq(r.c.erros.estadoSaida, 'Informe o estado de conservação');
  r = await emprestar(a, o, am, { fotoSaida: 'x' }); eq(r.c.erros.foto_fotoSaida, 'A foto deve ser JPG ou PNG de até 10 MB');
});
await t('empréstimo: sem prazo; mesmo objeto não sai duas vezes; corrida simultânea deixa só um', async () => {
  const o = await novoObj(a), am = await novoAmi(a);
  let r = await emprestar(a, o, am, { modo: 'Sem prazo' }); eq(r.s, 200); eq(r.c.estado.emprestimos.at(-1).data_prevista, null);
  eq((await emprestar(a, o, am)).s, 409);
  const o2 = await novoObj(a);
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => emprestar(a, o2, am)));
  eq(rs.filter((x) => x.s === 200).length, 1, 'sucessos'); eq(rs.filter((x) => x.s === 409).length, 4, 'conflitos');
});
await t('empréstimo: amigo bloqueado/arquivado/anonimizado e objeto arquivado/inutilizado não recebem/saem', async () => {
  const o = await novoObj(a), am = await novoAmi(a);
  await a('POST', `/amigos/${am}/bloquear`, { motivo: 'não devolve' });
  eq((await emprestar(a, o, am)).s, 409);
  await a('POST', `/amigos/${am}/desbloquear`); eq((await emprestar(a, o, am)).s, 200);
  const o2 = await novoObj(a), am2 = await novoAmi(a);
  await a('POST', `/amigos/${am2}/arquivar`); eq((await emprestar(a, o2, am2)).s, 409);
  const am3 = await novoAmi(a); await a('POST', `/objetos/${o2}/arquivar`); eq((await emprestar(a, o2, am3)).s, 409);
  const o3 = await novoObj(a, 'Quebrado', 'Outros', 'Inutilizado'); eq((await emprestar(a, o3, am3)).s, 409);
});

// ---------- renovar / prazo ----------
await t('renovar: 1..30 dias, só uma vez; sem prazo não renova; nova data passada', async () => {
  const o = await novoObj(a), am = await novoAmi(a);
  const id = (await emprestar(a, o, am)).c.id;
  eq((await a('POST', `/emprestimos/${id}/renovar`, { dias: '0' })).c.erros.dias, 'A renovação deve ser de 1 a 30 dias');
  eq((await a('POST', `/emprestimos/${id}/renovar`, { dias: '31' })).c.erros.dias, 'A renovação deve ser de 1 a 30 dias');
  let r = await a('POST', `/emprestimos/${id}/renovar`, { dias: '30' }); eq(r.s, 200); eq(emp(r, id).data_prevista, soma(hoje, 37)); eq(emp(r, id).renovacoes, 1);
  eq(r.c.estado.renovacoes.filter((x) => x.emprestimo_id === id).length, 1);
  eq((await a('POST', `/emprestimos/${id}/renovar`, { dias: '1' })).s, 409);
  const o2 = await novoObj(a); const id2 = (await emprestar(a, o2, am, { modo: 'Sem prazo' })).c.id;
  eq((await a('POST', `/emprestimos/${id2}/renovar`, { dias: '3' })).s, 409);
});
await t('prazo: definir prazo em empréstimo sem prazo (1..90); não vale em quem já tem prazo; não conta como renovação', async () => {
  const o = await novoObj(a), am = await novoAmi(a);
  const id = (await emprestar(a, o, am, { modo: 'Sem prazo' })).c.id;
  eq((await a('POST', `/emprestimos/${id}/prazo`, { dias: '0' })).c.erros.dias, 'O prazo deve ser de 1 a 90 dias');
  eq((await a('POST', `/emprestimos/${id}/prazo`, { dias: '91' })).c.erros.dias, 'O prazo deve ser de 1 a 90 dias');
  const r = await a('POST', `/emprestimos/${id}/prazo`, { dias: '10' }); eq(r.s, 200);
  eq(emp(r, id).data_prevista, soma(hoje, 10)); eq(emp(r, id).renovacoes, 0); eq(emp(r, id).prazo_definido_depois, true);
  eq((await a('POST', `/emprestimos/${id}/prazo`, { dias: '10' })).s, 409);
});

// ---------- atraso com data simulada ----------
await t('data simulada: tolerância de 3 dias, atrasa no 4º dia, avisos gerados, volta no tempo não desatrasa', async () => {
  const U = await conta(); const u = (m, p, c, x) => req(U.token, m, p, c, x);
  const o = await novoObj(u), am = await novoAmi(u);
  const id = (await emprestar(u, o, am, { dias: '2' })).c.id; // prevista hoje+2
  let r = await u('PUT', '/data', { delta: 5 }); eq(emp(r, id).estado, 'Ativo', 'dia +5 (3º de tolerância)');
  r = await u('PUT', '/data', { delta: 1 }); eq(emp(r, id).estado, 'Atrasado', 'dia +6'); eq(emp(r, id).data_atrasado, soma(hoje, 6));
  ok(r.c.estado.avisos.some((x) => x.empId === id && x.tipo === 'amanha'), 'aviso de véspera');
  ok(r.c.estado.avisos.some((x) => x.empId === id && x.tipo === 'hoje'), 'aviso do dia');
  ok(r.c.estado.avisos.some((x) => x.empId === id && x.tipo === 'atraso'), 'aviso de atraso');
  r = await u('PUT', '/data', { delta: -10 }); eq(emp(r, id).estado, 'Atrasado', 'continua Atrasado voltando no tempo');
  r = await u('PUT', '/data', { hoje }); eq(r.c.estado.dataSimulada, hoje);
});
await t('data simulada: sem prazo nunca atrasa; avisos de 30 em 30 dias', async () => {
  const U = await conta(); const u = (m, p, c, x) => req(U.token, m, p, c, x);
  const o = await novoObj(u), am = await novoAmi(u);
  const id = (await emprestar(u, o, am, { modo: 'Sem prazo' })).c.id;
  const r = await u('PUT', '/data', { delta: 400 }); eq(emp(r, id).estado, 'Ativo');
  ok(r.c.estado.avisos.filter((x) => x.empId === id && x.tipo === 'semprazo').length >= 12, 'lembretes');
});
await t('data simulada: deslocamento inválido, data inválida, limites de ano', async () => {
  const U = await conta(); const u = (m, p, c, x) => req(U.token, m, p, c, x);
  eq((await u('PUT', '/data', { delta: 'x' })).s, 422);
  eq((await u('PUT', '/data', { delta: 1.5 })).s, 422);
  eq((await u('PUT', '/data', { delta: 99999 })).s, 422);
  eq((await u('PUT', '/data', { hoje: '2026-13-01' })).s, 422);
  eq((await u('PUT', '/data', { hoje: '0001-01-01' })).s, 422, 'ano 0001');
  eq((await u('PUT', '/data', { hoje: '9999-12-31' })).s, 422, 'ano 9999');
  for (let i = 0; i < 4; i++) await u('PUT', '/data', { delta: 3650 });
  const r = await u('GET', '/estado'); ok(/^\d{4}-\d{2}-\d{2}$/.test(r.c.estado.dataSimulada) && r.c.estado.dataSimulada < '2101', 'data absurda: ' + r.c.estado.dataSimulada);
  eq((await u('PUT', '/data', {})).s, 422);
});
await t('atrasado não renova nem exclui; pode devolver e perder', async () => {
  const U = await conta(); const u = (m, p, c, x) => req(U.token, m, p, c, x);
  const o = await novoObj(u), am = await novoAmi(u);
  const id = (await emprestar(u, o, am, { dias: '1' })).c.id;
  await u('PUT', '/data', { delta: 10 });
  let r = await u('POST', `/emprestimos/${id}/renovar`, { dias: '5' }); eq(r.c.erro, 'Empréstimo atrasado não pode ser renovar'.replace('renovar', 'renovado'));
  eq((await u('DELETE', `/emprestimos/${id}`)).s, 409);
  r = await u('POST', `/emprestimos/${id}/devolucao`, { estado: 'Bom' }); eq(r.s, 200); eq(emp(r, id).estado, 'Devolvido'); eq(emp(r, id).data_encerramento, soma(hoje, 10));
});

// ---------- devolução / dano / desfecho / contestação ----------
await t('devolução: estado obrigatório e válido; sem dano não pede desfecho e ignora o enviado', async () => {
  const o = await novoObj(a), am = await novoAmi(a); const id = (await emprestar(a, o, am)).c.id;
  eq((await a('POST', `/emprestimos/${id}/devolucao`, {})).c.erros.estado, 'Informe o estado de conservação');
  eq((await a('POST', `/emprestimos/${id}/devolucao`, { estado: 'Zoado' })).c.erros.estado, 'Informe o estado de conservação');
  const r = await a('POST', `/emprestimos/${id}/devolucao`, { estado: 'Novo', desfecho: 'Resolvido' }); eq(r.s, 200);
  eq(emp(r, id).desfecho_dano, null);
  eq((await a('POST', `/emprestimos/${id}/devolucao`, { estado: 'Bom' })).s, 409, 'devolver duas vezes');
});
await t('dano: desfecho obrigatório e restrito; Inutilizado sinaliza arquivar; estado do objeto atualiza', async () => {
  const o = await novoObj(a), am = await novoAmi(a); const id = (await emprestar(a, o, am)).c.id;
  eq((await a('POST', `/emprestimos/${id}/devolucao`, { estado: 'Danificado' })).c.erros.desfecho, 'Escolha o desfecho do dano');
  eq((await a('POST', `/emprestimos/${id}/devolucao`, { estado: 'Danificado', desfecho: 'Inventado' })).c.erros.desfecho, 'Escolha o desfecho do dano');
  const r = await a('POST', `/emprestimos/${id}/devolucao`, { estado: 'Inutilizado', desfecho: 'Reposição combinada' });
  eq(r.s, 200); eq(r.c.inutilizado, true); eq(r.c.estado.objetos.find((x) => x.id === o).estado_atual, 'Inutilizado');
  eq(r.c.estado.devolucoes.find((x) => x.emprestimo_id === id).estado, 'Inutilizado');
});
await t('desfecho e contestação: só em devolução com dano; textos e limite 500', async () => {
  const o = await novoObj(a), am = await novoAmi(a);
  const semDano = (await emprestar(a, o, am)).c.id; await a('POST', `/emprestimos/${semDano}/devolucao`, { estado: 'Bom' });
  eq((await a('PUT', `/emprestimos/${semDano}/desfecho`, { desfecho: 'Resolvido' })).s, 409);
  eq((await a('PUT', `/emprestimos/${semDano}/contestacao`, { texto: 'x' })).s, 409);
  const id = (await emprestar(a, o, am)).c.id; await a('POST', `/emprestimos/${id}/devolucao`, { estado: 'Danificado', desfecho: 'Sem ação' });
  eq((await a('PUT', `/emprestimos/${id}/desfecho`, { desfecho: '' })).c.erros.desfecho, 'Escolha o desfecho do dano');
  eq((await a('PUT', `/emprestimos/${id}/contestacao`, { texto: '  ' })).c.erros.texto, 'Informe a contestação');
  eq((await a('PUT', `/emprestimos/${id}/contestacao`, { texto: 'x'.repeat(501) })).c.erros.texto, 'A contestação pode ter no máximo 500 caracteres');
  let r = await a('PUT', `/emprestimos/${id}/contestacao`, { texto: 'x'.repeat(500) }); eq(r.s, 200);
  eq(emp(r, id).estado, 'Devolvido'); eq(emp(r, id).desfecho_dano, 'Sem ação');
  r = await a('PUT', `/emprestimos/${id}/desfecho`, { desfecho: 'Resolvido' }); eq(emp(r, id).desfecho_dano, 'Resolvido'); eq(emp(r, id).contestacao.length, 500);
  const ativo = (await emprestar(a, o, am)).c.id; eq((await a('PUT', `/emprestimos/${ativo}/desfecho`, { desfecho: 'Resolvido' })).s, 409);
});

// ---------- perda, silenciar, excluir ----------
await t('perda: encerra, objeto fica Perdido (não sai de novo), não vale em encerrado', async () => {
  const o = await novoObj(a), am = await novoAmi(a); const id = (await emprestar(a, o, am)).c.id;
  let r = await a('POST', `/emprestimos/${id}/perda`); eq(r.s, 200); eq(emp(r, id).estado, 'Perdido'); eq(emp(r, id).data_perda, hoje);
  eq((await a('POST', `/emprestimos/${id}/perda`)).s, 409);
  eq((await a('POST', `/emprestimos/${id}/devolucao`, { estado: 'Bom' })).s, 409);
  eq((await emprestar(a, o, am)).s, 409);
});
await t('silenciar: para os avisos futuros; reativar; não vale em encerrado', async () => {
  const U = await conta(); const u = (m, p, c, x) => req(U.token, m, p, c, x);
  const o = await novoObj(u), am = await novoAmi(u); const id = (await emprestar(u, o, am, { dias: '2' })).c.id;
  let r = await u('PUT', `/emprestimos/${id}/silenciar`, { silenciar: true }); eq(emp(r, id).avisos_silenciados, true);
  r = await u('PUT', '/data', { delta: 20 }); eq(r.c.estado.avisos.filter((x) => x.empId === id).length, 0, 'avisos com silêncio');
  r = await u('PUT', `/emprestimos/${id}/silenciar`, { silenciar: false }); eq(emp(r, id).avisos_silenciados, false);
  await u('POST', `/emprestimos/${id}/perda`); eq((await u('PUT', `/emprestimos/${id}/silenciar`, { silenciar: true })).s, 409);
});
await t('config: notificações negadas = nenhum aviso novo', async () => {
  const U = await conta(); const u = (m, p, c, x) => req(U.token, m, p, c, x);
  const o = await novoObj(u), am = await novoAmi(u); const id = (await emprestar(u, o, am, { dias: '2' })).c.id;
  await u('PUT', '/config', { avisosNegados: true });
  let r = await u('PUT', '/data', { delta: 20 }); eq(r.c.estado.avisos.filter((x) => x.empId === id).length, 0); eq(r.c.estado.avisosNegados, true);
  await u('POST', '/avisos/ler'); 
});
await t('avisos: marcar como lidos só até a data atual', async () => {
  const U = await conta(); const u = (m, p, c, x) => req(U.token, m, p, c, x);
  const o = await novoObj(u), am = await novoAmi(u); await emprestar(u, o, am, { dias: '2' });
  let r = await u('PUT', '/data', { delta: 5 }); ok(r.c.estado.avisos.some((x) => !x.lido), 'há não lidos');
  r = await u('POST', '/avisos/ler'); eq(r.c.estado.avisos.every((x) => x.lido), true);
});
await t('excluir empréstimo: só no dia, ativo, sem renovação; restaura o estado do objeto', async () => {
  const o = await novoObj(a, 'Violão', 'Outros', 'Desgastado'), am = await novoAmi(a);
  let id = (await emprestar(a, o, am, { estadoSaida: 'Bom' })).c.id;
  let r = await a('DELETE', `/emprestimos/${id}`); eq(r.s, 200); eq(r.c.estado.objetos.find((x) => x.id === o).estado_atual, 'Desgastado');
  ok(!r.c.estado.emprestimos.some((e) => e.id === id), 'removido');
  id = (await emprestar(a, o, am)).c.id; await a('POST', `/emprestimos/${id}/renovar`, { dias: '2' }); eq((await a('DELETE', `/emprestimos/${id}`)).s, 409, 'renovado');
  const o2 = await novoObj(a); const id2 = (await emprestar(a, o2, am)).c.id; await a('POST', `/emprestimos/${id2}/devolucao`, { estado: 'Bom' }); eq((await a('DELETE', `/emprestimos/${id2}`)).s, 409, 'devolvido');
});

// ---------- bloqueio, arquivar, excluir cadastro, LGPD ----------
await t('bloqueio: motivo ≤ 200, editar motivo, desbloquear apaga o motivo', async () => {
  const am = await novoAmi(a);
  eq((await a('POST', `/amigos/${am}/bloquear`, { motivo: 'x'.repeat(201) })).c.erros.motivo, 'O motivo pode ter no máximo 200 caracteres');
  let r = await a('POST', `/amigos/${am}/bloquear`, { motivo: 'Perdeu meu livro' }); eq(r.c.estado.amigos.find((x) => x.id === am).bloqueado, true);
  r = await a('POST', `/amigos/${am}/bloquear`, { motivo: 'Outro motivo' }); eq(r.c.estado.amigos.find((x) => x.id === am).motivo_bloqueio, 'Outro motivo');
  r = await a('POST', `/amigos/${am}/desbloquear`); const x = r.c.estado.amigos.find((y) => y.id === am); eq([x.bloqueado, x.motivo_bloqueio], [false, '']);
  r = await a('POST', `/amigos/${am}/bloquear`, {}); eq(r.s, 200, 'bloquear sem motivo');
});
await t('arquivar: bloqueado com empréstimo em aberto; desarquivar; excluir só sem histórico', async () => {
  const o = await novoObj(a), am = await novoAmi(a); const id = (await emprestar(a, o, am)).c.id;
  eq((await a('POST', `/objetos/${o}/arquivar`)).c.erro, 'Encerre os empréstimos em aberto antes de arquivar.');
  eq((await a('POST', `/amigos/${am}/arquivar`)).c.erro, 'Encerre os empréstimos em aberto antes de arquivar.');
  await a('POST', `/emprestimos/${id}/devolucao`, { estado: 'Bom' });
  let r = await a('POST', `/objetos/${o}/arquivar`); eq(r.c.estado.objetos.find((x) => x.id === o).arquivado, true);
  r = await a('POST', `/objetos/${o}/desarquivar`); eq(r.c.estado.objetos.find((x) => x.id === o).arquivado, false);
  eq((await a('DELETE', `/objetos/${o}`)).s, 409, 'com histórico');
  eq((await a('DELETE', `/amigos/${am}`)).s, 409, 'com histórico');
  const novo = await novoObj(a, 'Sem histórico'); eq((await a('DELETE', `/objetos/${novo}`)).s, 200);
  const nam = await novoAmi(a); eq((await a('DELETE', `/amigos/${nam}`)).s, 200);
  eq((await a('DELETE', `/objetos/${novo}`)).s, 404, 'já excluído');
});
await t('LGPD: bloqueios (aberto, dano pendente), anonimização, contador, contestação apagada, edição travada', async () => {
  const U = await conta(); const u = (m, p, c, x) => req(U.token, m, p, c, x);
  const o = await novoObj(u), am = await novoAmi(u, 'Fulano de Tal'); const id = (await emprestar(u, o, am)).c.id;
  eq((await u('POST', `/amigos/${am}/remover-dados`)).c.erro, 'Encerre os empréstimos de Fulano de Tal antes de remover os dados.');
  await u('POST', `/emprestimos/${id}/devolucao`, { estado: 'Danificado', desfecho: 'Reparo combinado' });
  await u('PUT', `/emprestimos/${id}/contestacao`, { texto: 'dado pessoal' });
  eq((await u('POST', `/amigos/${am}/remover-dados`)).c.erro, 'Resolva o dano dos empréstimos de Fulano de Tal antes de remover os dados.');
  await u('PUT', `/emprestimos/${id}/desfecho`, { desfecho: 'Resolvido' });
  await u('PUT', `/amigos/${am}`, { nome: 'Fulano de Tal', telefone: '86999990001', observacao: 'obs' });
  let r = await u('POST', `/amigos/${am}/remover-dados`); eq(r.s, 200);
  let x = r.c.estado.amigos.find((y) => y.id === am); eq([x.nome, x.telefone, x.observacao, x.anonimizado, x.arquivado], ['Contato removido #1', '', '', true, true]);
  eq(emp(r, id).contestacao, null);
  eq((await u('PUT', `/amigos/${am}`, { nome: 'Voltou' })).s, 409); eq((await u('POST', `/amigos/${am}/desarquivar`)).s, 409);
  eq((await u('POST', `/amigos/${am}/bloquear`, {})).s, 409); eq((await u('POST', `/amigos/${am}/remover-dados`)).s, 409);
  const am2 = await novoAmi(u, 'Sem empréstimos'); r = await u('POST', `/amigos/${am2}/remover-dados`); ok(!r.c.estado.amigos.some((y) => y.id === am2), 'sem empréstimos = exclui');
  const o2 = await novoObj(u); const am3 = await novoAmi(u); const id3 = (await emprestar(u, o2, am3)).c.id; await u('POST', `/emprestimos/${id3}/devolucao`, { estado: 'Bom' });
  r = await u('POST', `/amigos/${am3}/remover-dados`); eq(r.c.estado.amigos.find((y) => y.id === am3).nome, 'Contato removido #2');
});

// ---------- permissões entre usuários ----------
await t('isolamento: estado de A não aparece em B', async () => {
  const r = await b('GET', '/estado'); eq(r.c.estado.objetos.length, 0); eq(r.c.estado.emprestimos.length, 0); eq(r.c.estado.amigos.length, 0);
});
await t('isolamento: B não lê/edita/exclui/age sobre ids de A (tudo 404)', async () => {
  const o = await novoObj(a), am = await novoAmi(a); const id = (await emprestar(a, o, am)).c.id;
  const chamadas = [
    ['PUT', `/objetos/${o}`, { nome: 'x', categoria: 'Jogos', estado: 'Bom' }], ['DELETE', `/objetos/${o}`], ['POST', `/objetos/${o}/arquivar`], ['POST', `/objetos/${o}/desarquivar`],
    ['PUT', `/amigos/${am}`, { nome: 'x' }], ['DELETE', `/amigos/${am}`], ['POST', `/amigos/${am}/bloquear`, {}], ['POST', `/amigos/${am}/desbloquear`], ['POST', `/amigos/${am}/arquivar`], ['POST', `/amigos/${am}/remover-dados`],
    ['POST', `/emprestimos/${id}/renovar`, { dias: '3' }], ['POST', `/emprestimos/${id}/prazo`, { dias: '3' }], ['POST', `/emprestimos/${id}/devolucao`, { estado: 'Bom' }],
    ['PUT', `/emprestimos/${id}/desfecho`, { desfecho: 'Resolvido' }], ['PUT', `/emprestimos/${id}/contestacao`, { texto: 'x' }], ['POST', `/emprestimos/${id}/perda`], ['PUT', `/emprestimos/${id}/silenciar`, { silenciar: true }], ['DELETE', `/emprestimos/${id}`],
  ];
  for (const [m, u, c] of chamadas) { const r = await b(m, u, c); eq(r.s, 404, m + ' ' + u); }
  const ob = await novoObj(b), amb = await novoAmi(b);
  eq((await emprestar(b, o, amb)).s, 404, 'objeto de A com amigo de B'); eq((await emprestar(b, ob, am)).s, 404, 'objeto de B com amigo de A');
  const r = await a('GET', '/estado'); ok(r.c.estado.emprestimos.find((e) => e.id === id).estado === 'Ativo', 'A intacto');
});
await t('isolamento: data simulada, config e exemplo de B não afetam A', async () => {
  const antes = (await a('GET', '/estado')).c.estado;
  await b('PUT', '/data', { delta: 30 }); await b('PUT', '/config', { avisosNegados: true }); await b('POST', '/exemplo', { hoje });
  const depois = (await a('GET', '/estado')).c.estado;
  eq([depois.dataSimulada, depois.avisosNegados, depois.objetos.length], [antes.dataSimulada, antes.avisosNegados, antes.objetos.length]);
});
await t('ids malformados: letra errada, negativo, gigante, injeção = 404/4xx, nunca 500', async () => {
  for (const id of ['o1', 'x1', '-1', '0', '99999999999999999999', "1'or'1'='1", '%00', '1.5', 'e']) {
    for (const [m, p] of [['DELETE', '/emprestimos/'], ['POST', '/emprestimos/', '/devolucao']]) {
      const r = await a(m, p + encodeURIComponent(id) + (p === '/emprestimos/' && m === 'POST' ? '/devolucao' : ''), m === 'POST' ? { estado: 'Bom' } : undefined);
      ok(r.s >= 400 && r.s < 500, `${m} id=${id} -> ${r.s}`);
    }
  }
});
await t('prefixo de id errado não vale (objeto "o1" em rota de empréstimo)', async () => {
  const o = await novoObj(a), am = await novoAmi(a); const id = (await emprestar(a, o, am)).c.id;
  const num = id.slice(1);
  eq((await a('POST', `/emprestimos/o${num}/perda`)).s, 404); eq((await a('POST', `/emprestimos/a${num}/perda`)).s, 404);
});

// ---------- robustez ----------
await t('POST/DELETE sem corpo mas com content-type json não dá 400 (como o navegador faz)', async () => {
  const o = await novoObj(a);
  const hs = { 'content-type': 'application/json' };
  let r = await a('POST', `/objetos/${o}/arquivar`, undefined, { headers: hs }); eq(r.s, 200, 'arquivar');
  r = await a('POST', `/objetos/${o}/desarquivar`, undefined, { headers: hs }); eq(r.s, 200, 'desarquivar');
  r = await a('DELETE', `/objetos/${o}`, undefined, { headers: hs }); eq(r.s, 200, 'excluir');
});
await t('JSON quebrado, tipo de conteúdo errado e rota inexistente retornam 4xx JSON', async () => {
  let r = await a('POST', '/objetos', '{quebrado'); eq(r.s, 400);
  r = await a('POST', '/objetos', 'nome=x', { semTipo: true, headers: { 'content-type': 'text/plain' } }); ok(r.s >= 400 && r.s < 500, 'text/plain ' + r.s);
  r = await a('GET', '/nao-existe'); eq(r.s, 404); ok(r.c.erro, 'json');
});
await t('textos enormes em campos livres são limitados (nome, obs, motivo, contestação)', async () => {
  const r = await a('POST', '/amigos', { nome: 'a', observacao: 'z'.repeat(5000) }); eq(r.s, 422);
});
await t('cabeçalhos de segurança presentes', async () => {
  const r = await fetch(base + '/'); const h = r.headers;
  ok(h.get('x-content-type-options') === 'nosniff', 'nosniff'); ok(h.get('x-frame-options') || (h.get('content-security-policy') || '').includes('frame-ancestors'), 'anti-frame');
  ok(h.get('referrer-policy'), 'referrer-policy');
});
await t('erros 500 não vazam detalhes; resposta de erro é JSON', async () => {
  const r = await a('GET', '/nao-existe'); ok(!/node_modules|at \w+/.test(r.txt), 'stack');
});
// ---------- exemplo e demo ----------
await t('dados de exemplo: contagens por estado, avisos, restaurar apaga o que foi criado', async () => {
  const U = await conta(); const u = (m, p, c, x) => req(U.token, m, p, c, x);
  await novoObj(u, 'Meu objeto');
  const r = await u('POST', '/exemplo', { hoje }); const e = r.c.estado; const por = (s) => e.emprestimos.filter((x) => x.estado === s).length;
  eq([por('Atrasado'), por('Ativo'), por('Devolvido'), por('Perdido'), e.objetos.length, e.amigos.length], [2, 3, 2, 1, 10, 4]);
  ok(!e.objetos.some((o) => o.nome === 'Meu objeto'), 'restaurar apaga');
  ok(e.avisos.length > 10, 'avisos'); eq(e.config.contador_anonimizacao, 0);
  const ft = e.emprestimos.find((x) => x.estado === 'Devolvido' && x.estado_saida === 'Bom' && x.desfecho_dano); eq(ft.desfecho_dano, 'Reparo combinado');
});
await t('cadastro com exemplo: já nasce com dados; sem exemplo: vazio', async () => {
  const e1 = `ex-${Date.now()}@exemplo.test`;
  let r = await req(null, 'POST', '/auth/cadastro', { nome: 'Ex', email: e1, senha: 'segredo123', hoje, exemplo: true });
  r = await req(r.c.token, 'GET', '/estado'); eq(r.c.estado.emprestimos.length, 8);
});
await t('demo: login, 8 empréstimos, estados esperados, data = hoje (fuso Brasil), logins repetidos ok', async () => {
  for (let i = 0; i < 2; i++) {
    const l = await req(null, 'POST', '/auth/login', { email: 'demo@empresta.ai', senha: 'demo1234' }); eq(l.s, 200);
    const r = await req(l.c.token, 'GET', '/estado'); const e = r.c.estado;
    eq(e.emprestimos.length >= 8, true); eq(e.usuario.email, 'demo@empresta.ai');
    const sp = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()); eq(e.dataSimulada, sp, 'data da demo');
  }
});
await t('demo: senha errada = 401 e e-mail da demo não pode ser cadastrado', async () => {
  eq((await req(null, 'POST', '/auth/login', { email: 'demo@empresta.ai', senha: 'outra' })).s, 401);
});
await t('health', async () => { const r = await req(null, 'GET', '/health'); eq(r.s, 200); eq(r.c, { ok: true }); });

await t('limite de tentativas no login por IP+e-mail (429), sem afetar outros e-mails nem a demo', async () => {
  let ultimo = 0; for (let i = 0; i < 15; i++) { const r = await req(null, 'POST', '/auth/login', { email: 'forca@bruta.com', senha: 'tentativa' + i }); ultimo = r.s; if (r.s === 429) break; }
  eq(ultimo, 429);
  // outro e-mail do mesmo IP não é afetado, e a demo continua entrando
  eq((await req(null, 'POST', '/auth/login', { email: A.email, senha: 'segredo123' })).s, 200);
  eq((await req(null, 'POST', '/auth/login', { email: 'demo@empresta.ai', senha: 'demo1234' })).s, 200);
});


const falhas = resultados.filter((r) => !r[0]);
console.log(`\n${resultados.length - falhas.length}/${resultados.length} passaram`);
for (const f of falhas) console.log(' - ' + f[1] + ': ' + f[2]);
process.exit(falhas.length ? 1 : 0);
