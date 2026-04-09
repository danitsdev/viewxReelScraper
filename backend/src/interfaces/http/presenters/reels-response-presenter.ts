import type { AppError } from '../../../domain/errors.js'
import type { RecentReelsResult, ReelItem } from '../../../domain/reel.js'

export const presentRecentReels = (result: RecentReelsResult) => {
  return {
    profile: result.profile,
    analytics: result.analytics,
    reels: result.reels,
    fetchedAt: result.fetchedAt,
    source: result.source,
  }
}

export const presentReelDetail = (result: ReelItem) => {
  return {
    reel: result,
  }
}

export const presentError = (error: AppError) => {
  return {
    error: {
      code: error.code,
      message: error.message,
    },
  }
}
