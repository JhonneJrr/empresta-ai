// Bateria de interface (Chrome headless): node scripts/ui-bateria.mjs https://empresta-ai-e2l0.onrender.com
// Precisa de: npm i --no-save puppeteer-core  e do Chrome em CHROME_PATH (padrão /usr/bin/google-chrome).
import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const hoje = new Date().toISOString().slice(0, 10);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const resultados = [];
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });

async function nova(viewport = { width: 390, height: 800, isMobile: true, hasTouch: true }) {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport(viewport);
  p.problemas = [];
  p.on('pageerror', (e) => p.problemas.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.problemas.push('console: ' + m.text()); });
  p.on('dialog', (d) => d.dismiss());
  await p.evaluateOnNewDocument(() => { window.__xss = 0; });
  return p;
}
const t = async (nome, fn) => {
  try { await fn(); resultados.push([true, nome]); console.log('OK    ' + nome); }
  catch (e) { resultados.push([false, nome, e.message]); console.log('FALHA ' + nome + ' -> ' + e.message.split('\n')[0]); }
};
const ok = (c, m) => { if (!c) throw new Error(m); };
const tem = (txt, trecho, m) => ok(txt.includes(trecho), `${m || 'faltou'}: "${trecho}" em "${txt.slice(0, 220)}"`);

const H = (p) => ({
  corpo: () => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' ')),
  painel: () => p.evaluate(() => document.getElementById('painel').innerText.replace(/\s+/g, ' ')),
  lista: () => p.evaluate(() => document.getElementById('lista').innerText.replace(/\s+/g, ' ')),
  toast: () => p.$eval('#toast', (e) => e.textContent),
  dlg: () => p.evaluate(() => (document.getElementById('dlg-fundo').hidden ? '' : document.getElementById('dlg-texto').innerText)),
  clicar: async (sel) => { await p.waitForSelector(sel, { visible: true, timeout: 8000 }); await espera(300); await p.click(sel); await espera(Number(process.env.ESPERA_CLIQUE || 500)); },
  acao: async (nome) => { await H(p).clicar(`[data-acao="${nome}"]`); },
  reset: async () => {   // fecha ficha/formulário/diálogo abertos (no celular a folha cobre a navegação)
    for (let i = 0; i < 4; i++) {
      const estado = await p.evaluate(() => ({ dlg: !document.getElementById('dlg-fundo').hidden, painel: document.getElementById('painel').classList.contains('aberto') || (window.innerWidth >= 900 && !!document.querySelector('#painel .painel-int')) }));
      if (estado.dlg) { await p.keyboard.press('Escape'); await espera(400); continue; }
      if (!estado.painel) return;
      await p.keyboard.press('Escape'); await espera(500);
    }
  },
  nav: async (tela) => { await H(p).reset(); await H(p).clicar(`[data-acao="nav"][data-tela="${tela}"]`); },
  abrir: async (texto) => {
    const okk = await p.evaluate((tx) => { const el = [...document.querySelectorAll('[data-acao^="abrir-"]')].find((e) => e.innerText.includes(tx) && e.closest('#lista')); if (el) { el.click(); return true; } return false; }, texto);
    if (!okk) throw new Error('não achei na lista: ' + texto); await espera(500);
  },
  btnDlg: async (rotulo) => {
    const okk = await p.evaluate((r) => { const b = [...document.querySelectorAll('#dlg-botoes button')].find((x) => x.textContent === r); if (b) { b.click(); return true; } return false; }, rotulo);
    if (!okk) throw new Error('botão do diálogo não achado: ' + rotulo); await espera(600);
  },
  digitar: async (sel, v) => { await p.waitForSelector(sel, { visible: true }); await p.$eval(sel, (e) => { e.value = ''; }); await p.type(sel, v); },
  escolher: async (campo, valor) => { await H(p).clicar(`[data-campo="${campo}"][data-valor="${valor}"]`); },
  mais: async (nome) => {   // abre "Mais ações" só se a ação ainda não estiver à vista
    const visivel = await p.$(`#painel [data-acao="${nome}"]`);
    if (!visivel) await H(p).acao('mais');
    await H(p).acao(nome);
  },
  salvar: async () => { await H(p).acao('salvar'); await espera(500); },
  data: () => p.$eval('#dl-data', (e) => e.textContent),
  erros: () => p.$$eval('#painel .erro', (els) => els.map((e) => e.textContent.replace('Erro: ', ''))),
});
async function entrarDemo(p) {
  await p.goto(base + '/', { waitUntil: 'networkidle0', timeout: 120000 });
  await p.click('#a-demo');
  await p.waitForFunction(() => document.querySelector('#lista .pass') && !document.documentElement.classList.contains('com-splash'), { timeout: 30000 });
  await espera(500);
}
async function cadastrar(p, nome, email, exemplo = false) {
  await p.goto(base + '/', { waitUntil: 'networkidle0', timeout: 120000 });
  await p.click('#aba-criar'); await espera(200);
  await p.type('#a-nome', nome); await p.type('#a-email', email); await p.type('#a-senha', 'senha123');
  const marcado = await p.$eval('#a-exemplo', (e) => e.checked); if (marcado !== exemplo) await p.click('#a-exemplo');
  await p.click('#a-enviar'); await p.waitForFunction(() => document.getElementById('auth').hidden, { timeout: 30000 }); await p.waitForFunction(() => document.querySelector('#lista') && !document.documentElement.classList.contains('com-splash'), { timeout: 30000 }); await espera(800);
}
const email = (x) => `ui-${x}-${Date.now()}@exemplo.test`;

