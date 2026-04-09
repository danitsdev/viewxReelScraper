import { InvalidUsernameError } from '../../domain/errors.js'
import type { ProfileAnalytics, RecentReelsResult, ReelItem } from '../../domain/reel.js'
import type { CacheStore } from '../ports/cache-store.js'
import type { ReelsScraper } from '../ports/reels-scraper.js'

type Dependencies = {
  cache: CacheStore
  scraper: ReelsScraper
  cacheTtlSeconds: number
  detailCacheTtlSeconds: number
  detailEnrichCount: number
}

type Input = {
  username: string
}

const OVERVIEW_CACHE_VERSION = 'v4'
const DETAIL_CACHE_VERSION = 'v1'

export class GetRecentReelsOverviewUseCase {
  constructor(private readonly dependencies: Dependencies) {}

  async execute({ username }: Input): Promise<RecentReelsResult> {
    const normalizedUsername = normalizeUsername(username)
    const cacheKey = `reels-overview:${OVERVIEW_CACHE_VERSION}:${normalizedUsername}:20`

    const cached = await this.dependencies.cache.get<RecentReelsResult>(cacheKey)
    if (cached) {
      return {
        ...cached,
        source: 'cache',
      }
    }

    const result = await this.dependencies.scraper.getRecentReelsOverview({
      username: normalizedUsername,
      limit: 20,
    })

    const enrichedReels = await enrichOverviewReels(result.reels, this.dependencies)

    const response: RecentReelsResult = {
      ...result,
      reels: enrichedReels,
      analytics: buildProfileAnalytics(enrichedReels, result.profile.followersCount),
    }

    await this.dependencies.cache.set(cacheKey, response, this.dependencies.cacheTtlSeconds)
    void warmDetailCache(response.reels, this.dependencies)

    return response
  }
}

const enrichOverviewReels = async (reels: ReelItem[], dependencies: Dependencies) => {
  const enrichCount = resolveEnrichCount(reels.length, dependencies.detailEnrichCount)

  if (enrichCount === 0) {
    return reels
  }

  const details = await getReelDetailsCached(
    reels.slice(0, enrichCount).map((reel) => reel.shortcode),
    dependencies,
  )

  const detailMap = new Map<string, ReelItem>()
  for (const detail of details) {
    detailMap.set(detail.shortcode, detail)
  }

  return reels.map((reel) => {
    const detail = detailMap.get(reel.shortcode)
    return detail ? mergeReelData(reel, detail) : reel
  })
}

const warmDetailCache = async (
  reels: ReelItem[],
  dependencies: Dependencies,
) => {
  const startIndex = resolveEnrichCount(reels.length, dependencies.detailEnrichCount)
  const firstBatch = reels.slice(startIndex, startIndex + 4)

  await Promise.allSettled(
    firstBatch.map((reel) => getReelDetailCached(reel.shortcode, dependencies)),
  )
}

const getReelDetailCached = async (shortcode: string, dependencies: Dependencies) => {
  const cacheKey = `reel-detail:${DETAIL_CACHE_VERSION}:${shortcode}`
  const cached = await dependencies.cache.get<ReelItem>(cacheKey)

  if (cached) {
    return cached
  }

  const detail = await dependencies.scraper.getReelDetail({
    shortcode,
  })

  await dependencies.cache.set(cacheKey, detail, dependencies.detailCacheTtlSeconds)
  return detail
}

