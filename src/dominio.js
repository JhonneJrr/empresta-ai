// Regras de domínio puras (sem banco): datas, estados, avisos.
// Os comentários RN/HU apontam para spec.md. Datas são sempre texto aaaa-mm-dd (RN02).

export const ESTADOS = ['Novo', 'Bom', 'Desgastado', 'Danificado', 'Inutilizado']; // RN07
export const CATEGORIAS = [ // RN06
  { nome: 'Livros e revistas', prazo: 14 }, { nome: 'Jogos', prazo: 14 },
  { nome: 'Filmes e música', prazo: 7 }, { nome: 'Ferramentas', prazo: 7 },
  { nome: 'Eletrônicos', prazo: 7 }, { nome: 'Roupas e acessórios', prazo: 7 },
  { nome: 'Esporte e lazer', prazo: 14 }, { nome: 'Casa e cozinha', prazo: 7 },
  { nome: 'Outros', prazo: 14 },
];
export const DESFECHOS = ['Sem ação', 'Reparo combinado', 'Reposição combinada', 'Resolvido']; // RN45
export const FOTO_MAX_BYTES = 10 * 1024 * 1024; // RN04: até 10 MB
export const FOTO_MAX_CHARS = Math.ceil(FOTO_MAX_BYTES / 3) * 4 + 64; // tamanho em base64
export const MSG_FOTO = 'A foto deve ser JPG ou PNG de até 10 MB'; // RN04, RN74

export const rank = (est) => ESTADOS.indexOf(est) + 1;
export const limpar = (t) => String(t ?? '').trim(); // RN03
export const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function inteiroEntre(t, min, max) {
  t = limpar(t);
  if (!/^\d+$/.test(t)) return null;
  const n = parseInt(t, 10);
  return n >= min && n <= max ? n : null;
}

// ---------- datas ----------
export const paraDias = (iso) => { const p = iso.split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); };
export const deDias = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
export const somarDias = (iso, n) => deDias(paraDias(iso) + n);
export const diferencaDias = (a, b) => paraDias(a) - paraDias(b);
export const dataValida = (t) => /^\d{4}-\d{2}-\d{2}$/.test(t || '') && deDias(paraDias(t)) === t;
// datas aceitas do cliente (data simulada e "hoje"): evita anos absurdos que quebram as contas
export const dataRazoavel = (t) => dataValida(t) && t >= '2000-01-01' && t <= '2100-12-31';
export function hojeSaoPaulo() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// ---------- empréstimos ----------
export const emAberto = (e) => e.estado === 'Ativo' || e.estado === 'Atrasado';

// RN22: Ativo vira Atrasado às 00:00 do dia data prevista + 4; sem prazo nunca atrasa (RN19)
export function deveAtrasar(e, hoje) {
  return e.estado === 'Ativo' && !!e.data_prevista && diferencaDias(hoje, e.data_prevista) >= 4;
}

// RN44: dano = estado na volta pior que o da saída
export const temDano = (e, devolucao) => e.estado === 'Devolvido' && !!devolucao && rank(devolucao.estado) > rank(e.estado_saida);

// ---------- avisos (RN26–RN30) ----------
const diaDoAvisoDeAtraso = (i) => (i < 7 ? i + 1 : (i - 5) * 7); // RN27
export function gerarAvisos(e, depoisDe, ate, maximo) {
  const lista = [];
  const por = (data, tipo, n) => {
    if (lista.length < maximo && diferencaDias(data, depoisDe) > 0 && diferencaDias(data, ate) <= 0 && diferencaDias(data, e.data_saida) > 0) {
      lista.push({ emprestimo_id: e.id, data, tipo, n });
    }
  };
  if (e.data_prevista) {
    por(somarDias(e.data_prevista, -1), 'amanha', 0); // RN26
    por(e.data_prevista, 'hoje', 0);
    for (let i = 0; i < 400; i++) {
      const d = diaDoAvisoDeAtraso(i);
      const data = somarDias(e.data_prevista, 3 + d);
      if (diferencaDias(data, ate) > 0 || lista.length >= maximo) break;
      por(data, 'atraso', d);
    }
  } else {
    for (let k = 1; k < 400; k++) { // RN28
      const dia = somarDias(e.data_saida, 30 * k);
      if (diferencaDias(dia, ate) > 0 || lista.length >= maximo) break;
      por(dia, 'semprazo', 30 * k);
    }
  }
  return lista;
}

// ---------- validação de cadastros (textos exatos da spec) ----------
export function validarObjeto(d) {
  const erros = {}; const nome = limpar(d.nome);
  if (!nome) erros.nome = 'Informe o nome do objeto';
  else if (nome.length > 60) erros.nome = 'O nome pode ter no máximo 60 caracteres';
  if (!d.categoria || !CATEGORIAS.some((c) => c.nome === d.categoria)) erros.categoria = 'Informe a categoria';
  if (!d.estado || !ESTADOS.includes(d.estado)) erros.estado = 'Informe o estado de conservação';
  const foto = validarFoto(d.foto, 'foto', erros);
  return { erros, valores: { nome, categoria: d.categoria, estado: d.estado, foto } };
}
export function validarFoto(foto, campo, erros) {
  if (foto === undefined || foto === null || foto === '') return null;
  if (typeof foto !== 'string' || !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(foto) || foto.length > FOTO_MAX_CHARS) {
    erros[campo === 'foto' ? 'foto_foto' : 'foto_' + campo] = MSG_FOTO;
    return null;
  }
  return foto;
}
export function validarAmigo(d) {
  const erros = {}; const nome = limpar(d.nome); const obs = limpar(d.observacao);
  const tel = limpar(d.telefone).replace(/[\s()-]/g, ''); // RN12
  if (!nome) erros.nome = 'Informe o nome do amigo';
  else if (nome.length > 60) erros.nome = 'O nome pode ter no máximo 60 caracteres';
  if (tel && !/^\d{10,11}$/.test(tel)) erros.telefone = 'Telefone deve ter 10 ou 11 dígitos com DDD';
  if (obs.length > 200) erros.observacao = 'A observação pode ter no máximo 200 caracteres';
  return { erros, valores: { nome, telefone: tel, observacao: obs } };
}
