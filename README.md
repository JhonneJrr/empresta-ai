# Empresta Aí

Registre o que você emprestou, para quem e até quando. Esta versão é um **webapp com backend e banco**:
API em Fastify, Postgres (Neon) e o mesmo visual do protótipo aprovado, agora lendo e gravando pela API.

- **Protótipo original** (um HTML só, `localStorage`, sem servidor): `empresta-ai-jhonnejefferson.html`, publicado no GitHub Pages.
- **Webapp**: `public/index.html` (front) + `src/` (API). As regras são as da `spec.md` (MVP; o que está `[v2]` não entra).

## Rodar local

```bash
npm install
cp .env.example .env   # preencha DATABASE_URL (Postgres) e JWT_SECRET
npm run dev            # http://localhost:3000
npm test               # precisa de DATABASE_URL; cria e apaga contas próprias
```

## Como funciona

| Camada | O que tem |
|---|---|
| `public/index.html` | Telas do protótipo + entrar/criar conta + tela "acordando o servidor". O navegador guarda só o token de acesso. |
| `src/app.js` | Rotas REST em `/api`, autenticação (e-mail + senha com scrypt, token JWT de 30 dias) e entrega do front. |
| `src/servicos.js` | Casos de uso e regras de negócio (RN/HU), conferidas no servidor com os textos de erro da spec. |
| `src/dominio.js` | Datas, estados, geração de avisos e validações puras. |
| `src/schema.sql` | Tabelas: usuários, objetos, amigos, empréstimos, renovações, devoluções, avisos (criadas na subida). |

Toda escrita roda numa transação que trava o usuário, recalcula atrasos e avisos pela data (simulada) dele e devolve o estado completo.
O índice único `emprestimo_aberto_por_objeto` impede dois empréstimos em aberto do mesmo objeto, mesmo com cliques simultâneos.

### Rotas principais (todas exigem `Authorization: Bearer <token>`, menos `/auth/*` e `/health`)

`POST /api/auth/cadastro` · `POST /api/auth/login` · `GET /api/estado` ·
`POST/PUT/DELETE /api/objetos[/:id]` · `POST /api/objetos/:id/(arquivar|desarquivar)` ·
`POST/PUT/DELETE /api/amigos[/:id]` · `POST /api/amigos/:id/(bloquear|desbloquear|arquivar|desarquivar|remover-dados)` ·
`POST /api/emprestimos` · `POST /api/emprestimos/:id/(renovar|prazo|devolucao|perda)` ·
`PUT /api/emprestimos/:id/(desfecho|contestacao|silenciar)` · `DELETE /api/emprestimos/:id` ·
`PUT /api/data` · `POST /api/avisos/ler` · `PUT /api/config` · `POST /api/exemplo`

Erros de validação voltam como `422 { erros: { campo: "texto da spec" } }`; regra violada como `409 { erro: "..." }`.

### Data simulada

O controle de data (−1, +1, +7 dias, Hoje) continua, como no protótipo, para demonstrar atrasos e avisos. Ela é guardada por usuário no servidor.

### Conta de demonstração

`demo@empresta.ai` / `demo1234` (botão "Entrar na conta de demonstração"). Só tem dados fictícios e é recriada sozinha a cada dia novo.

## Deploy

Render (plano gratuito) com deploy automático a cada push na `main`; variáveis `DATABASE_URL`, `JWT_SECRET` e `NODE_VERSION=22`.
O plano gratuito **dorme após ~15 min sem acesso** e a primeira visita leva cerca de 30 a 60 s; o front mostra "Acordando o servidor…".
O banco é um projeto Neon exclusivo do Empresta Aí.

## Fora desta versão (v2 da spec e extras)

Itens com devolução parcial, reaparecimento de objeto perdido, sugestão automática de bloqueio, backup em arquivo, notificações push reais
(os avisos aparecem na tela Avisos), recuperação de senha por e-mail.

## Entrada animada e pré-carga (Motion)

- `public/vendor/motion.js` é a biblioteca [Motion](https://motion.dev) empacotada (só `animate` e `stagger`). Para regerar: `npm run build:motion` (o arquivo gerado é versionado, o Render não precisa buildar nada).
- **Antes do login:** o `<head>` já dispara o ping em `/api/health` (com novas tentativas a cada 3 s) para acordar o servidor/banco do plano gratuito, faz `preload` do Motion e da folha de fontes. A tela de entrada aparece na hora, com a linha "Preparando o servidor…"; entrar espera o ping terminar.
- **Depois do login (ou ao reabrir logado):** a tela de entrada some, um splash com esqueleto animado cobre o carregamento do `/estado` (mínimo ~0,9 s para não piscar) e o app entra por baixo com fade/deslize.
- **`prefers-reduced-motion`:** sem animações; os estados finais são aplicados direto.
- As respostas passam por gzip/brotli (`@fastify/compress`).
