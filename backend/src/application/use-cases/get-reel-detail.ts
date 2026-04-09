import { InvalidShortcodeError } from '../../domain/errors.js'
import type { ReelItem } from '../../domain/reel.js'
import type { CacheStore } from '../ports/cache-store.js'
import type { ReelsScraper } from '../ports/reels-scraper.js'

type Dependencies = {
  cache: CacheStore
  scraper: ReelsScraper
  cacheTtlSeconds: number
}

type Input = {
  shortcode: string
}

const DETAIL_CACHE_VERSION = 'v1'

export class GetReelDetailUseCase {
  constructor(private readonly dependencies: Dependencies) {}

  async execute({ shortcode }: Input): Promise<ReelItem> {
    const normalizedShortcode = normalizeShortcode(shortcode)
    const cacheKey = `reel-detail:${DETAIL_CACHE_VERSION}:${normalizedShortcode}`

    const cached = await this.dependencies.cache.get<ReelItem>(cacheKey)
    if (cached) {
      return cached
    }

    const result = await this.dependencies.scraper.getReelDetail({
      shortcode: normalizedShortcode,
    })

    await this.dependencies.cache.set(cacheKey, result, this.dependencies.cacheTtlSeconds)

    return result
  }
}

const normalizeShortcode = (shortcode: string) => {
  const sanitized = shortcode.trim()

  if (!sanitized || !/^[a-zA-Z0-9_-]+$/.test(sanitized)) {
    throw new InvalidShortcodeError()
  }

  return sanitized
}
