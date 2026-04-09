import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import Fastify from 'fastify'
import { Redis } from 'ioredis'

import { GetReelDetailUseCase } from './application/use-cases/get-reel-detail.js'
import { GetRecentReelsOverviewUseCase } from './application/use-cases/get-recent-reels-overview.js'
import { MemoryCacheStore } from './infrastructure/cache/memory-cache.js'
import { RedisCacheStore } from './infrastructure/cache/redis-cache.js'
import { InstagramPlaywrightScraper } from './infrastructure/scraper/instagram-playwright-scraper.js'
import { PlaywrightBrowserManager } from './infrastructure/scraper/playwright-browser-manager.js'
import { GetReelDetailController } from './interfaces/http/controllers/get-reel-detail-controller.js'
import { GetReelsController } from './interfaces/http/controllers/get-reels-controller.js'
import { registerRoutes } from './interfaces/http/routes.js'

export const buildApp = async () => {
  const app = Fastify({
    logger: true,
  })

  const redisUrl = process.env.REDIS_URL
  const redis = redisUrl ? new Redis(redisUrl) : undefined
  const overviewCacheTtlSeconds = parsePositiveIntegerEnv(process.env.OVERVIEW_CACHE_TTL_SECONDS, 60 * 30)
  const detailCacheTtlSeconds = parsePositiveIntegerEnv(process.env.DETAIL_CACHE_TTL_SECONDS, 60 * 30)

  await app.register(cors, {
    origin: true,
  })

  await app.register(rateLimit, {
    redis,
    max: 100,
    timeWindow: '15 minutes',
    allowList: ['127.0.0.1'], // Optional bypass for localhost
  })

  const cache = redis ? new RedisCacheStore(redis) : new MemoryCacheStore()
  const browserManager = new PlaywrightBrowserManager()
  const scraper = new InstagramPlaywrightScraper(browserManager)
  const detailEnrichCount = parseDetailEnrichCount(process.env.OVERVIEW_DETAIL_ENRICH_COUNT)

  const getRecentReelsUseCase = new GetRecentReelsOverviewUseCase({
    cache,
    scraper,
    cacheTtlSeconds: overviewCacheTtlSeconds,
    detailCacheTtlSeconds,
    detailEnrichCount,
  })
  const getReelDetailUseCase = new GetReelDetailUseCase({
    cache,
    scraper,
    cacheTtlSeconds: detailCacheTtlSeconds,
  })

  const getReelsController = new GetReelsController(getRecentReelsUseCase)
  const getReelDetailController = new GetReelDetailController(getReelDetailUseCase)

  app.addHook('onClose', async () => {
    if (redis) {
      await redis.quit()
    }
    await browserManager.close()
  })

  registerRoutes(app, {
    getReelsController,
    getReelDetailController,
  })

  return app
}

const parseDetailEnrichCount = (value: string | undefined) => {
  return parsePositiveIntegerEnv(value, 20, {
    allowZero: true,
  })
}

const parsePositiveIntegerEnv = (
  value: string | undefined,
  fallback: number,
  options?: { allowZero?: boolean },
) => {
  if (!value) {
    return fallback
  }

  const parsed = Number(value)
  const minimumValue = options?.allowZero ? 0 : 1

  if (!Number.isFinite(parsed) || parsed < minimumValue) {
    return fallback
  }

  return Math.floor(parsed)
}
