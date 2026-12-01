// Casos de uso do Empresta Aí. Cada função recebe um client Postgres já dentro de transação,
// com o usuário travado. Erros de regra viram ErroNegocio (422 com erros por campo, ou 409 com mensagem).
import {
  ESTADOS, DESFECHOS, CATEGORIAS, rank, limpar, semAcento, inteiroEntre, somarDias, diferencaDias, dataValida,
  emAberto, deveAtrasar, temDano, gerarAvisos, validarObjeto, validarAmigo, validarFoto, hojeSaoPaulo, dataRazoavel,
} from './dominio.js';
import { transacao } from './db.js';

export class ErroNegocio extends Error {
  constructor(status, corpo) { super(corpo.erro || 'Dados inválidos'); this.status = status; this.corpo = corpo; }
}
const campos = (erros) => { throw new ErroNegocio(422, { erros }); };
const conflito = (msg) => { throw new ErroNegocio(409, { erro: msg }); };
const naoEncontrado = (o = 'Registro') => { throw new ErroNegocio(404, { erro: o + ' não encontrado' }); };

// ---------- serialização no formato que o front usa (ids com prefixo: o1, a2, e3, r4, d5) ----------
const O = (id) => 'o' + id, A = (id) => 'a' + id, E = (id) => 'e' + id;
const n = (id) => Number(id);

export async function carregarEstado(c, uid) {
  const q = (sql) => c.query(sql, [uid]); // em sequência: o client do pg não aceita consultas em paralelo
  const u = await q('SELECT * FROM usuarios WHERE id=$1');
  const objs = await q('SELECT * FROM objetos WHERE usuario_id=$1 ORDER BY id');
  const amis = await q('SELECT * FROM amigos WHERE usuario_id=$1 ORDER BY id');
  const emps = await q('SELECT * FROM emprestimos WHERE usuario_id=$1 ORDER BY id');
  const rens = await q('SELECT r.* FROM renovacoes r JOIN emprestimos e ON e.id=r.emprestimo_id WHERE e.usuario_id=$1 ORDER BY r.id');
  const devs = await q('SELECT d.* FROM devolucoes d JOIN emprestimos e ON e.id=d.emprestimo_id WHERE e.usuario_id=$1 ORDER BY d.id');
  const avs = await q('SELECT * FROM avisos WHERE usuario_id=$1 ORDER BY data, id');
  const us = u.rows[0];
  return {
    versao: 1,
    usuario: { nome: us.nome, email: us.email },
    dataSimulada: us.data_simulada,
    avisosAte: us.avisos_ate,
    avisosNegados: us.avisos_negados,
    config: { contador_anonimizacao: us.contador_anonimizacao },
    objetos: objs.rows.map((o) => ({ id: O(o.id), nome: o.nome, categoria: o.categoria, estado_atual: o.estado_atual, foto: o.foto, arquivado: o.arquivado, criado_em: n(o.id) })),
    amigos: amis.rows.map((a) => ({ id: A(a.id), nome: a.nome, telefone: a.telefone, observacao: a.observacao, bloqueado: a.bloqueado, motivo_bloqueio: a.motivo_bloqueio, arquivado: a.arquivado, anonimizado: a.anonimizado, criado_em: n(a.id) })),
    emprestimos: emps.rows.map((e) => ({
      id: E(e.id), objeto_id: O(e.objeto_id), amigo_id: A(e.amigo_id), data_saida: e.data_saida, data_prevista: e.data_prevista,
      prazo_definido_depois: e.prazo_definido_depois, estado: e.estado, estado_saida: e.estado_saida, foto_saida: e.foto_saida,
      renovacoes: e.renovacoes, avisos_silenciados: e.avisos_silenciados, data_atrasado: e.data_atrasado, data_encerramento: e.data_encerramento,
      desfecho_dano: e.desfecho_dano, contestacao: e.contestacao, data_perda: e.data_perda, perda_revertida: false,
      criado_em: n(e.id), criado_dia: e.criado_dia, estado_objeto_antes: e.estado_objeto_antes,
    })),
    renovacoes: rens.rows.map((r) => ({ id: 'r' + r.id, emprestimo_id: E(r.emprestimo_id), data: r.data, dias: r.dias, data_prevista_anterior: r.data_prevista_anterior, data_prevista_nova: r.data_prevista_nova })),
    devolucoes: devs.rows.map((d) => ({ id: 'd' + d.id, emprestimo_id: E(d.emprestimo_id), data: d.data, criado_em: n(d.id), estado: d.estado, foto: d.foto, origem: d.origem })),
    avisos: avs.rows.map((a) => ({ empId: E(a.emprestimo_id), data: a.data, tipo: a.tipo, n: a.n, lido: a.lido })),
  };
}

