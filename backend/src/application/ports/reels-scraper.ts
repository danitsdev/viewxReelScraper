import type { RecentReelsResult, ReelItem } from '../../domain/reel.js'

export type ScrapeRecentReelsOverviewInput = {
  username: string
  limit: number
}

export type ScrapeRecentReelsOverviewResult = Omit<RecentReelsResult, 'source' | 'analytics'> & {
  source: Extract<RecentReelsResult['source'], 'network' | 'html-fallback'>
}

export type ScrapeReelDetailInput = {
  shortcode: string
}

export interface ReelsScraper {
  getRecentReelsOverview(input: ScrapeRecentReelsOverviewInput): Promise<ScrapeRecentReelsOverviewResult>
  getReelDetail(input: ScrapeReelDetailInput): Promise<ReelItem>
  getReelDetails?(input: { shortcodes: string[] }): Promise<ReelItem[]>
}
