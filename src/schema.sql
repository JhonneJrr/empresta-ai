-- Empresta Aí: esquema do banco (Postgres). Datas são texto aaaa-mm-dd (RN02), sem fuso.
CREATE TABLE IF NOT EXISTS usuarios (
  id bigserial PRIMARY KEY,
  nome text NOT NULL,
  email text NOT NULL UNIQUE,
  senha_hash text NOT NULL,
  data_simulada text NOT NULL,
  avisos_ate text NOT NULL,
  avisos_negados boolean NOT NULL DEFAULT false,
  contador_anonimizacao integer NOT NULL DEFAULT 0,
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS objetos (
  id bigserial PRIMARY KEY,
  usuario_id bigint NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome text NOT NULL,
  categoria text NOT NULL,
  estado_atual text NOT NULL,
  foto text,
  arquivado boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS objetos_usuario ON objetos(usuario_id);
CREATE TABLE IF NOT EXISTS amigos (
  id bigserial PRIMARY KEY,
  usuario_id bigint NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome text NOT NULL,
  telefone text NOT NULL DEFAULT '',
  observacao text NOT NULL DEFAULT '',
  bloqueado boolean NOT NULL DEFAULT false,
  motivo_bloqueio text NOT NULL DEFAULT '',
  arquivado boolean NOT NULL DEFAULT false,
  anonimizado boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS amigos_usuario ON amigos(usuario_id);
CREATE TABLE IF NOT EXISTS emprestimos (
  id bigserial PRIMARY KEY,
  usuario_id bigint NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  objeto_id bigint NOT NULL REFERENCES objetos(id),
  amigo_id bigint NOT NULL REFERENCES amigos(id),
  data_saida text NOT NULL,
  data_prevista text,
  prazo_definido_depois boolean NOT NULL DEFAULT false,
  estado text NOT NULL DEFAULT 'Ativo' CHECK (estado IN ('Ativo','Atrasado','Devolvido','Perdido')),
  estado_saida text NOT NULL,
  foto_saida text,
  renovacoes integer NOT NULL DEFAULT 0,
  avisos_silenciados boolean NOT NULL DEFAULT false,
  data_atrasado text,
  data_encerramento text,
  desfecho_dano text,
  contestacao text,
  data_perda text,
  criado_dia text NOT NULL,
  estado_objeto_antes text NOT NULL
);
CREATE INDEX IF NOT EXISTS emprestimos_usuario ON emprestimos(usuario_id);
-- um objeto só pode estar em um empréstimo em aberto por vez (RN10)
CREATE UNIQUE INDEX IF NOT EXISTS emprestimo_aberto_por_objeto ON emprestimos(objeto_id) WHERE estado IN ('Ativo','Atrasado');
CREATE TABLE IF NOT EXISTS renovacoes (
  id bigserial PRIMARY KEY,
  emprestimo_id bigint NOT NULL REFERENCES emprestimos(id) ON DELETE CASCADE,
  data text NOT NULL,
  dias integer NOT NULL,
  data_prevista_anterior text NOT NULL,
  data_prevista_nova text NOT NULL
);
CREATE TABLE IF NOT EXISTS devolucoes (
  id bigserial PRIMARY KEY,
  emprestimo_id bigint NOT NULL REFERENCES emprestimos(id) ON DELETE CASCADE,
  data text NOT NULL,
  estado text NOT NULL,
  foto text,
  origem text NOT NULL DEFAULT 'Normal'
);
CREATE TABLE IF NOT EXISTS avisos (
  id bigserial PRIMARY KEY,
  usuario_id bigint NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  emprestimo_id bigint NOT NULL REFERENCES emprestimos(id) ON DELETE CASCADE,
  data text NOT NULL,
  tipo text NOT NULL,
  n integer NOT NULL DEFAULT 0,
  lido boolean NOT NULL DEFAULT false,
  UNIQUE (emprestimo_id, data, tipo)
);
CREATE INDEX IF NOT EXISTS avisos_usuario ON avisos(usuario_id);