// ---------- tempo: estados e avisos acompanham a data (simulada) do usuário ----------
export async function sincronizar(c, uid) {
  const u = (await c.query('SELECT * FROM usuarios WHERE id=$1', [uid])).rows[0];
  const hoje = u.data_simulada;
  const emps = (await c.query('SELECT * FROM emprestimos WHERE usuario_id=$1 ORDER BY id', [uid])).rows;
  for (const e of emps) {
    if (deveAtrasar(e, hoje)) { // RN22
      e.estado = 'Atrasado';
      await c.query("UPDATE emprestimos SET estado='Atrasado', data_atrasado=$2 WHERE id=$1", [e.id, somarDias(e.data_prevista, 4)]);
    }
  }
  if (diferencaDias(hoje, u.avisos_ate) > 0) {
    if (!u.avisos_negados) { // RN31: notificações negadas = nada chega
      const novos = [];
      for (const e of emps) {
        if (!emAberto(e) || e.avisos_silenciados) continue; // RN30
        novos.push(...gerarAvisos(e, u.avisos_ate, hoje, 400));
      }
      if (novos.length) {
        await c.query(
          `INSERT INTO avisos (usuario_id, emprestimo_id, data, tipo, n)
           SELECT $1, * FROM unnest($2::bigint[], $3::text[], $4::text[], $5::int[]) ON CONFLICT DO NOTHING`,
          [uid, novos.map((a) => a.emprestimo_id), novos.map((a) => a.data), novos.map((a) => a.tipo), novos.map((a) => a.n)],
        );
      }
    }
    await c.query('UPDATE usuarios SET avisos_ate=$2 WHERE id=$1', [uid, hoje]);
  }
}

// Roda um caso de uso: trava o usuário, sincroniza, executa, sincroniza de novo e devolve o estado completo.
export function comUsuario(uid, fn) {
  return transacao(async (c) => {
    const u = (await c.query('SELECT * FROM usuarios WHERE id=$1 FOR UPDATE', [uid])).rows[0];
    if (!u) throw new ErroNegocio(401, { erro: 'Sessão inválida' });
    await sincronizar(c, uid);
    u.data_simulada = (await c.query('SELECT data_simulada FROM usuarios WHERE id=$1', [uid])).rows[0].data_simulada;
    let extra = {};
    try { extra = (await fn(c, u)) || {}; } catch (e) {
      if (e?.code === '23505') throw new ErroNegocio(409, { erro: 'Esse objeto já tem um empréstimo em aberto' });
      throw e;
    }
    await sincronizar(c, uid);
    return { ...extra, estado: await carregarEstado(c, uid) };
  });
}

// ---------- consultas de apoio ----------
const getObjeto = async (c, uid, id) => (await c.query('SELECT * FROM objetos WHERE id=$1 AND usuario_id=$2', [id, uid])).rows[0] || naoEncontrado('Objeto');
const getAmigo = async (c, uid, id) => (await c.query('SELECT * FROM amigos WHERE id=$1 AND usuario_id=$2', [id, uid])).rows[0] || naoEncontrado('Amigo');
const getEmprestimo = async (c, uid, id) => (await c.query('SELECT * FROM emprestimos WHERE id=$1 AND usuario_id=$2', [id, uid])).rows[0] || naoEncontrado('Empréstimo');
const getDevolucao = async (c, id) => (await c.query('SELECT * FROM devolucoes WHERE emprestimo_id=$1', [id])).rows[0] || null;
const aberto = async (c, objetoId) => (await c.query("SELECT 1 FROM emprestimos WHERE objeto_id=$1 AND estado IN ('Ativo','Atrasado')", [objetoId])).rowCount > 0;
async function objetoDisponivel(c, o) { // RN08
  if (await aberto(c, o.id)) return false;
  const ult = (await c.query('SELECT estado FROM emprestimos WHERE objeto_id=$1 ORDER BY id DESC LIMIT 1', [o.id])).rows[0];
  return !(ult && ult.estado === 'Perdido');
}

