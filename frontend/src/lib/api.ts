import type { ErrorResponse, HealthResponse, RecentReelsResponse, ReelDetailResponse } from '../types/api'

export class ApiError extends Error {
  public readonly code: string
  public readonly status: number

  constructor(
    message: string,
    code: string,
    status: number,
  ) {
    super(message)
    this.code = code
    this.status = status
  }
}

export const fetchHealth = async (): Promise<HealthResponse> => {
  const response = await fetch('/api/health')

  if (!response.ok) {
    throw new ApiError('Backend health check failed.', 'HEALTH_CHECK_FAILED', response.status)
  }

  return response.json() as Promise<HealthResponse>
}

export const fetchRecentReelsOverview = async (username: string): Promise<RecentReelsResponse> => {
  const normalizedUsername = username.trim().replace(/^@/, '')
  const response = await fetch(`/api/reels/${encodeURIComponent(normalizedUsername)}`)

  if (!response.ok) {
    const error = (await response.json()) as ErrorResponse
    throw new ApiError(error.error.message, error.error.code, response.status)
  }

  return response.json() as Promise<RecentReelsResponse>
}

export const fetchReelDetail = async (shortcode: string): Promise<ReelDetailResponse> => {
  const response = await fetch(`/api/reel/${encodeURIComponent(shortcode)}`)

  if (!response.ok) {
    const error = (await response.json()) as ErrorResponse
    throw new ApiError(error.error.message, error.error.code, response.status)
  }

  return response.json() as Promise<ReelDetailResponse>
}

export const buildAvatarProxyUrl = (avatarUrl: string | null | undefined) => {
  if (!avatarUrl) {
    return null
  }

  return `/api/avatar?url=${encodeURIComponent(avatarUrl)}`
}

export const buildMediaProxyUrl = (mediaUrl: string | null | undefined) => {
  if (!mediaUrl) {
    return null
  }

  return `/api/media?url=${encodeURIComponent(mediaUrl)}`
}