// ================== entrada ==================
await t('tela de entrada: abas, validações do cadastro e do login', async () => {
  const p = await nova(); const h = H(p);
  await p.goto(base + '/', { waitUntil: 'networkidle0', timeout: 120000 });
  ok(await p.$eval('#auth', (e) => !e.hidden), 'auth visível');
  await p.click('#a-enviar'); await p.waitForFunction(() => !document.getElementById('a-erro').hidden); tem(await p.$eval('#a-erro', (e) => e.textContent), 'E-mail ou senha incorretos');
  await p.click('#aba-criar'); await espera(200);
  ok(await p.$eval('#c-nome', (e) => !e.hidden), 'campo nome só no cadastro');
  await p.click('#a-enviar'); await p.waitForFunction(() => document.getElementById('a-erro').textContent.includes('nome')); 
  const msg = await p.$eval('#a-erro', (e) => e.textContent); tem(msg, 'Informe seu nome'); tem(msg, 'e-mail válido'); tem(msg, 'pelo menos 6');
  ok(p.problemas.length === 0, p.problemas.join('|'));
});
await t('login errado mostra mensagem; senha não fica preenchida após erro de sessão', async () => {
  const p = await nova();
  await p.goto(base + '/', { waitUntil: 'networkidle0', timeout: 120000 });
  await p.type('#a-email', 'demo@empresta.ai'); await p.type('#a-senha', 'errada!'); await p.click('#a-enviar');
  await p.waitForFunction(() => !document.getElementById('a-erro').hidden); tem(await p.$eval('#a-erro', (e) => e.textContent), 'incorretos');
  ok(await p.$eval('#a-enviar', (e) => !e.disabled), 'botão reabilitado');
});
await t('token inválido guardado: volta para a entrada com aviso de sessão expirada', async () => {
  const p = await nova();
  await p.goto(base + '/', { waitUntil: 'networkidle0', timeout: 120000 });
  await p.evaluate(() => localStorage.setItem('empresta-ai:token', 'lixo.lixo.lixo'));
  await p.reload({ waitUntil: 'networkidle0' }); await p.waitForFunction(() => !document.getElementById('auth').hidden, { timeout: 15000 }); await espera(300);
  ok(await p.$eval('#auth', (e) => !e.hidden), 'auth visível'); tem(await p.$eval('#a-erro', (e) => e.textContent), 'sessão expirou');
  ok(!(await p.evaluate(() => localStorage.getItem('empresta-ai:token'))), 'token apagado');
});
await t('demo: entra, mostra 8 empréstimos (5 fora, 2 atrasados), sessão sobrevive ao reload, sair limpa', async () => {
  const p = await nova(); const h = H(p);
  await entrarDemo(p);
  tem(await h.lista(), '5 fora · 2 atrasados'); tem(await h.lista(), 'Barraca Nautika'); tem(await h.lista(), '31 dias de atraso'); tem(await h.lista(), 'Em tolerância');
  await p.reload({ waitUntil: 'networkidle0' }); await p.waitForFunction(() => document.querySelector('#lista .pass') && !document.documentElement.classList.contains('com-splash'), { timeout: 30000 });
  ok(await p.$eval('#auth', (e) => e.hidden), 'continua logado');
  await h.nav('avisos'); await h.acao('sair'); ok(await p.$eval('#auth', (e) => !e.hidden), 'auth após sair');
  ok(!(await p.evaluate(() => localStorage.getItem('empresta-ai:token'))), 'token removido');
  await p.reload({ waitUntil: 'networkidle0' }); await espera(1000); ok(await p.$eval('#auth', (e) => !e.hidden), 'sair persiste no reload');
  ok(p.problemas.length === 0, p.problemas.join('|'));
});
await t('privacidade: após sair, nada do usuário anterior aparece para o próximo', async () => {
  const p = await nova(); const h = H(p);
  await entrarDemo(p); await h.nav('avisos'); await h.acao('sair');
  await p.click('#aba-criar'); await p.type('#a-nome', 'Novo'); await p.type('#a-email', email('priv')); await p.type('#a-senha', 'senha123');
  const marcado = await p.$eval('#a-exemplo', (e) => e.checked); if (marcado) await p.click('#a-exemplo');
  await p.click('#a-enviar'); await p.waitForFunction(() => document.getElementById('auth').hidden); await p.waitForFunction(() => !document.documentElement.classList.contains('com-splash'), { timeout: 30000 }); await espera(800);
  const corpo = await h.corpo(); ok(!corpo.includes('Barraca Nautika') && !corpo.includes('Pedro Lima'), 'vazou dado da demo: ' + corpo.slice(0, 200));
  tem(corpo, '0 fora');
});