// ---------- objetos (HU01) ----------
export async function criarObjeto(c, u, d) {
  const { erros, valores: v } = validarObjeto(d); if (Object.keys(erros).length) campos(erros);
  const r = await c.query('INSERT INTO objetos (usuario_id, nome, categoria, estado_atual, foto) VALUES ($1,$2,$3,$4,$5) RETURNING id', [u.id, v.nome, v.categoria, v.estado, v.foto]);
  return { id: O(r.rows[0].id) };
}
export async function editarObjeto(c, u, id, d) {
  const o = await getObjeto(c, u.id, id);
  const { erros, valores: v } = validarObjeto(d); if (Object.keys(erros).length) campos(erros);
  const estado = (await aberto(c, o.id)) ? o.estado_atual : v.estado; // RN04: estado só sem empréstimo em aberto
  await c.query('UPDATE objetos SET nome=$2, categoria=$3, estado_atual=$4, foto=$5 WHERE id=$1', [o.id, v.nome, v.categoria, estado, v.foto]);
  return { id: O(o.id) };
}

// ---------- amigos (HU02) ----------
export async function criarAmigo(c, u, d) {
  const { erros, valores: v } = validarAmigo(d); if (Object.keys(erros).length) campos(erros);
  const r = await c.query('INSERT INTO amigos (usuario_id, nome, telefone, observacao) VALUES ($1,$2,$3,$4) RETURNING id', [u.id, v.nome, v.telefone, v.observacao]);
  return { id: A(r.rows[0].id) };
}
export async function editarAmigo(c, u, id, d) {
  const a = await getAmigo(c, u.id, id);
  if (a.anonimizado) conflito('Os dados deste amigo foram removidos.'); // RN66
  const { erros, valores: v } = validarAmigo(d); if (Object.keys(erros).length) campos(erros);
  await c.query('UPDATE amigos SET nome=$2, telefone=$3, observacao=$4 WHERE id=$1', [a.id, v.nome, v.telefone, v.observacao]);
  return { id: A(a.id) };
}
export async function nomeRepetido(c, u, nome, ignorarId) { // RN13: o front pergunta antes de salvar
  const todos = (await c.query('SELECT id, nome FROM amigos WHERE usuario_id=$1 AND NOT anonimizado', [u.id])).rows;
  return todos.some((a) => String(a.id) !== String(ignorarId) && semAcento(a.nome) === semAcento(limpar(nome)));
}

