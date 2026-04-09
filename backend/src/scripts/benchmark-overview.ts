import { performance } from 'node:perf_hooks'

import { GetRecentReelsOverviewUseCase } from '../application/use-cases/get-recent-reels-overview.js'
import { MemoryCacheStore } from '../infrastructure/cache/memory-cache.js'
import { InstagramPlaywrightScraper } from '../infrastructure/scraper/instagram-playwright-scraper.js'
import { PlaywrightBrowserManager } from '../infrastructure/scraper/playwright-browser-manager.js'

const username = process.argv[2]?.trim().replace(/^@/, '') || 'devcelio'
const strategies = [
  { label: 'none', detailEnrichCount: 0 },
  { label: 'first-4', detailEnrichCount: 4 },
  { label: 'all-20', detailEnrichCount: 20 },
]

const results = []

for (const strategy of strategies) {
  const cache = new MemoryCacheStore()
  const browserManager = new PlaywrightBrowserManager()
  const scraper = new InstagramPlaywrightScraper(browserManager)
  const useCase = new GetRecentReelsOverviewUseCase({
    cache,
    scraper,
    cacheTtlSeconds: 60 * 5,
    detailCacheTtlSeconds: 60 * 30,
    detailEnrichCount: strategy.detailEnrichCount,
  })

  const start = performance.now()
  const response = await useCase.execute({ username })
  const durationMs = performance.now() - start

  results.push({
    strategy: strategy.label,
    durationMs: Number(durationMs.toFixed(0)),
    reelsReturned: response.reels.length,
    captionsReady: response.reels.filter((reel) => Boolean(reel.caption)).length,
    publishedAtReady: response.reels.filter((reel) => Boolean(reel.publishedAt)).length,
    fullDetailsReady: response.reels.filter((reel) => reel.hasFullDetails).length,
  })

  await browserManager.close()
}

console.log(JSON.stringify({ username, results }, null, 2))