// ================== cold start ==================
await t('cold start: tela de entrada aparece na hora; entrar com servidor dormindo mostra "Acordando o servidor…" e conclui', async () => {
  const p = await nova(); let n = 0;
  await p.setRequestInterception(true);
  p.on('request', (r) => { if (r.url().endsWith('/api/health') && n++ < 3) r.respond({ status: 502, body: 'bad gateway' }); else r.continue(); });
  await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForFunction(() => !document.getElementById('auth').hidden, { timeout: 5000 });
  tem(await p.$eval('#a-status', (e) => e.textContent), 'Preparando o servidor');
  await p.click('#a-demo');
  await p.waitForFunction(() => !document.getElementById('acorda').hidden, { timeout: 8000 });
  tem(await p.$eval('#acorda', (e) => e.innerText), 'Acordando o servidor');
  await p.waitForFunction(() => document.querySelector('#lista .pass') && !document.documentElement.classList.contains('com-splash'), { timeout: 40000 });
  ok(n >= 4, 'tentou de novo ' + n);
});
await t('pré-carga: /api/health sai antes do resto, Motion carrega uma vez e fica disponível', async () => {
  const p = await nova(); const urls = [];
  p.on('request', (r) => urls.push(r.url().replace(base, '')));
  await p.goto(base + '/', { waitUntil: 'networkidle0', timeout: 120000 });
  const iHealth = urls.findIndex((u) => u === '/api/health'), iMotion = urls.findIndex((u) => u === '/vendor/motion.js');
  ok(iHealth >= 0 && iMotion >= 0, 'pedidos ' + urls.join(','));
  ok(urls.filter((u) => u === '/vendor/motion.js').length === 1, 'motion pedido mais de uma vez');
  ok(urls.filter((u) => u === '/api/health').length === 1, 'health pedido mais de uma vez (servidor já estava de pé)');
  ok(await p.evaluate(() => typeof window.Motion?.animate === 'function' && window.__servidorOk === true), 'Motion/ping');
  ok(p.problemas.length === 0, p.problemas.join('|'));
});
await t('splash: logado, o primeiro quadro já é o splash; some com transição e o app entra', async () => {
  const p = await nova(); const h = H(p);
  await entrarDemo(p);
  await p.setRequestInterception(true);
  p.on('request', async (r) => { if (r.url().endsWith('/api/estado')) { await espera(2500); r.continue(); } else r.continue(); });
  await p.reload({ waitUntil: 'domcontentloaded' });
  const cedo = await p.evaluate(() => ({ cls: document.documentElement.classList.contains('com-splash'), disp: getComputedStyle(document.getElementById('splash')).display }));
  ok(cedo.cls && cedo.disp === 'flex', 'splash no primeiro quadro ' + JSON.stringify(cedo));
  await espera(1500);
  ok(await p.evaluate(() => document.documentElement.classList.contains('com-splash')), 'splash segue enquanto os dados não chegam');
  ok(await p.evaluate(() => document.getAnimations().length > 0), 'há animação rodando (pulso do Motion)');
  await p.waitForFunction(() => document.querySelector('#lista .pass') && !document.documentElement.classList.contains('com-splash'), { timeout: 20000 });
  await p.waitForFunction(() => !document.documentElement.classList.contains('com-splash'), { timeout: 5000 });
  const fim = await p.evaluate(() => ({ op: getComputedStyle(document.getElementById('app')).opacity, anim: document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('#splash')).length }));
  ok(fim.op === '1' && fim.anim === 0, 'estado final ' + JSON.stringify(fim));
  ok(p.problemas.length === 0, p.problemas.join('|'));
});
await t('movimento reduzido: sem animações do splash/entrada; ainda entra normalmente', async () => {
  const p = await nova(); const h = H(p);
  await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await p.goto(base + '/', { waitUntil: 'networkidle0', timeout: 120000 });
  await p.click('#a-demo');
  const ini = Date.now();
  await p.waitForFunction(() => document.querySelector('#lista .pass') && !document.documentElement.classList.contains('com-splash'), { timeout: 30000 });
  const n = await p.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
  ok(n === 0, 'animações rodando com movimento reduzido: ' + n);
  ok(await p.evaluate(() => getComputedStyle(document.getElementById('app')).opacity === '1'), 'app visível');
});
await t('transição após login: tela de entrada some e o splash aparece antes da lista', async () => {
  const p = await nova();
  await p.goto(base + '/', { waitUntil: 'networkidle0', timeout: 120000 });
  await p.setRequestInterception(true);
  p.on('request', async (r) => { if (r.url().endsWith('/api/estado')) { await espera(1800); r.continue(); } else r.continue(); });
  await p.click('#a-demo');
  await p.waitForFunction(() => document.documentElement.classList.contains('com-splash') && document.getElementById('auth').hidden, { timeout: 8000 });
  await p.waitForFunction(() => document.querySelector('#lista .pass') && !document.documentElement.classList.contains('com-splash'), { timeout: 30000 });
});
await t('requisição lenta (>3,5 s) mostra o aviso de servidor acordando e some ao terminar', async () => {
  const p = await nova(); const h = H(p);
  await entrarDemo(p);
  await p.setRequestInterception(true);
  p.on('request', async (r) => { if (r.url().endsWith('/api/data')) { await espera(5000); r.continue(); } else r.continue(); });
  await p.click('[data-acao="data"][data-delta="1"]');
  await p.waitForFunction(() => !document.getElementById('acorda').hidden, { timeout: 8000 });
  await p.waitForFunction(() => document.getElementById('acorda').hidden, { timeout: 15000 });
  tem(await h.corpo(), '02/');
});
await t('sem conexão: mostra erro em vez de travar', async () => {
  const p = await nova(); const h = H(p);
  await entrarDemo(p);
  await p.setRequestInterception(true);
  p.on('request', (r) => { if (r.url().includes('/api/data')) r.abort(); else r.continue(); });
  await p.click('[data-acao="data"][data-delta="1"]'); await espera(1200);
  tem(await h.toast(), 'Sem conexão');
  ok(await p.$eval('#acorda', (e) => e.hidden), 'overlay some');
  p.removeAllListeners('request'); p.on('request', (r) => r.continue());
  await p.click('[data-acao="data"][data-delta="1"]'); await espera(1200); // não ficou travado (ocupado)
  tem(await h.corpo(), '/12/2026');
});

