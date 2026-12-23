# Who Follows Me?

English: [README.md](README.md) | [Página do projeto](https://perciocastelo.com.br/projetos/br/who-follows-me.html) | [Chrome Web Store](https://chromewebstore.google.com/detail/who-follows-me/ecfokafaabljgocaeheiejiffmdhbgll) | [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/who-follows-me-instagram/fheodjnfdpgedfhcocfmmmjpognglcbe) | [Releases](https://github.com/sr00t3d/who-follows-me/releases)

![Licença](https://img.shields.io/github/license/sr00t3d/who-follows-me) ![JavaScript](https://img.shields.io/badge/language-JavaScript-green.svg) ![Versão](https://img.shields.io/badge/version-2.0.7-blue.svg)

<img width="700" src="who-follows-me-cover.webp" alt="Capa Who Follows Me" />

**Who Follows Me?** é uma extensão de código aberto para Chrome, Edge e Firefox (Manifest V3) que identifica quem não segue você de volta no Instagram. Tudo roda localmente na sessão ativa do navegador, sem servidor externo, sem pedir senha e sem telemetria de terceiros.

Boa parte das ferramentas desse tipo pede login e senha da conta ou dispara rajadas de requisições até gerar bloqueio temporário. Aqui a leitura respeita intervalos com variação aleatória, salva snapshots em `chrome.storage.local` isolados por ID de conta e aplica travas de segurança antes que um lote de remoções passe do limite.


## Início rápido

**Instalar:** [Chrome Web Store](https://chromewebstore.google.com/detail/who-follows-me/ecfokafaabljgocaeheiejiffmdhbgll) ou [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/who-follows-me-instagram/fheodjnfdpgedfhcocfmmmjpognglcbe) (versão Firefox em revisão no Mozilla Add-ons; pacotes manuais dos três navegadores na página de [Releases](https://github.com/sr00t3d/who-follows-me/releases)) — ou manualmente: `git clone https://github.com/sr00t3d/who-follows-me.git`, abra `chrome://extensions/`, ative o Modo do desenvolvedor e clique em **Carregar sem compactação** na pasta clonada. Depois entre no instagram.com e clique no ícone da extensão. Detalhes completos em [Instalação](#instalação) abaixo.

## O que mudou na versão 2.0.7

- Filtros de verificados, privados e sem foto, copiar só os perfis marcados e exportar Excel (.xlsx) da lista visível — gerado localmente, sem biblioteca externa.
- Cópia completa e restauração: histórico, protegidos, notas e configurações num arquivo JSON guardado por você.
- Painel lateral (Chrome/Edge) e barra lateral (Firefox) com a lista da última análise ao lado do Instagram.
- A 2.0.6 trouxe o gráfico de histórico das análises e a exportação em TXT.

## O que mudou na versão 2.0.5

- Aba Perdidos corrigida: a lista agora mostra quem deixou de te seguir mesmo que você não siga mais a pessoa (antes o contador mostrava um número e a lista vinha vazia), e quem volta a te seguir sai do histórico na análise seguinte.
- Fotos de perfil expiradas não aparecem mais quebradas: no lugar, um círculo com a inicial do nome de usuário.
- Pacote Firefox (`build-firefox.js`, background em event page, nenhuma coleta de dados declarada) e ficha no Microsoft Edge, com os mesmos recursos. Edge publicado; Firefox em revisão no Mozilla Add-ons.

Também na linha 2.0.4: interface em linguagem simples em português, inglês e espanhol, primeiros passos em três etapas por conta, importação do arquivo oficial de dados do Instagram (ZIP/JSON) sem nenhuma requisição e sem remoção no modo arquivo, retomada de análise interrompida, acessibilidade básica, testes automatizados com CI e botão de copiar diagnóstico sem nome de perfil.

## O que mudou na versão 2.0.4

Endurecimento de segurança a partir de auditoria local da 2.0.3 (que localizou a ficha da Chrome Web Store em inglês e português):

- A exportação CSV agora neutraliza formula injection de planilha em nomes de perfil e notas.
- Removida a permissão de host `i.instagram.com`, que não era usada; a extensão pede acesso só a `www.instagram.com`.
- URLs de foto de perfil só são aceitas via `https:` antes de exibir ou salvar.
- O worker de segundo plano agora rejeita mensagens que não venham da própria extensão.
- Ficha da loja reposicionada após pesquisa de concorrentes: grátis sem limite de perfis na frente, título pt-BR com as palavras que o pessoal busca e novo locale espanhol da loja (`_locales/es`), combinando com a interface ES que já existia.

## O que mudou na versão 2.0.2

O Instagram alterou o roteamento web e a validação anti-CSRF nas ações de amizade: a rota antiga `/api/v1/web/friendships/<id>/unfollow/` passou a responder `404` e o header legado `X-ASBD-ID: 129477` fazia o servidor devolver HTML em vez de JSON. A versão 2.0.2 corrige o fluxo de remoção e reduz chamadas desnecessárias:

- Atualização do `X-ASBD-ID` para `359341` nas consultas REST e no worker de segundo plano.
- Ponte de execução no `MAIN` world da aba (`chrome.scripting.executeScript`) em `background.js`, enviando `Origin` e `Sec-Fetch-Site` nativos da página junto com `fb_dtsg`, `jazoest`, `lsd`, `X-Web-Session-ID` e `X-IG-WWW-Claim` em `/api/v1/friendships/destroy/<id>/`, com fallback autenticado em GraphQL (`usePolarisUnfollowMutation`).
- Confirmação real da remoção via `friendship_status.following === false` e atualização imediata dos contadores na tela sem exigir nova varredura.
- Fim das chamadas automáticas para `web_profile_info` durante rolagem e hover, zerando erros `404` no console e aliviando o limite de requisições da sessão.
- Intervalo aleatório (`350-700ms`) entre lotes do `show_many`, aumento do teto de páginas de 100 para 1.000 em contas maiores e menos re-renderizações intermediárias durante a leitura.
- Parada imediata do lote ao detectar `429`, `feedback_required` ou `challenge_required`, além de pausas automáticas de 12 a 20 segundos a cada 12 remoções.
- Novo atalho **Lote seguro (15)** nas Ações Rápidas e seleção de intervalo com `Shift + Clique` na lista.

Na versão 2.0.1, a coleta já havia migrado do antigo `query_hash` GraphQL (que passou a retornar listas vazias) para `/api/v1/friendships/<id>/following/` e `/api/v1/friendships/show_many/` com fallback automático paginando `/followers/`.

## Funcionalidades

- Varreduras agendadas em segundo plano via `chrome.alarms` (por intervalo de horas, horário fixo diário ou dias da semana), com notificações nativas e contador no ícone da extensão quando alguém deixa de seguir você.
- Histórico de seguidores perdidos (*Lost Followers*) comparando snapshots consecutivos com horário relativo no card.
- Painel de métricas com taxa de reciprocidade, proporção de mútuos, contas privadas, verificadas e perfis sem foto.
- Lista de proteção (*whitelist*) e notas por perfil salvas localmente, com proteção em lote e backup/restauração em JSON.
- Filtros por não-seguidores, mútuos, perdidos, protegidos, com nota, verificados, privados, avatar padrão e faixa de seguidores.
- Modo seguro, modo simulação (*dry run*), ajuste fino de atrasos e fila para reprocessar falhas.
- Exportação de relatórios em CSV e JSON.
- Tema claro e tema escuro inspirado na paleta do Discord, com interface em Português, Inglês e Espanhol.

## Instalação

### Lojas dos navegadores

- Chrome Web Store: https://chromewebstore.google.com/detail/who-follows-me/ecfokafaabljgocaeheiejiffmdhbgll
- Microsoft Edge Add-ons: https://microsoftedge.microsoft.com/addons/detail/who-follows-me-instagram/fheodjnfdpgedfhcocfmmmjpognglcbe
- Firefox Add-ons: em revisão; até aprovar, use o pacote Firefox das [Releases](https://github.com/sr00t3d/who-follows-me/releases) ou carregue temporariamente em `about:debugging`.

### Instalação manual (modo desenvolvedor)

1. Clone este repositório:
   ```bash
   git clone https://github.com/sr00t3d/who-follows-me.git
   ```
2. Abra `chrome://extensions/` no Chrome, Brave, Edge ou Opera.
3. Ative a chave **Modo do desenvolvedor** no canto superior direito.
4. Clique em **Carregar sem compactação** e escolha a pasta `who-follows-me`.

Para validar a sintaxe e gerar o pacote `.zip` localmente:

```bash
npm run check
npm run build:zip        # pacote Chrome/Edge
node build-firefox.js    # pacote Firefox
```

## Como usar

1. Entre na sua conta em [instagram.com](https://www.instagram.com).
2. Clique no ícone do **Who Follows Me?** na barra do navegador (se você estiver em outra aba, ele abre o Instagram primeiro).
3. Aguarde as duas etapas da leitura (coleta de quem você segue e checagem de reciprocidade) e use os filtros ou exporte os dados.
4. Antes de remover em lote, proteja os perfis que deseja manter ou teste a seleção com o **Modo simulação** marcado.

## Stack técnica

- JavaScript puro (ES2022+)
- Chrome Extension Manifest V3 (`scripting`, `storage`, `alarms`, `notifications`)
- CSS3 com variáveis de tema e lista virtualizada

## Licença

Distribuído sob a licença [Apache License 2.0](LICENSE).

---
*Aviso: Projeto independente, sem vínculo, autorização ou endosso do Instagram ou da Meta Platforms, Inc.*
