// Teste de fumaça em produção: node scripts/smoke.mjs https://empresta-ai-e2l0.onrender.com
// Cria uma conta descartável (smoke-...@exemplo.test) e percorre o fluxo principal pela API.
const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
let token = '';
const passos = [];
async function chamar(metodo, url, corpo) {
  const r = await fetch(base + '/api' + url, { method: metodo, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  return { status: r.status, corpo: await r.json().catch(() => ({})) };
}
function conferir(nome, cond, detalhe = '') { passos.push([cond, nome]); console.log((cond ? 'OK   ' : 'FALHA') + ' ' + nome + (cond ? '' : ' ' + detalhe)); }
const hoje = new Date().toISOString().slice(0, 10);
const email = `smoke-${Date.now()}@exemplo.test`;

let r = await chamar('GET', '/health'); conferir('health', r.status === 200);
r = await chamar('GET', '/estado'); conferir('rota protegida sem token = 401', r.status === 401);
r = await chamar('POST', '/auth/cadastro', { nome: 'Smoke', email, senha: 'segredo123', hoje }); conferir('cadastro', r.status === 201); token = r.corpo.token;
r = await chamar('POST', '/auth/cadastro', { nome: 'Smoke', email, senha: 'segredo123' }); conferir('e-mail repetido = 409', r.status === 409);
r = await chamar('POST', '/auth/login', { email, senha: 'errada123' }); conferir('senha errada = 401', r.status === 401);
r = await chamar('POST', '/auth/login', { email, senha: 'segredo123' }); conferir('login', r.status === 200); token = r.corpo.token;
r = await chamar('POST', '/objetos', { nome: 'Furadeira', categoria: 'Ferramentas', estado: 'Bom' }); conferir('criar objeto', r.status === 200); const obj = r.corpo.id;
r = await chamar('POST', '/amigos', { nome: 'Carla', telefone: '(86) 99999-0001' }); conferir('criar amigo', r.status === 200); const ami = r.corpo.id;
r = await chamar('POST', '/emprestimos', { objetoId: obj, amigoId: ami, saida: hoje, modo: 'Em dias', dias: '7', estadoSaida: 'Bom' }); conferir('emprestar', r.status === 200); const emp = r.corpo.id;
r = await chamar('POST', '/emprestimos', { objetoId: obj, amigoId: ami, saida: hoje, modo: 'Sem prazo', estadoSaida: 'Bom' }); conferir('mesmo objeto não sai duas vezes = 409', r.status === 409);
r = await chamar('POST', `/emprestimos/${emp}/renovar`, { dias: '3' }); conferir('renovar', r.status === 200);
r = await chamar('POST', `/emprestimos/${emp}/renovar`, { dias: '3' }); conferir('segunda renovação = 409', r.status === 409);
r = await chamar('POST', `/emprestimos/${emp}/devolucao`, { estado: 'Danificado' }); conferir('dano sem desfecho = 422', r.status === 422 && r.corpo.erros?.desfecho === 'Escolha o desfecho do dano');
r = await chamar('POST', `/emprestimos/${emp}/devolucao`, { estado: 'Danificado', desfecho: 'Reparo combinado' }); conferir('devolver com dano', r.status === 200);
const e = r.corpo.estado?.emprestimos?.find((x) => x.id === emp);
conferir('empréstimo Devolvido com desfecho', e?.estado === 'Devolvido' && e.desfecho_dano === 'Reparo combinado');
conferir('objeto ficou Danificado', r.corpo.estado?.objetos?.[0]?.estado_atual === 'Danificado');
r = await chamar('PUT', `/emprestimos/${emp}/contestacao`, { texto: 'Já estava assim' }); conferir('contestação', r.status === 200);
r = await chamar('PUT', '/data', { delta: 30 }); conferir('avançar data simulada', r.status === 200);
r = await chamar('POST', '/exemplo', { hoje }); conferir('dados de exemplo', r.status === 200 && r.corpo.estado.emprestimos.length === 8);
r = await chamar('POST', '/auth/login', { email: 'demo@empresta.ai', senha: 'demo1234' }); conferir('login da conta demo', r.status === 200);
const falhas = passos.filter((p) => !p[0]).length;
console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTudo certo (' + passos.length + ' conferências)');
process.exit(falhas ? 1 : 0);