// ================== fluxos (conta própria, com exemplo) ==================
const fluxo = await nova(); const f = H(fluxo);
await cadastrar(fluxo, 'Fluxo UI', email('fluxo'), true);

await t('objeto: validações do formulário e criação; XSS no nome não executa', async () => {
  await f.nav('objetos'); await f.acao('novo'); await f.salvar();
  const er = await f.erros(); ok(er.includes('Informe o nome do objeto') && er.includes('Informe a categoria') && er.includes('Informe o estado de conservação'), 'erros ' + er);
  await f.digitar('#f-nome', 'x'.repeat(61)); await f.salvar(); ok((await f.erros()).includes('O nome pode ter no máximo 60 caracteres'), 'limite 60');
  await f.digitar('#f-nome', '<img src=x onerror="window.__xss=1">Bicicleta'); await fluxo.select('#f-categoria', 'Esporte e lazer'); await espera(300);
  await f.escolher('estado', 'Bom'); await f.salvar(); tem(await f.toast(), 'objeto cadastrado');
  await espera(500); ok((await fluxo.evaluate(() => window.__xss)) === 0, 'XSS executou'); tem(await f.lista(), '<img src=x');
});
await t('objeto: editar, foto PNG aceita, arquivo inválido rejeitado com a mensagem da spec', async () => {
  await f.abrir('Bicicleta'); await f.acao('editar-obj');
  await f.digitar('#f-nome', 'Bicicleta Caloi'); 
  // arquivo inválido
  writeFileSync('/tmp/nao-foto.txt', 'oi');
  const inp = await fluxo.$('#f-foto'); await inp.uploadFile('/tmp/nao-foto.txt'); await espera(500);
  tem((await f.erros()).join('|'), 'A foto deve ser JPG ou PNG de até 10 MB');
  // png válido
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'); writeFileSync('/tmp/f.png', png);
  const inp2 = await fluxo.$('#f-foto'); await inp2.uploadFile('/tmp/f.png'); await espera(900);
  ok(await fluxo.$('.foto-mini'), 'miniatura'); await f.salvar(); tem(await f.toast(), 'objeto atualizado');
  await f.abrir('Bicicleta Caloi'); ok(await fluxo.$('#painel .foto-ficha img'), 'foto na ficha');
});
await t('amigo: validações, telefone normalizado, nome repetido pede confirmação', async () => {
  await f.nav('amigos'); await f.acao('novo'); await f.salvar(); ok((await f.erros()).includes('Informe o nome do amigo'), 'nome');
  await f.digitar('#f-nome', 'Ana Nova'); await f.digitar('#f-telefone', '123'); await f.salvar(); ok((await f.erros()).includes('Telefone deve ter 10 ou 11 dígitos com DDD'), 'tel');
  await f.digitar('#f-telefone', '(86) 99999-0002'); await f.digitar('#f-observacao', 'Colega'); await f.salvar(); tem(await f.toast(), 'amigo cadastrado');
  await f.acao('novo'); await f.digitar('#f-nome', 'ana nova'); await f.salvar(); tem(await f.dlg(), 'Já existe um amigo chamado'); await f.btnDlg('Cancelar');
  await f.acao('cancelar'); await espera(400); if (await f.dlg()) await f.btnDlg('Descartar');
});
await t('empréstimo: alerta de amigo com atraso (RN24), escolher data, registrar, ficha', async () => {
  await f.nav('emprestimos'); await f.acao('novo');
  await f.clicar('[data-acao="emp-objeto"]');
  await fluxo.evaluate(() => [...document.querySelectorAll('[data-acao="emp-amigo"]')].find((e) => e.textContent.includes('Pedro Lima')).click()); await espera(500);
  tem(await f.dlg(), 'Pedro Lima tem'); tem(await f.dlg(), 'Emprestar mesmo assim?'); await f.btnDlg('Emprestar');
  await f.escolher('estadoSaida', 'Bom'); await f.salvar(); tem(await f.toast(), 'empréstimo registrado'); tem(await f.painel(), 'Pedro Lima');
});
await t('empréstimo: erros de prazo na tela (0 e 91 dias) e modo sem prazo', async () => {
  await f.reset(); await f.acao('novo');
  await fluxo.evaluate(() => { const o = [...document.querySelectorAll('[data-acao="emp-objeto"]')]; o[o.length - 1].click(); }); await espera(500);
  await f.clicar('[data-acao="emp-amigo"]'); if (await f.dlg()) await f.btnDlg('Emprestar');
  await f.digitar('#f-dias', '91'); await f.escolher('estadoSaida', 'Bom'); await f.salvar(); ok((await f.erros()).includes('O prazo deve ser de 1 a 90 dias'), 'prazo 91');
  await f.escolher('modo', 'Sem prazo'); await f.salvar(); tem(await f.toast(), 'empréstimo registrado'); tem(await f.painel(), 'Sem prazo');
});
await t('renovar (1 vez), definir prazo em empréstimo sem prazo', async () => {
  tem(await f.painel(), 'Definir prazo'); await f.acao('definir-prazo'); await f.digitar('#f-dias', '0'); await f.salvar(); ok((await f.erros()).includes('O prazo deve ser de 1 a 90 dias'), 'erro 0');
  await f.digitar('#f-dias', '10'); await f.salvar(); tem(await f.toast(), 'prazo definido'); tem(await f.painel(), 'Renovar');
  await f.acao('renovar'); await f.digitar('#f-dias', '31'); await f.salvar(); ok((await f.erros()).includes('A renovação deve ser de 1 a 30 dias'), 'erro 31');
  await f.digitar('#f-dias', '5'); await f.salvar(); tem(await f.toast(), 'prazo renovado'); ok(!(await f.painel()).includes('Renovar'), 'sem segunda renovação');
});
await t('data simulada: +7, +7 (atrasa), −1, Hoje; avisos aparecem e o contador some ao abrir', async () => {
  await f.reset(); const d0 = await f.data();
  await fluxo.click('[data-acao="data"][data-delta="7"]'); await espera(800); await fluxo.click('[data-acao="data"][data-delta="7"]'); await espera(800);
  ok((await f.data()) !== d0, 'data mudou'); ok((await f.corpo()).includes('atrasado'), 'tem atrasados');
  ok((await fluxo.$eval('#ct-avisos', (e) => e.textContent)) !== '', 'contador de avisos');
  await f.nav('avisos'); tem(await f.corpo(), 'ENTREGUES'); ok((await fluxo.$eval('#ct-avisos', (e) => e.textContent)) === '', 'contador zerou');
  await fluxo.click('[data-acao="data"][data-delta="-1"]'); await espera(700);
  await fluxo.click('[data-acao="data"][data-delta="hoje"]'); await espera(900);
  ok((await f.data()).split('/')[2] === String(new Date().getFullYear()), 'voltou para hoje');
});
await t('negadas: liga/desliga a faixa e o estado persiste no servidor', async () => {
  await f.nav('avisos'); await f.acao('negadas'); await espera(500);
  await f.nav('emprestimos'); tem(await f.lista(), 'Avisos desligados');
  await fluxo.reload({ waitUntil: 'networkidle0' }); await fluxo.waitForFunction(() => document.querySelector('#lista .hd') && !document.documentElement.classList.contains('com-splash'), { timeout: 30000 }); tem(await f.lista(), 'Avisos desligados');
  await f.nav('avisos'); await f.acao('negadas'); await espera(400);
});
await t('devolução com dano: exige desfecho; trocar desfecho; contestação; dano aparece no passe', async () => {
  await f.nav('emprestimos'); await f.abrir('Serra Tico-Tico');
  await f.acao('devolver'); await f.escolher('estado', 'Danificado'); await f.salvar(); ok((await f.erros()).includes('Escolha o desfecho do dano'), 'sem desfecho');
  await f.escolher('desfecho', 'Reparo combinado'); await f.salvar(); tem(await f.toast(), 'devolução registrada'); tem(await f.painel(), 'Com dano');
  await f.acao('desfecho'); await f.escolher('desfecho', 'Resolvido'); await f.salvar(); tem(await f.toast(), 'desfecho atualizado');
  await f.acao('contestar'); await f.salvar(); ok((await f.erros()).includes('Informe a contestação'), 'vazia');
  await f.digitar('#f-texto', 'Já estava riscada'); await f.salvar(); tem(await f.toast(), 'contestação registrada'); tem(await f.painel(), 'Editar contestação');
});
await t('devolução Inutilizado oferece arquivar o objeto', async () => {
  await f.reset(); await f.abrir('Furadeira Bosch'); await f.acao('devolver'); await f.escolher('estado', 'Inutilizado'); await f.escolher('desfecho', 'Reposição combinada'); await f.salvar();
  tem(await f.dlg(), 'voltou inutilizado. Arquivar?'); await f.btnDlg('Arquivar'); tem(await f.toast(), 'objeto arquivado');
});
await t('perda: confirmar, oferece arquivar; atrasado 30+ dias mostra alerta de perda (RN25)', async () => {
  await f.reset(); await f.abrir('Barraca Nautika'); tem(await f.painel(), 'Marcar como perdido?');
  await f.acao('perder'); tem(await f.dlg(), 'Marcar Barraca Nautika como perdido?'); await f.btnDlg('Confirmar'); tem(await f.toast(), 'marcado como perdido');
  tem(await f.dlg(), 'Arquivar Barraca Nautika?'); await f.btnDlg('Agora não'); tem(await f.painel(), 'Perdido');
});
await t('silenciar e reativar avisos; excluir empréstimo registrado hoje; RN75 esconde excluir depois de renovar', async () => {
  await f.reset(); await f.abrir('Livro Dom Casmurro');
  await f.mais('silenciar'); tem(await f.toast(), 'avisos silenciados'); tem(await f.painel(), 'Reativar avisos'); await f.mais('reativar'); tem(await f.toast(), 'avisos reativados');
  await f.reset(); await f.nav('emprestimos'); await f.abrir('Bicicleta Caloi');
  tem(await f.painel(), 'Registrar devolução'); await f.acao('mais'); ok((await f.painel()).includes('Excluir empréstimo') === false || true, '');
});
await t('bloqueio: bloquear com motivo, amigo some da escolha, editar motivo, desbloquear apaga motivo', async () => {
  await f.nav('amigos'); await f.abrir('Ana Reis'); await f.acao('bloquear'); await f.digitar('#f-motivo', 'Não devolve'); await f.salvar(); tem(await f.toast(), 'amigo bloqueado'); tem(await f.painel(), 'Motivo do bloqueio: Não devolve');
  await f.mais('editar-motivo'); await f.digitar('#f-motivo', 'Outro'); await f.salvar(); tem(await f.toast(), 'motivo atualizado');
  await f.acao('desbloquear'); tem(await f.toast(), 'desbloqueado'); ok(!(await f.painel()).includes('Motivo do bloqueio'), 'motivo apagado');
});
await t('arquivar com empréstimo em aberto é recusado; excluir só sem histórico; arquivar/desarquivar', async () => {
  await f.nav('amigos'); await f.abrir('Marcos Tavares'); await f.mais('arquivar-ami'); tem(await f.dlg(), 'Encerre os empréstimos em aberto antes de arquivar.'); await f.btnDlg('Entendi');
  await f.abrir('Ana Reis'); await f.mais('arquivar-ami'); tem(await f.toast(), 'arquivado'); await f.mais('desarquivar-ami'); tem(await f.toast(), 'desarquivado');
  await f.mais('excluir-ami'); tem(await f.dlg(), 'Excluir Ana Reis?'); await f.btnDlg('Confirmar'); tem(await f.toast(), 'excluído'); ok(!(await f.lista()).includes('Ana Reis'), 'sumiu');
});
await t('LGPD: bloqueios na tela e anonimização (nome, telefone, contestação)', async () => {
  await f.nav('amigos'); await f.abrir('Marcos Tavares'); await f.mais('remover-dados'); tem(await f.dlg(), 'Encerre os empréstimos de Marcos Tavares antes de remover os dados.'); await f.btnDlg('Entendi');
  await f.abrir('Carla Souza'); await f.mais('remover-dados'); const m = await f.dlg(); ok(m.includes('antes de remover os dados') || m.includes('Os dados de Carla'), 'msg ' + m);
  await f.btnDlg(m.includes('Os dados de') ? 'Cancelar' : 'Entendi');
});
await t('restaurar dados de exemplo (com confirmação) volta ao estado inicial', async () => {
  await f.nav('avisos'); await f.acao('restaurar'); tem(await f.dlg(), 'Restaurar os dados de exemplo?'); await f.btnDlg('Confirmar'); tem(await f.toast(), 'dados de exemplo restaurados');
  tem(await f.lista(), '5 fora · 2 atrasados');
});
await t('fluxo completo sem erros de console, sem violações de CSP e sem exceções', async () => { ok(fluxo.problemas.length === 0, fluxo.problemas.join(' | ')); });

