import test from 'node:test'
import assert from 'node:assert/strict'

import { GetRecentReelsOverviewUseCase } from '../src/application/use-cases/get-recent-reels-overview.js'
import type { CacheStore } from '../src/application/ports/cache-store.js'
import type { ReelsScraper } from '../src/application/ports/reels-scraper.js'

test('builds overview analytics from scraper result', async () => {
  const cache = new InMemoryCacheStore()
  const scraper: ReelsScraper = {
    async getRecentReelsOverview() {
      return {
        profile: {
          username: 'nasa',
          displayName: 'NASA',
          bio: 'In our Moon era',
          avatarUrl: null,
          postsCount: 4705,
          followersCount: 1000,
          followingCount: 95,
        },
        reels: [
          {
            id: '1',
            shortcode: 'A',
            url: 'https://instagram.com/reel/A/',
            coverUrl: null,
            caption: null,
            views: 100,
            likes: 20,
            comments: 10,
            publishedAt: '2026-04-08T00:00:00.000Z',
            isCrossPostedToFacebook: null,
            hasFullDetails: false,
          },
          {
            id: '2',
            shortcode: 'B',
            url: 'https://instagram.com/reel/B/',
            coverUrl: null,
            caption: null,
            views: 200,
            likes: 30,
            comments: 20,
            publishedAt: '2026-04-01T00:00:00.000Z',
            isCrossPostedToFacebook: null,
            hasFullDetails: false,
          },
        ],
        fetchedAt: '2026-04-08T20:00:00.000Z',
        source: 'network',
      }
    },
    async getReelDetail() {
      throw new Error('not needed')
    },
  }

  const useCase = new GetRecentReelsOverviewUseCase({
    cache,
    scraper,
    cacheTtlSeconds: 300,
  })

  const result = await useCase.execute({ username: 'nasa' })

  assert.deepEqual(result.analytics, {
    reelsReturned: 2,
    averageViews: 150,
    averageLikes: 25,
    averageComments: 15,
    averageEngagementRate: 0.04,
    postingFrequencyPerWeek: 2,
  })
})

class InMemoryCacheStore implements CacheStore {
  private readonly values = new Map<string, unknown>()

  async get<T>(key: string): Promise<T | null> {
    return (this.values.get(key) as T | undefined) ?? null
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.values.set(key, value)
  }
}
