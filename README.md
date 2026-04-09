# ViewX Reels Intelligence

Aplicacao full-stack para analisar os 20 Reels mais recentes de um perfil publico do Instagram.

O projeto foi pensado para o fluxo pedido no desafio: clonar o repositorio, rodar `docker compose up` e testar sem configuracao manual adicional.

## Como rodar

```bash
docker compose up
```

URLs:

- Frontend: `http://localhost:5555`
- Backend: `http://localhost:3333`
- Healthcheck: `http://localhost:3333/api/health`

## O que a aplicacao entrega

Para um `@username` publico, a aplicacao retorna:

- resumo do perfil: nome, bio, avatar, selo de verificado, followers, following e posts
- os 20 Reels mais recentes
- metricas por Reel: views, likes, comments e publishedAt quando disponiveis
- legenda quando o Instagram expoe o dado
- analytics agregadas no topo da tela
- exportacao CSV
- modal de detalhe com player nativo quando `videoUrl` esta disponivel

## Stack

- Backend: `Node.js`, `TypeScript`, `Fastify`
- Frontend: `React`, `Vite`, `Tailwind CSS`
- Scraper: `Playwright`, `playwright-extra`, `puppeteer-extra-plugin-stealth`
- Infra: `Docker`, `Docker Compose`, `Redis`, `nginx`
- Package manager: `pnpm`

Escolhi `Node.js + TypeScript` porque ja tenho mais fluidez com esse ecossistema. Isso me permitiu investir mais tempo no problema central do desafio: scraping real, contrato da API e performance ponta a ponta.

## Priorizacao

O desafio deixava claro que nao daria tempo de fazer frontend e backend perfeitamente. A prioridade desta entrega foi:

1. scraper real sem autenticacao manual
2. API resiliente e performatica
3. frontend claro o suficiente para demonstrar bem o produto

## Arquitetura

```text
backend/src/
  domain/
  application/
    ports/
    use-cases/
  infrastructure/
    cache/
    scraper/
  interfaces/
    http/
```

A estrutura e pragmatica: isola scraping, cache e contrato HTTP sem adicionar complexidade desnecessaria.

## API

### `GET /api/health`

```json
{
  "service": "viewx-reels-backend",
  "status": "ok"
}
```

### `GET /api/reels/:username`

Exemplo resumido:

```json
{
  "profile": {
    "username": "loud_caiox",
    "displayName": "Caio da Rocha Amado",
    "isVerified": true,
    "avatarUrl": "https://...jpg",
    "bio": "...",
    "postsCount": 878,
    "followersCount": 5432902,
    "followingCount": 1688
  },
  "analytics": {
    "reelsReturned": 20,
    "averageViews": 4810096,
    "averageLikes": 322181,
    "averageComments": 1230,
    "averageEngagementRate": 0.0595,
    "postingFrequencyPerWeek": 5.2
  },
  "reels": [
    {
      "shortcode": "DW2OlRajSJk",
      "url": "https://www.instagram.com/reel/DW2OlRajSJk/",
      "coverUrl": "https://...jpg",
      "videoUrl": "https://...mp4",
      "caption": "nao tem como ficar parado",
      "views": 2146254,
      "likes": 143601,
      "comments": 880,
      "publishedAt": "2026-04-07T22:32:15.000Z",
      "isCrossPostedToFacebook": false,
      "hasFullDetails": true
    }
  ],
  "fetchedAt": "2026-04-09T07:18:47.360Z",
  "source": "network"
}
```

### `GET /api/reel/:shortcode`

Retorna o detalhe de um Reel individual no mesmo formato de item.

## Estrategia de scraping

O scraper nao usa API oficial nem servico terceiro.

Fluxo principal:

1. abre `/{username}/reels/` com Playwright
2. reaproveita os dados de perfil que a propria pagina dispara
3. usa `web_profile_info` quando precisa garantir contagens, avatar e selo de verificado
4. tenta buscar a lista de Reels por `POST /api/v1/clips/user/`
5. cai para `graphql/query` quando o caminho principal nao for suficiente
6. enriquece os Reels com detalhe por `shortcode` em lote

Na pratica, isso combina a robustez do Playwright com os endpoints internos mais eficientes que o proprio Instagram usa no browser.

## Performance e cache

Melhorias aplicadas durante o desenvolvimento:

- remocao de esperas fixas desnecessarias
- bloqueio de recursos pesados no browser
- reutilizacao do browser entre requests
- resolucao de perfil e paginação rodando em paralelo
- `pnpm` com cache de store no build
- `Redis` no `docker compose` para cache compartilhado e rate limit store

TTLs atuais:

- `OVERVIEW_CACHE_TTL_SECONDS=1800`
- `DETAIL_CACHE_TTL_SECONDS=1800`

## Trade-offs e limitacoes

### Sem login manual

Eu preferi seguir a regra principal do desafio ao pe da letra: clonar o repo, rodar `docker compose up` e testar.

Por isso, nao escolhi uma estrategia baseada em cookies de sessao em `.env`, mesmo que isso pudesse simplificar parte do scraping em um produto real.

### Facebook cross-post

`isCrossPostedToFacebook` continua conservador por escolha.

Em modo logged-out, o Instagram nao expoe um sinal confiavel e consistente de cross-post em todos os casos. Preferi falso negativo a falso positivo.

### Variacao por perfil

Nem todo perfil responde igual.

Em testes reais, alguns perfis responderam perto de 5s, enquanto outros passaram de 19s. Os logs mostraram que, nesses casos ruins, o gargalo estava na propria paginacao do Instagram, nao no parser nem no fetch do perfil.

### Player no modal

O player final ficou em `<video>` nativo usando `videoUrl` vinda do payload interno do Instagram.

Eu descartei `iframe` do Instagram porque ele ficava com moldura, exigia clique extra e dava pouco controle visual. O player atual entrega experiencia melhor, mas ainda depende de URLs temporarias do CDN do Instagram.

## Uso de IA

Usei IA como acelerador de exploracao, implementacao e refino.

Ela ajudou em:

- scaffolding do projeto
- exploracao de payloads do Instagram
- iteracao rapida em parser, UI e Docker
- refino de testes e contratos

O que foi validado ou decidido manualmente:

- escolha final da stack
- priorizacao do backend
- estrategia final sem login manual
- medições de performance reais por perfil
- decisao de manter heuristica conservadora para Facebook

## Estado final

O projeto esta pronto para o fluxo de avaliacao pedido no desafio:

- sobe com `docker compose up`
- frontend e backend tem healthcheck
- nao depende de `.env` para funcionar
- entrega 20 Reels com scraper real
- documenta claramente as escolhas e limitacoes da entrega
