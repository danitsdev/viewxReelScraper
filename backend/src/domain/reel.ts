export type ReelSource = 'network' | 'html-fallback' | 'cache'

export type ProfileSummary = {
  username: string
  displayName: string | null
  isVerified: boolean | null
  categoryLabel: string | null
  bio: string | null
  avatarUrl: string | null
  postsCount: number | null
  followersCount: number | null
  followingCount: number | null
}

export type ProfileAnalytics = {
  reelsReturned: number
  averageViews: number | null
  averageLikes: number | null
  averageComments: number | null
  averageEngagementRate: number | null
  postingFrequencyPerWeek: number | null
}

export type ReelItem = {
  id: string
  shortcode: string
  url: string
  coverUrl: string | null
  videoUrl: string | null
  caption: string | null
  views: number | null
  likes: number | null
  comments: number | null
  publishedAt: string | null
  isCrossPostedToFacebook: boolean | null
  hasFullDetails: boolean
}

export type RecentReelsResult = {
  profile: ProfileSummary
  analytics: ProfileAnalytics
  reels: ReelItem[]
  fetchedAt: string
  source: ReelSource
}