// ---------- empréstimos (HU03) ----------
export async function inserirEmprestimo(c, u, o, a, saida, prevista, estadoSaida, fotoSaida, hoje) {
  const r = await c.query(
    `INSERT INTO emprestimos (usuario_id, objeto_id, amigo_id, data_saida, data_prevista, estado_saida, foto_saida, criado_dia, estado_objeto_antes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [u.id, o.id, a.id, saida, prevista, estadoSaida, fotoSaida || null, hoje, o.estado_atual]);
  await c.query('UPDATE objetos SET estado_atual=$2 WHERE id=$1', [o.id, estadoSaida]); // RN38
  return r.rows[0].id;
}
export async function criarEmprestimo(c, u, d) {
  const h = u.data_simulada, erros = {};
  const idO = Number(String(d.objetoId || '').replace(/^o/, '')), idA = Number(String(d.amigoId || '').replace(/^a/, ''));
  if (!d.objetoId) erros.objeto = 'Informe o objeto';
  if (!d.amigoId) erros.amigo = 'Informe o amigo';
  if (Object.keys(erros).length) campos(erros);
  if (!Number.isInteger(idO) || !Number.isInteger(idA)) naoEncontrado('Objeto ou amigo');
  const o = await getObjeto(c, u.id, idO), a = await getAmigo(c, u.id, idA);
  if (o.arquivado || o.estado_atual === 'Inutilizado' || !(await objetoDisponivel(c, o))) conflito('Este objeto não está disponível para empréstimo.'); // RN09
  if (a.bloqueado || a.arquivado || a.anonimizado) conflito('Este amigo não pode receber empréstimos.'); // RN14
  const saidaOk = dataValida(d.saida) && diferencaDias(d.saida, h) <= 0 && diferencaDias(d.saida, h) >= -30; // RN15
  if (!saidaOk) erros.saida = 'A data de saída deve ser de hoje até 30 dias antes';
  const saida = saidaOk ? d.saida : h; let prevista = null;
  if (d.modo === 'Em dias') { // RN16
    const k = inteiroEntre(d.dias, 1, 90);
    if (k === null) erros.dias = 'O prazo deve ser de 1 a 90 dias'; else prevista = somarDias(saida, k);
  } else if (d.modo === 'Escolher data') {
    if (!dataValida(d.dataPrevista)) erros.dataPrevista = 'Informe a data prevista';
    else if (diferencaDias(d.dataPrevista, saida) < 1 || diferencaDias(d.dataPrevista, saida) > 90) erros.dataPrevista = 'O prazo deve ser de 1 a 90 dias';
    else prevista = d.dataPrevista;
  } else if (d.modo !== 'Sem prazo') erros.dias = 'O prazo deve ser de 1 a 90 dias';
  if (prevista && diferencaDias(prevista, h) < 0) erros[d.modo === 'Em dias' ? 'dias' : 'dataPrevista'] = 'A data de devolução já passou. Escolha um prazo maior.'; // RN18
  if (!d.estadoSaida || !ESTADOS.slice(0, 4).includes(d.estadoSaida)) erros.estadoSaida = 'Informe o estado de conservação';
  const foto = validarFoto(d.fotoSaida, 'fotoSaida', erros);
  if (Object.keys(erros).length) campos(erros);
  const id = await inserirEmprestimo(c, u, o, a, saida, prevista, d.estadoSaida, foto, h);
  return { id: E(id) };
}
export async function renovar(c, u, id, d) { // HU04, RN33–RN36
  const e = await getEmprestimo(c, u.id, id);
  if (e.estado === 'Atrasado') conflito('Empréstimo atrasado não pode ser renovado');
  if (e.estado !== 'Ativo' || !e.data_prevista || e.renovacoes >= 1) conflito('Este empréstimo não pode ser renovado.');
  const dias = inteiroEntre(d.dias, 1, 30);
  if (dias === null) campos({ dias: 'A renovação deve ser de 1 a 30 dias' });
  const nova = somarDias(e.data_prevista, dias);
  if (diferencaDias(nova, u.data_simulada) < 0) campos({ dias: `A nova data (${nova.split('-').reverse().join('/')}) já passou. Renove por pelo menos ${diferencaDias(u.data_simulada, e.data_prevista)} dias.` });
  await c.query('UPDATE emprestimos SET data_prevista=$2, renovacoes=1 WHERE id=$1', [e.id, nova]);
  await c.query('INSERT INTO renovacoes (emprestimo_id, data, dias, data_prevista_anterior, data_prevista_nova) VALUES ($1,$2,$3,$4,$5)', [e.id, u.data_simulada, dias, e.data_prevista, nova]);
}
export async function definirPrazo(c, u, id, d) { // RN19, RN20
  const e = await getEmprestimo(c, u.id, id);
  if (e.estado !== 'Ativo' || e.data_prevista) conflito('Este empréstimo já tem prazo.');
  const dias = inteiroEntre(d.dias, 1, 90);
  if (dias === null) campos({ dias: 'O prazo deve ser de 1 a 90 dias' });
  await c.query('UPDATE emprestimos SET data_prevista=$2, prazo_definido_depois=true WHERE id=$1', [e.id, somarDias(u.data_simulada, dias)]);
}
export async function aplicarDevolucao(c, e, estadoVolta, desfecho, foto, data) { // RN39, RN40, RN44, RN45
  const dano = rank(estadoVolta) > rank(e.estado_saida);
  await c.query("UPDATE emprestimos SET estado='Devolvido', data_encerramento=$2, desfecho_dano=$3 WHERE id=$1", [e.id, data, dano ? desfecho : null]);
  await c.query('INSERT INTO devolucoes (emprestimo_id, data, estado, foto) VALUES ($1,$2,$3,$4)', [e.id, data, estadoVolta, foto || null]);
  await c.query('UPDATE objetos SET estado_atual=$2 WHERE id=$1', [e.objeto_id, estadoVolta]);
}
export async function devolver(c, u, id, d) { // HU05
  const e = await getEmprestimo(c, u.id, id);
  if (!emAberto(e)) conflito('Este empréstimo já foi encerrado.');
  const erros = {};
  if (!d.estado || !ESTADOS.includes(d.estado)) erros.estado = 'Informe o estado de conservação';
  const dano = !erros.estado && rank(d.estado) > rank(e.estado_saida);
  if (dano && !DESFECHOS.includes(d.desfecho)) erros.desfecho = 'Escolha o desfecho do dano';
  const foto = validarFoto(d.foto, 'foto', erros);
  if (Object.keys(erros).length) campos(erros);
  await aplicarDevolucao(c, e, d.estado, d.desfecho, foto, u.data_simulada);
  return { inutilizado: d.estado === 'Inutilizado' }; // RN47: o front oferece arquivar
}
async function emprestimoComDano(c, u, id) {
  const e = await getEmprestimo(c, u.id, id);
  if (!temDano(e, await getDevolucao(c, e.id))) conflito('Só devoluções com dano têm desfecho e contestação.');
  return e;
}
export async function trocarDesfecho(c, u, id, d) { // RN45
  const e = await emprestimoComDano(c, u, id);
  if (!DESFECHOS.includes(d.desfecho)) campos({ desfecho: 'Escolha o desfecho do dano' });
  await c.query('UPDATE emprestimos SET desfecho_dano=$2 WHERE id=$1', [e.id, d.desfecho]);
}
export async function contestar(c, u, id, d) { // RN46
  const e = await emprestimoComDano(c, u, id); const t = limpar(d.texto);
  if (!t) campos({ texto: 'Informe a contestação' });
  if (t.length > 500) campos({ texto: 'A contestação pode ter no máximo 500 caracteres' });
  await c.query('UPDATE emprestimos SET contestacao=$2 WHERE id=$1', [e.id, t]);
}
export async function aplicarPerda(c, e, data) { // RN48, RN49
  await c.query("UPDATE emprestimos SET estado='Perdido', data_perda=$2, data_encerramento=$2 WHERE id=$1", [e.id, data]);
}
export async function marcarPerda(c, u, id) {
  const e = await getEmprestimo(c, u.id, id);
  if (!emAberto(e)) conflito('Este empréstimo já foi encerrado.');
  await aplicarPerda(c, e, u.data_simulada);
}
export async function silenciar(c, u, id, silenciar) { // RN30
  const e = await getEmprestimo(c, u.id, id);
  if (!emAberto(e)) conflito('Este empréstimo já foi encerrado.');
  await c.query('UPDATE emprestimos SET avisos_silenciados=$2 WHERE id=$1', [e.id, !!silenciar]);
}
export async function excluirEmprestimo(c, u, id) { // RN75: só no dia, ativo e sem renovação
  const e = await getEmprestimo(c, u.id, id);
  if (!(e.estado === 'Ativo' && e.renovacoes === 0 && e.criado_dia === u.data_simulada)) conflito('Este empréstimo não pode mais ser excluído.');
  await c.query('UPDATE objetos SET estado_atual=$2 WHERE id=$1', [e.objeto_id, e.estado_objeto_antes]);
  await c.query('DELETE FROM emprestimos WHERE id=$1', [e.id]); // avisos, renovações e devoluções saem em cascata (RN30)
}

// ---------- amigos: bloqueio, arquivo, exclusão, LGPD ----------
export async function bloquear(c, u, id, d) { // HU11
  const a = await getAmigo(c, u.id, id); const m = limpar(d.motivo);
  if (a.anonimizado) conflito('Os dados deste amigo foram removidos.');
  if (m.length > 200) campos({ motivo: 'O motivo pode ter no máximo 200 caracteres' });
  await c.query('UPDATE amigos SET bloqueado=true, motivo_bloqueio=$2 WHERE id=$1', [a.id, m]);
}
export async function desbloquear(c, u, id) { // RN53
  const a = await getAmigo(c, u.id, id);
  if (a.anonimizado) conflito('Os dados deste amigo foram removidos.');
  await c.query("UPDATE amigos SET bloqueado=false, motivo_bloqueio='' WHERE id=$1", [a.id]);
}
const TABELA = { objetos: 'objetos', amigos: 'amigos' };
const COLUNA = { objetos: 'objeto_id', amigos: 'amigo_id' };
export async function arquivar(c, u, tipo, id, arquivar) { // HU12: RN59, RN60, RN66
  const item = tipo === 'objetos' ? await getObjeto(c, u.id, id) : await getAmigo(c, u.id, id);
  if (arquivar) {
    const ab = await c.query(`SELECT 1 FROM emprestimos WHERE ${COLUNA[tipo]}=$1 AND estado IN ('Ativo','Atrasado')`, [item.id]);
    if (ab.rowCount) conflito('Encerre os empréstimos em aberto antes de arquivar.');
  } else if (item.anonimizado) conflito('Os dados deste amigo foram removidos.');
  await c.query(`UPDATE ${TABELA[tipo]} SET arquivado=$2 WHERE id=$1`, [item.id, !!arquivar]);
}
export async function excluirCadastro(c, u, tipo, id) { // RN57, RN58
  const item = tipo === 'objetos' ? await getObjeto(c, u.id, id) : await getAmigo(c, u.id, id);
  const tem = await c.query(`SELECT 1 FROM emprestimos WHERE ${COLUNA[tipo]}=$1`, [item.id]);
  if (tem.rowCount) conflito('Cadastro com histórico só pode ser arquivado.');
  await c.query(`DELETE FROM ${TABELA[tipo]} WHERE id=$1`, [item.id]);
}
export async function removerDados(c, u, id) { // HU13 / LGPD: RN63–RN66
  const a = await getAmigo(c, u.id, id);
  if (a.anonimizado) conflito('Os dados deste amigo já foram removidos.');
  const lista = (await c.query('SELECT * FROM emprestimos WHERE amigo_id=$1', [a.id])).rows;
  if (lista.some(emAberto)) conflito(`Encerre os empréstimos de ${a.nome} antes de remover os dados.`); // RN64
  for (const e of lista) {
    if (temDano(e, await getDevolucao(c, e.id)) && ['Reparo combinado', 'Reposição combinada'].includes(e.desfecho_dano)) {
      conflito(`Resolva o dano dos empréstimos de ${a.nome} antes de remover os dados.`);
    }
  }
  if (!lista.length) { await c.query('DELETE FROM amigos WHERE id=$1', [a.id]); return; } // RN64 → RN57
  const cont = (await c.query('UPDATE usuarios SET contador_anonimizacao=contador_anonimizacao+1 WHERE id=$1 RETURNING contador_anonimizacao', [u.id])).rows[0].contador_anonimizacao;
  await c.query("UPDATE amigos SET nome=$2, telefone='', observacao='', motivo_bloqueio='', anonimizado=true, arquivado=true WHERE id=$1", [a.id, 'Contato removido #' + cont]);
  await c.query('UPDATE emprestimos SET contestacao=NULL WHERE amigo_id=$1', [a.id]); // RN65
}

// ---------- data simulada, avisos, configuração ----------
export async function mudarData(c, u, d) { // RD27, RD46
  let nova;
  if (d.hoje !== undefined) { if (!dataRazoavel(d.hoje)) campos({ hoje: 'Data inválida' }); nova = d.hoje; }
  else {
    const k = Number(d.delta);
    if (!Number.isInteger(k) || Math.abs(k) > 3650) campos({ delta: 'Deslocamento inválido' });
    nova = somarDias(u.data_simulada, k);
    if (!dataRazoavel(nova)) campos({ delta: 'A data simulada deve ficar entre 2000 e 2100' });
  }
  await c.query('UPDATE usuarios SET data_simulada=$2 WHERE id=$1', [u.id, nova]);
}
export async function lerAvisos(c, u) { // RD26
  await c.query('UPDATE avisos SET lido=true WHERE usuario_id=$1 AND data <= $2', [u.id, u.data_simulada]);
}
export async function configurar(c, u, d) { // RD48
  await c.query('UPDATE usuarios SET avisos_negados=$2 WHERE id=$1', [u.id, !!d.avisosNegados]);
}

// ---------- dados de exemplo (relativos ao dia em que a conta é criada ou restaurada) ----------
export async function semear(c, u, base) {
  const dia = (k) => somarDias(base, k);
  const ami = async (nome, tel, obs) => (await c.query('INSERT INTO amigos (usuario_id, nome, telefone, observacao) VALUES ($1,$2,$3,$4) RETURNING *', [u.id, nome, tel || '', obs || ''])).rows[0];
  const obj = async (nome, cat, est) => (await c.query('INSERT INTO objetos (usuario_id, nome, categoria, estado_atual) VALUES ($1,$2,$3,$4) RETURNING *', [u.id, nome, cat, est])).rows[0];
  const emp = async (o, a, saida, prevista, est, hoje) => {
    const atual = (await c.query('SELECT * FROM objetos WHERE id=$1', [o.id])).rows[0];
    const id = await inserirEmprestimo(c, u, atual, a, saida, prevista, est, null, hoje);
    return (await c.query('SELECT * FROM emprestimos WHERE id=$1', [id])).rows[0];
  };
  const carla = await ami('Carla Souza', '86999990001');
  const pedro = await ami('Pedro Lima', '86999998888', 'Vizinho do bloco B.');
  await ami('Ana Reis');
  const marcos = await ami('Marcos Tavares', '86988887777');
  const furadeira = await obj('Furadeira Bosch', 'Ferramentas', 'Bom');
  const serra = await obj('Serra Tico-Tico', 'Ferramentas', 'Bom');
  const barraca = await obj('Barraca Nautika', 'Esporte e lazer', 'Bom');
  const catan = await obj('Jogo Catan', 'Jogos', 'Bom');
  const livro = await obj('Livro Dom Casmurro', 'Livros e revistas', 'Bom');
  const martelo = await obj('Martelo', 'Ferramentas', 'Bom');
  const liquid = await obj('Liquidificador', 'Casa e cozinha', 'Bom');
  const violao = await obj('Violão', 'Filmes e música', 'Bom');
  await obj('Caixa de som JBL', 'Eletrônicos', 'Novo');
  await obj('Ventilador de mesa', 'Casa e cozinha', 'Inutilizado');
  const l1 = await emp(violao, pedro, dia(-100), dia(-93), 'Bom', dia(-100)); await aplicarPerda(c, l1, dia(-60)); // Perdido
  const l2 = await emp(liquid, marcos, dia(-45), dia(-38), 'Bom', dia(-45)); await aplicarDevolucao(c, l2, 'Danificado', 'Reparo combinado', null, dia(-36)); // com dano
  const l3 = await emp(martelo, carla, dia(-20), dia(-13), 'Bom', dia(-20)); await aplicarDevolucao(c, l3, 'Bom', null, null, dia(-14)); // sem dano
  await emp(barraca, pedro, dia(-48), dia(-34), 'Bom', dia(-48)); // atrasado há 31 dias
  await emp(livro, pedro, dia(-20), null, 'Bom', dia(-20)); // sem prazo
  await emp(serra, carla, dia(-15), dia(-8), 'Bom', dia(-15)); // atrasado há 5 dias
  await emp(catan, marcos, dia(-16), dia(-2), 'Bom', dia(-16)); // em tolerância
  await emp(furadeira, carla, dia(-3), dia(4), 'Bom', dia(-3)); // no prazo
  await c.query('UPDATE usuarios SET data_simulada=$2, avisos_ate=$3, avisos_negados=false WHERE id=$1', [u.id, base, dia(-45)]);
  await sincronizar(c, u.id); // atrasa o que venceu e gera o histórico de avisos já entregues
  await c.query('UPDATE avisos SET lido = (data < $2) WHERE usuario_id=$1', [u.id, dia(-1)]);
}
export async function restaurarExemplo(c, u, d) {
  const base = dataRazoavel(d?.hoje) ? d.hoje : hojeSaoPaulo();
  await c.query('DELETE FROM avisos WHERE usuario_id=$1', [u.id]);
  await c.query('DELETE FROM emprestimos WHERE usuario_id=$1', [u.id]);
  await c.query('DELETE FROM objetos WHERE usuario_id=$1', [u.id]);
  await c.query('DELETE FROM amigos WHERE usuario_id=$1', [u.id]);
  await c.query('UPDATE usuarios SET contador_anonimizacao=0 WHERE id=$1', [u.id]);
  await semear(c, u, base);
}
export const CATEGORIAS_PUBLICAS = CATEGORIAS;

// ---------- conta de demonstração (dados fictícios; reinicia sozinha a cada dia novo) ----------
export const DEMO = { nome: 'Conta de demonstração', email: 'demo@empresta.ai', senha: 'demo1234' };
export async function renovarDemoSeVelha(email, hash) {
  if (email !== DEMO.email) return;
  const hoje = hojeSaoPaulo();
  await transacao(async (c) => {
    let u = (await c.query('SELECT * FROM usuarios WHERE email=$1 FOR UPDATE', [DEMO.email])).rows[0];
    if (!u) {
      u = (await c.query('INSERT INTO usuarios (nome, email, senha_hash, data_simulada, avisos_ate) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [DEMO.nome, DEMO.email, hash, hoje, somarDias(hoje, -45)])).rows[0];
      await semear(c, u, hoje);
    } else if (u.data_simulada !== hoje) await restaurarExemplo(c, u, { hoje });
  });
}
