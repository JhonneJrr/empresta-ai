# Registro de testes (produção: https://empresta-ai-e2l0.onrender.com)

Como rodar: `node scripts/bateria.mjs <url>` (API, 54 conferências) e
`npm i --no-save puppeteer-core && node scripts/ui-bateria.mjs <url>` (interface, 31 conferências, Chrome headless).
`npm test` roda os testes de integração (precisam de Postgres em `DATABASE_URL`).

## Bloco 1 — API (01/12/2026) — feito
Testado: cadastro/login/validações, tokens inválidos (lixo, assinatura trocada, alg none, esquema errado, token na URL),
objetos, amigos, empréstimo (datas, prazos, estado de saída, corrida simultânea), renovação, prazo, data simulada
(tolerância, atraso, avisos, volta no tempo), devolução, dano/desfecho/contestação, perda, silenciar, exclusão no dia,
bloqueio, arquivar/excluir, LGPD, isolamento entre usuários (18 rotas × id de outro usuário = 404), ids malformados,
fotos (PNG ok; svg/gif/texto rejeitados; 9 MB ok; 11 MB rejeitado; 30 MB = 413), JSON quebrado, cabeçalhos, limite de login, demo.
Quebrou e foi corrigido:
- POST/DELETE sem corpo com `Content-Type: json` davam 400 ("Requisição inválida") — afetava perda, arquivar, desarquivar, desbloquear, excluir e remover dados na interface.
- Foto de 9 MB era recusada (limite do corpo 8 MB; spec diz 10 MB).
- Data simulada aceitava ano 9999 / 0001.
- Prefixo de id errado (`o5` em rota de empréstimo) era aceito.
- Empréstimo sem objeto/amigo respondia 404 em vez de 422 "Informe o objeto/amigo".
- Sem cabeçalhos de segurança (agora nosniff, X-Frame-Options, Referrer-Policy, CSP).
- Limite de login era 30/min por IP para todos (travava testes e travaria turma no mesmo Wi-Fi): agora 10/min por IP+e-mail, demo com folga.

## Bloco 2 — Interface (01/12/2026) — feito
Testado (Chrome headless, 390×800 e outros): entrada/cadastro/erros, token inválido, demo, sair e privacidade entre contas, reload mantém sessão,
cold start simulado (502 no health → "Acordando o servidor…"), requisição lenta, sem conexão, objeto (erros, XSS no nome, foto válida/ inválida),
amigo (erros, telefone, nome repetido), empréstimo (alerta RN24, prazos, sem prazo), renovar, definir prazo, data simulada, avisos, notificações negadas,
devolução com dano, desfecho, contestação, Inutilizado→arquivar, perda, silenciar, bloqueio, arquivar/excluir, LGPD, restaurar exemplo,
layout 360×640, 390×844, 768×1024, 1280×800 (sem rolagem horizontal, botões ≥ 40 px), console sem erros nem violações de CSP.
Resultado em produção após correções: API 54/54, interface 31/31.

## Bloco 3 — Cold start real (Render dormindo) — ver abaixo

## Fase 3 — Entrada animada (Motion) + pré-carga (01/12/2026)

- Implementado: splash/esqueleto animado, transição pós-login, animação da tela de entrada, ping antecipado no `<head>`, preload do Motion e das fontes, gzip/br, respeito a `prefers-reduced-motion`.
- Testes novos na bateria de UI: tela de entrada imediata com servidor dormindo (502 simulado), pré-carga (health antes, Motion 1x, sem erros de console/CSP), splash no primeiro quadro quando logado, splash visível enquanto `/estado` demora, transição pós-login, movimento reduzido (0 animações rodando).
- Ajuste de testes: esperar o fim do splash antes de interagir. Ajuste de produto: o splash deixa de capturar toques durante a saída.