const getReelDetailsCached = async (shortcodes: string[], dependencies: Dependencies) => {
  const uniqueShortcodes = [...new Set(shortcodes)]
  const details = new Map<string, ReelItem>()
  const missingShortcodes: string[] = []

  for (const shortcode of uniqueShortcodes) {
    const cached = await dependencies.cache.get<ReelItem>(`reel-detail:${DETAIL_CACHE_VERSION}:${shortcode}`)

    if (cached) {
      details.set(shortcode, cached)
      continue
    }

    missingShortcodes.push(shortcode)
  }

  if (missingShortcodes.length > 0) {
    const fetchedDetails = dependencies.scraper.getReelDetails
      ? await dependencies.scraper.getReelDetails({ shortcodes: missingShortcodes })
      : await Promise.all(missingShortcodes.map((shortcode) => getReelDetailCached(shortcode, dependencies)))

    await Promise.all(
      fetchedDetails.map((detail) => dependencies.cache.set(
        `reel-detail:${DETAIL_CACHE_VERSION}:${detail.shortcode}`,
        detail,
        dependencies.detailCacheTtlSeconds,
      )),
    )

    for (const detail of fetchedDetails) {
      details.set(detail.shortcode, detail)
    }
  }

  return uniqueShortcodes
    .map((shortcode) => details.get(shortcode))
    .filter((detail): detail is ReelItem => Boolean(detail))
}

const resolveEnrichCount = (totalReels: number, configuredCount: number) => {
  if (configuredCount <= 0) {
    return 0
  }

  return Math.min(totalReels, configuredCount)
}

const mergeReelData = (overviewReel: ReelItem, detailReel: ReelItem): ReelItem => {
  return {
    ...overviewReel,
    ...detailReel,
    coverUrl: detailReel.coverUrl ?? overviewReel.coverUrl,
    caption: detailReel.caption ?? overviewReel.caption,
    views: detailReel.views ?? overviewReel.views,
    likes: detailReel.likes ?? overviewReel.likes,
    comments: detailReel.comments ?? overviewReel.comments,
    publishedAt: detailReel.publishedAt ?? overviewReel.publishedAt,
    isCrossPostedToFacebook: detailReel.isCrossPostedToFacebook ?? overviewReel.isCrossPostedToFacebook,
    hasFullDetails: detailReel.hasFullDetails || overviewReel.hasFullDetails,
  }
}

const buildProfileAnalytics = (reels: ReelItem[], followersCount: number | null): ProfileAnalytics => {
  return {
    reelsReturned: reels.length,
    averageViews: averageOf(reels.map((reel) => reel.views)),
    averageLikes: averageOf(reels.map((reel) => reel.likes)),
    averageComments: averageOf(reels.map((reel) => reel.comments)),
    averageEngagementRate: computeAverageEngagementRate(reels, followersCount),
    postingFrequencyPerWeek: computePostingFrequencyPerWeek(reels),
  }
}

const averageOf = (values: Array<number | null>) => {
  const defined = values.filter((value): value is number => value !== null)

  if (defined.length === 0) {
    return null
  }

  return Math.round(defined.reduce((total, value) => total + value, 0) / defined.length)
}

const computeAverageEngagementRate = (reels: ReelItem[], followersCount: number | null) => {
  if (!followersCount || followersCount <= 0) {
    return null
  }

  const engagementRates = reels
    .map((reel) => {
      if (reel.likes === null && reel.comments === null) {
        return null
      }

      return ((reel.likes ?? 0) + (reel.comments ?? 0)) / followersCount
    })
    .filter((value): value is number => value !== null)

  if (engagementRates.length === 0) {
    return null
  }

  return Number((engagementRates.reduce((total, value) => total + value, 0) / engagementRates.length).toFixed(4))
}

const computePostingFrequencyPerWeek = (reels: ReelItem[]) => {
  const timestamps = reels
    .map((reel) => (reel.publishedAt ? new Date(reel.publishedAt).getTime() : null))
    .filter((value): value is number => value !== null && Number.isFinite(value))
    .sort((left, right) => right - left)

  if (timestamps.length < 2) {
    return null
  }

  const newest = timestamps[0]
  const oldest = timestamps[timestamps.length - 1]
  const elapsedDays = Math.max((newest - oldest) / (1000 * 60 * 60 * 24), 1)
  const weeks = elapsedDays / 7

  return Number((timestamps.length / weeks).toFixed(1))
}

const normalizeUsername = (username: string) => {
  const sanitized = username.trim().replace(/^@/, '')

  if (!sanitized || !/^[a-zA-Z0-9._]+$/.test(sanitized)) {
    throw new InvalidUsernameError()
  }

  return sanitized.toLowerCase()
}