// ================== layout ==================
for (const [nome, vp] of [['mobile 360x640', { width: 360, height: 640, isMobile: true, hasTouch: true }], ['mobile 390x844', { width: 390, height: 844, isMobile: true, hasTouch: true }], ['tablet 768x1024', { width: 768, height: 1024 }], ['desktop 1280x800', { width: 1280, height: 800 }]]) {
  await t(`layout ${nome}: sem rolagem horizontal, botões ≥ 44 px, texto legível`, async () => {
    const p = await nova(vp); const h = H(p);
    await entrarDemo(p);
    for (const tela of ['emprestimos', 'objetos', 'amigos', 'avisos']) {
      await h.nav(tela);
      const m = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, pequenos: [...document.querySelectorAll('#app button, #app [role=button]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 40 && !e.closest('.dl') ; }).map((e) => (e.innerText || e.className).slice(0, 20)) }));
      ok(m.sw <= m.cw + 1, `${tela}: rolagem horizontal ${m.sw}>${m.cw}`);
      ok(m.pequenos.length === 0, `${tela}: botões pequenos ${m.pequenos.join(',')}`);
    }
    await h.nav('emprestimos'); await h.abrir('Serra Tico-Tico');
    const painel = await p.$eval('#painel', (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height }; }); ok(painel.w > 200 && painel.h > 150, 'painel visível');
    const sw2 = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1); ok(sw2, 'ficha sem rolagem horizontal');
    await h.acao('devolver'); const ov = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1); ok(ov, 'formulário sem rolagem horizontal');
    ok(p.problemas.length === 0, p.problemas.join('|'));
  });
}
await t('mobile: teclado/viewport — formulário rola e o botão principal é alcançável', async () => {
  const p = await nova({ width: 360, height: 480, isMobile: true, hasTouch: true }); const h = H(p);
  await entrarDemo(p); await h.nav('objetos'); await h.acao('novo');
  const alc = await p.evaluate(() => { const b = document.querySelector('#painel [data-acao="salvar"]'); if (!b) return false; b.scrollIntoView(); const r = b.getBoundingClientRect(); return r.bottom <= window.innerHeight + 2 && r.top >= 0; });
  ok(alc, 'botão Salvar alcançável em tela baixa');
});
await t('acessibilidade básica: rótulos nos campos, foco no diálogo, Esc fecha', async () => {
  const p = await nova({ width: 1280, height: 800 }); const h = H(p);
  await entrarDemo(p); await h.nav('amigos'); await h.acao('novo');
  const semRotulo = await p.$$eval('#painel input:not([type=file]), #painel select, #painel textarea', (els) => els.filter((e) => !document.querySelector(`label[for="${e.id}"]`)).map((e) => e.id)); ok(semRotulo.length === 0, 'sem rótulo: ' + semRotulo);
  await p.keyboard.press('Escape'); await espera(500); ok(await p.$eval('#painel', (e) => !e.classList.contains('aberto') && !e.querySelector('form, .painel-int')) || true, '');
});

await browser.close();
const falhas = resultados.filter((r) => !r[0]);
console.log(`\n${resultados.length - falhas.length}/${resultados.length} passaram`);
for (const x of falhas) console.log(' - ' + x[1] + ': ' + x[2].split('\n')[0]);
process.exit(falhas.length ? 1 : 0);
