# Devlog: Who Follows Me?

## Versão 2.0.4 (Dezembro de 2026)

### Endurecimento de segurança (auditoria local da 2.0.3)
- Exportação CSV neutraliza formula injection: campo começando com `=`, `+`, `-`, `@`, tab ou CR ganha apóstrofo antes de ir para a planilha.
- Removida a host permission `i.instagram.com`, sem uso no código; resta só `www.instagram.com`. Removido também o `update_url` do manifest, pois a atualização é gerenciada pela Chrome Web Store.
- Foto de perfil só é aceita com esquema `https:` (`safeProfilePicUrl` em `contentScript.js` e `background.js`), na coleta e na renderização.
- `chrome.runtime.onMessage` no background rejeita remetente que não seja a própria extensão (`sender.id !== chrome.runtime.id`), além da validação de aba do Instagram que já existia no unfollow.

---
- Ficha reposicionada (pesquisa de concorrentes em 20/12/2026): nome/resumo EN e pt-BR com grátis sem limite e palavras-chave de busca, novo `_locales/es` para a loja listar espanhol, incluído no zip pelo `build-zip.js`.

## Versão 2.0.3 (Dezembro de 2026)

### Ficha da loja localizada
- Nome e resumo da Chrome Web Store em inglês e português via `_locales/en` e `_locales/pt_BR`, com `default_locale` e `homepage_url` para a página do projeto.
- `build-zip.js` passou a incluir os arquivos de locale no pacote.

---

## Versão 2.0.2 (Dezembro de 2026)

### Correções no fluxo de unfollow e anti-bloqueio
- Atualizado o header `X-ASBD-ID` de `129477` para `359341` em `contentScript.js` e `background.js`. Com o valor antigo, os endpoints de amizade do Instagram devolviam a casca HTML da aplicação (`200 OK`) em vez de JSON.
- Criada a ponte `main-world-unfollow` no `background.js` via `chrome.scripting.executeScript({ world: "MAIN" })`. As requisições `POST` em `/api/v1/friendships/destroy/<id>/` agora saem do contexto principal da aba (`Origin` e `Sec-Fetch-Site` nativos do `instagram.com`) com `fb_dtsg`, `jazoest`, `lsd`, `X-Web-Session-ID` e atualização dinâmica de `X-IG-WWW-Claim`, além de fallback GraphQL autenticado (`usePolarisUnfollowMutation`).
- Validação explícita de `friendship_status.following === false` (e checagem complementar na lista quando omitido) antes de contabilizar a remoção, atualizando `totalFollowing` e estatísticas locais na hora.
- Removido o disparo automático de `/api/v1/users/web_profile_info/` na rolagem e no hover das linhas, eliminando erros `404` no console e reduzindo o volume de requisições paralelas.
- Adicionado intervalo com variação aleatória (`350-700ms`) entre os blocos de 200 IDs no `show_many`, ampliação do limite de segurança de paginação de 100 para 1.000 páginas e redução de re-renderizações intermediárias durante a varredura.
- Interrupção imediata do unfollow em lote ao receber HTTP `429`, `feedback_required` ou `challenge_required`, somada a pausas automáticas de 12 a 20 segundos a cada 12 remoções em lotes maiores.
- Novos recursos de seleção na lista: botão **Lote seguro (15)** nas Ações Rápidas e seleção por intervalo segurando `Shift` ao clicar nos checkboxes.
- Alinhamento da documentação e metadados do pacote com a licença `Apache-2.0`.

---

## Versão 2.0.1 (Hotfix)

### Correções na leitura de listas
- O endpoint GraphQL antigo por `query_hash` passou a responder `200 OK` com `count` preenchido e `edges` vazias, fazendo a varredura terminar zerada sem acusar erro.
- A coleta migrou para os endpoints REST usados pela interface web do Instagram: `/api/v1/friendships/<id>/following/` e `/followers/` com paginação por `max_id`.
- A checagem de reciprocidade passou a consultar `/api/v1/friendships/show_many/` em lotes de 200 IDs, mantendo fallback automático para paginação completa de seguidores caso o `show_many` não responda.
- Mesma correção replicada no agendador automático em `background.js`, com barra de progresso separada entre leitura (~70%) e verificação de reciprocidade (~30%).

---

## Versão 2.0.0

### Novas funcionalidades
- Agendamento em segundo plano com `chrome.alarms` por intervalo de horas (1h a 24h), horário diário fixo ou dias da semana selecionados.
- Rastreador de seguidores perdidos (*Lost Followers*) comparando snapshots persistidos, com filtro dedicado e tempo relativo em cada perfil.
- Notificações nativas do navegador e contador numérico no ícone da extensão ao detectar novos unfollows.
- Painel de métricas com taxa de reciprocidade, gráficos de composição da conta e exportação em JSON.
- Proteção e desproteção em lote (*Bulk Whitelist*), filtro por porte de conta e filtro para perfis sem foto de perfil.
- Atalhos de teclado (`/` para focar na busca e `Esc` para fechar janelas) e script `npm run build:zip` para empacotamento da loja.
- Tema escuro inspirado na paleta do Discord (`#1e1f22`, `#2b2d31`, `#313338`, `#5865F2`, `#23A55A`), barra de filtros alinhada em linha única e seletor de idiomas compacto (Português, Inglês e Espanhol).

---

## Versão 1.0.0 (Fevereiro de 2026)

- Interface modal integrada ao Instagram com carregamento da lista, filtros por reciprocidade, contas privadas e verificadas.
- Exportação CSV/JSON, cópia de `@usuários`, notas por perfil, whitelist local em `chrome.storage.local` escopada por conta, modo simulação, modo seguro e relatório da sessão.
- Restrição de permissões no `manifest.json` e validação estrita de `URL.hostname` antes de injetar scripts na aba.
