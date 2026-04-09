import { PrivateProfileError, ProfileNotFoundError, RateLimitError } from '../../domain/errors.js'
import type { AppError } from '../../domain/errors.js'
import type { ProfileSummary, ReelItem } from '../../domain/reel.js'
import type { ScrapeRecentReelsOverviewResult } from '../../application/ports/reels-scraper.js'

const CLIPS_CONNECTION_KEY = 'xdt_api__v1__clips__user__connection_v2'
const REELS_TAB_QUERY_NAME = 'PolarisProfileReelsTabContentQuery'
const POST_ROOT_QUERY_KEY = 'xdt_api__v1__media__shortcode__web_info'

type ParseOptions = {
  username: string
  limit: number
  now?: () => Date
}

type JsonLike = Record<string, unknown>

export const parseRecentReelsFromNetworkPayloads = (
  payloads: string[],
  options: ParseOptions,
): Omit<ScrapeRecentReelsOverviewResult, 'profile'> | null => {
  const reels = collectRecentReelsFromPayloads(payloads, options.limit)

  if (reels.length === 0) {
    return null
  }

  return {
    reels,
    fetchedAt: (options.now ?? (() => new Date()))().toISOString(),
    source: 'network',
  }
}

export const collectRecentReelsFromPayloads = (payloads: string[], limit: number) => {
  const reels = new Map<string, ReelItem>()

  for (const payload of payloads) {
    const parsed = parseMaybeJson(payload)
    if (!parsed) {
      continue
    }

    const pageReels = extractReelsFromUnknown(parsed)
    for (const reel of pageReels) {
      reels.set(reel.id, reel)
      if (reels.size >= limit) {
        return Array.from(reels.values()).slice(0, limit)
      }
    }
  }

  return Array.from(reels.values()).slice(0, limit)
}

export const extractRecentReelsPageInfoFromPayloads = (payloads: string[]) => {
  const shortcodes = new Set<string>()
  let endCursor: string | null = null
  let hasNextPage = false

  for (const payload of payloads) {
    const parsed = parseMaybeJson(payload)
    if (!parsed) {
      continue
    }

    const clipsItems = extractClipsItems(parsed)
    if (clipsItems.length > 0) {
      for (const item of clipsItems) {
        const shortcode = getString(item, ['code', 'shortcode'])
        if (shortcode) {
          shortcodes.add(shortcode)
        }
      }

      const pagingInfo = getNestedValue(parsed, ['paging_info'])
      if (isRecord(pagingInfo)) {
        endCursor = getString(pagingInfo, ['max_id']) ?? endCursor
        hasNextPage = getBoolean(pagingInfo, ['more_available']) ?? hasNextPage
      }

      continue
    }

    const connection = findByKey(parsed, CLIPS_CONNECTION_KEY)
    if (!isRecord(connection)) {
      continue
    }

    const edges = Array.isArray(connection.edges) ? connection.edges : []
    for (const edge of edges) {
      const media = extractMediaFromEdge(edge)
      if (!isRecord(media)) {
        continue
      }

      const shortcode = getString(media, ['code', 'shortcode'])
      if (shortcode) {
        shortcodes.add(shortcode)
      }
    }

    const pageInfo = isRecord(connection.page_info) ? connection.page_info : null
    if (pageInfo) {
      endCursor = typeof pageInfo.end_cursor === 'string' ? pageInfo.end_cursor : endCursor
      hasNextPage = typeof pageInfo.has_next_page === 'boolean' ? pageInfo.has_next_page : hasNextPage
    }
  }

  return {
    fetchedCount: shortcodes.size,
    endCursor,
    hasNextPage,
  }
}

export const parseRecentReelsFromHtml = (html: string, options: ParseOptions): Omit<ScrapeRecentReelsOverviewResult, 'profile'> | null => {
  for (const payload of extractApplicationJsonScripts(html)) {
    const parsed = parseMaybeJson(payload)
    if (!parsed) {
      continue
    }

    const result = extractRecentReelsFromUnknown(parsed, {
      ...options,
      source: 'html-fallback',
    })

    if (result) {
      return result
    }
  }

  return null
}

export const detectInstagramPageError = (html: string, username: string): AppError | null => {
  const normalizedHtml = html.toLowerCase()

  if (
    normalizedHtml.includes("sorry, this page isn't available") ||
    normalizedHtml.includes('the link you followed may be broken') ||
    normalizedHtml.includes("profile isn't available") ||
    normalizedHtml.includes('the link may be broken')
  ) {
    return new ProfileNotFoundError(username)
  }

  if (normalizedHtml.includes('please wait a few minutes') || normalizedHtml.includes('try again later')) {
    return new RateLimitError()
  }

  if (/"is_private"\s*:\s*true/.test(html) || normalizedHtml.includes('this account is private')) {
    return new PrivateProfileError(username)
  }

  return null
}

export const extractProfileSummaryFromHtml = (html: string, username: string): ProfileSummary => {
  const title = decodeHtmlEntities(getTitleContent(html))
  const description = decodeHtmlEntities(
    getMetaContent(html, 'name', 'description') ?? getMetaContent(html, 'property', 'og:description'),
  )

  return {
    username,
    displayName:
      decodeJsonCapture(html, /"full_name":"((?:\\.|[^"\\])*)"/) ??
      extractDisplayNameFromTitle(title, username),
    isVerified: extractBooleanFromHtml(html, [/"is_verified":(true|false)/]),
    categoryLabel:
      decodeJsonCapture(html, /"category_name":"((?:\\.|[^"\\])*)"/) ??
      decodeJsonCapture(html, /"account_category":"((?:\\.|[^"\\])*)"/) ??
      null,
    bio:
      decodeJsonCapture(html, /"biography":"((?:\\.|[^"\\])*)"/) ??
      extractBioFromDescription(description),
    avatarUrl:
      decodeJsonCapture(html, /"profile_pic_url_hd":"((?:\\.|[^"\\])*)"/) ??
      decodeJsonCapture(html, /"profile_pic_url":"((?:\\.|[^"\\])*)"/) ??
      decodeJsonCapture(html, /"hd_profile_pic_url_info":\{"url":"((?:\\.|[^"\\])*)"/) ??
      decodeHtmlEntities(getMetaContent(html, 'property', 'og:image')) ??
      null,
    postsCount:
      getFirstNumberCapture(html, [/"media_count":(\d+)/, /"edge_owner_to_timeline_media":\{"count":(\d+)/]) ??
      extractCountFromDescription(description, ['posts']),
    followersCount:
      getFirstNumberCapture(html, [/"follower_count":(\d+)/, /"edge_followed_by":\{"count":(\d+)/]) ??
      extractCountFromDescription(description, ['followers', 'seguidores']),
    followingCount:
      getFirstNumberCapture(html, [/"following_count":(\d+)/, /"edge_follow":\{"count":(\d+)/]) ??
      extractCountFromDescription(description, ['following', 'seguindo']),
  }
}

export const mergeProfileSummaryWithBodyText = (profile: ProfileSummary, bodyText: string): ProfileSummary => {
  const lines = bodyText
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (!isLikelyProfileBodyText(lines, profile.username)) {
    return profile
  }

  const usernameIndex = lines.findIndex((line) => normalizeLooseText(line) === normalizeLooseText(profile.username))
  const postsLineIndex = lines.findIndex((line) => /\bposts?\b/i.test(line))
  const followersLineIndex = lines.findIndex((line) => /(followers|seguidores)/i.test(line))
  const followingLineIndex = lines.findIndex((line) => /(following|seguindo)/i.test(line))
  const lastStatsIndex = Math.max(postsLineIndex, followersLineIndex, followingLineIndex)
  const categoryLabel = profile.categoryLabel ?? findProfileCategory(lines, usernameIndex, lastStatsIndex)

  const displayName =
    profile.displayName ??
    (usernameIndex >= 0 ? firstMeaningfulLine(lines.slice(usernameIndex + 1)) : null)

  const bio =
    profile.bio ??
    extractProfileBio(lines, usernameIndex, categoryLabel, displayName, profile.username)

  return {
    ...profile,
    displayName,
    categoryLabel,
    bio,
    isVerified: profile.isVerified,
    avatarUrl: profile.avatarUrl,
    postsCount: profile.postsCount ?? parseCountFromTextLine(lines[postsLineIndex]),
    followersCount: profile.followersCount ?? parseCountFromTextLine(lines[followersLineIndex]),
    followingCount: profile.followingCount ?? parseCountFromTextLine(lines[followingLineIndex]),
  }
}

export const extractReelsTabQueryMetadataFromHtml = (html: string) => {
  const patterns = [
    /"queryID":"(\d+)","variables":\{"data":\{[^]*?"page_size":(\d+),[^]*?"target_user_id":"(\d+)"[^]*?\}\},"queryName":"PolarisProfileReelsTabContentQuery"/,
    new RegExp(`"queryName":"${REELS_TAB_QUERY_NAME}","queryID":"(\\d+)"[^]*?"page_size":(\\d+)[^]*?"target_user_id":"(\\d+)"`),
  ]

  for (const pattern of patterns) {
    const match = html.match(pattern)
    if (!match) {
      continue
    }

    return {
      queryId: match[1],
      pageSize: Number(match[2]),
      targetUserId: match[3],
    }
  }

  return null
}

export const extractProfileIdFromHtml = (html: string) => {
  const match = html.match(/"profile_id":"(\d+)"/) ?? html.match(/profile_id\\u0022:\\u0022(\d+)/)
  return match?.[1] ?? null
}

export const parseReelDetailFromPayload = (payload: string, shortcode: string) => {
  const parsed = parseMaybeJson(payload)
  if (!parsed) {
    return null
  }

  const mediaInfo = findByKey(parsed, POST_ROOT_QUERY_KEY)
  if (!isRecord(mediaInfo)) {
    return null
  }

  const items = Array.isArray(mediaInfo.items) ? mediaInfo.items : []
  const item = items.find((candidate) => isRecord(candidate) && getString(candidate, ['code', 'shortcode']) === shortcode)
  if (!isRecord(item)) {
    return null
  }

  return mapMediaToReel(item, true)
}

export const parseProfileSummaryFromWebProfileInfoPayload = (payload: string, username: string) => {
  const parsed = parseMaybeJson(payload)
  if (!isRecord(parsed)) {
    return null
  }

  const user = getNestedValue(parsed, ['data', 'user'])
  if (!isRecord(user)) {
    return null
  }

  return {
    profileId: getString(user, ['id']) ?? null,
    profile: {
      username,
      displayName: getString(user, ['full_name']) ?? null,
      isVerified: getBoolean(user, ['is_verified']) ?? null,
      categoryLabel: getString(user, ['category_name']) ?? null,
      bio: getString(user, ['biography']) ?? null,
      avatarUrl:
        getString(user, ['profile_pic_url_hd', 'profile_pic_url']) ??
        getStringFromNested(user, ['hd_profile_pic_url_info', 'url']) ??
        null,
      postsCount: getNumberFromNested(user, ['edge_owner_to_timeline_media', 'count']),
      followersCount: getNumberFromNested(user, ['edge_followed_by', 'count']),
      followingCount: getNumberFromNested(user, ['edge_follow', 'count']),
    },
  }
}

export const parseProfileSummaryFromGraphqlPayload = (payload: string, username: string) => {
  const parsed = parseMaybeJson(payload)
  if (!isRecord(parsed)) {
    return null
  }

  const user = getNestedValue(parsed, ['data', 'user'])
  if (!isRecord(user)) {
    return null
  }

  return {
    profileId: getString(user, ['pk', 'id']) ?? null,
    profile: {
      username,
      displayName: getString(user, ['full_name']) ?? null,
      isVerified: getBoolean(user, ['is_verified']) ?? null,
      categoryLabel: getString(user, ['category_name']) ?? null,
      bio: getString(user, ['biography']) ?? null,
      avatarUrl:
        getString(user, ['profile_pic_url_hd', 'profile_pic_url']) ??
        getStringFromNested(user, ['hd_profile_pic_url_info', 'url']) ??
        null,
      postsCount:
        getNumber(user, ['media_count']) ??
        getNumberFromNested(user, ['edge_owner_to_timeline_media', 'count']),
      followersCount:
        getNumber(user, ['follower_count']) ??
        getNumberFromNested(user, ['edge_followed_by', 'count']),
      followingCount:
        getNumber(user, ['following_count']) ??
        getNumberFromNested(user, ['edge_follow', 'count']),
    },
  }
}

const extractRecentReelsFromUnknown = (
  input: unknown,
  options: ParseOptions & { source: ScrapeRecentReelsOverviewResult['source'] },
): Omit<ScrapeRecentReelsOverviewResult, 'profile'> | null => {
  const reels = extractReelsFromUnknown(input).slice(0, options.limit)

  if (reels.length === 0) {
    return null
  }

  return {
    reels,
    fetchedAt: (options.now ?? (() => new Date()))().toISOString(),
    source: options.source,
  }
}

const extractReelsFromUnknown = (input: unknown) => {
  const clipsItems = extractClipsItems(input)
  if (clipsItems.length > 0) {
    return clipsItems
      .map((media) => mapMediaToReel(media, false))
      .filter((reel): reel is ReelItem => reel !== null)
  }

  const connection = findByKey(input, CLIPS_CONNECTION_KEY)

  if (!isRecord(connection)) {
    return []
  }

  const edges = Array.isArray(connection.edges) ? connection.edges : []
  return edges
    .map((edge) => extractMediaFromEdge(edge))
    .map((media) => mapMediaToReel(media, false))
    .filter((reel): reel is ReelItem => reel !== null)
}

const extractClipsItems = (input: unknown) => {
  if (!isRecord(input)) {
    return []
  }

  const items = Array.isArray(input.items) ? input.items : []
  return items
    .map((item) => (isRecord(item) && isRecord(item.media) ? item.media : item))
    .filter((item): item is JsonLike => isRecord(item))
}

const extractApplicationJsonScripts = (html: string) => {
  const matches = html.matchAll(/<script\b[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)
  return Array.from(matches, ([, payload]) => payload.trim())
}

const parseMaybeJson = (input: string): unknown | null => {
  const sanitized = input.replace(/^for\s*\(\s*;\s*;\s*\);/, '').trim()

  try {
    return JSON.parse(sanitized)
  } catch {
    return null
  }
}

const extractMediaFromEdge = (edge: unknown) => {
  if (!isRecord(edge)) {
    return null
  }

  const node = isRecord(edge.node) ? edge.node : null
  if (!node) {
    return null
  }

  if (isRecord(node.media)) {
    return node.media
  }

  return node
}

const mapMediaToReel = (media: unknown, hasFullDetails: boolean): ReelItem | null => {
  if (!isRecord(media)) {
    return null
  }

  const shortcode = getString(media, ['code', 'shortcode'])
  if (!shortcode) {
    return null
  }

  const id = getString(media, ['id', 'pk']) ?? shortcode
  const caption =
    getStringFromNested(media, ['caption', 'text']) ??
    getStringFromNested(media, ['edge_media_to_caption', 'edges', 0, 'node', 'text']) ??
    null

  return {
    id,
    shortcode,
    url: `https://www.instagram.com/reel/${shortcode}/`,
    coverUrl: getPrimaryCoverUrl(media),
    videoUrl: getVideoUrl(media),
    caption,
    views:
      getNumber(media, ['view_count', 'video_view_count', 'play_count']) ??
      getNumberFromNested(media, ['video_play_count']) ??
      null,
    likes:
      getNumber(media, ['like_count']) ??
      getNumberFromNested(media, ['edge_media_preview_like', 'count']) ??
      null,
    comments:
      getNumber(media, ['comment_count']) ??
      getNumberFromNested(media, ['edge_media_to_comment', 'count']) ??
      null,
    publishedAt: getPublishedAt(media),
    isCrossPostedToFacebook: inferCrossPostToFacebook(media),
    hasFullDetails,
  }
}

const getPrimaryCoverUrl = (media: JsonLike) => {
  return (
    getStringFromNested(media, ['image_versions2', 'candidates', 0, 'url']) ??
    getString(media, ['display_url', 'thumbnail_url']) ??
    null
  )
}

const getVideoUrl = (media: JsonLike) => {
  return (
    getStringFromNested(media, ['video_versions', 0, 'url']) ??
    getString(media, ['video_url']) ??
    null
  )
}

const getPublishedAt = (media: JsonLike) => {
  const unixTimestamp = getNumber(media, ['taken_at', 'taken_at_timestamp'])

  if (unixTimestamp) {
    return new Date(unixTimestamp * 1000).toISOString()
  }

  const isoTimestamp = getString(media, ['published_at', 'created_at'])
  const createdAtFromCaption = getNumberFromNested(media, ['caption', 'created_at'])

  if (createdAtFromCaption) {
    return new Date(createdAtFromCaption * 1000).toISOString()
  }

  return isoTimestamp ?? null
}

const getMetaContent = (html: string, attributeName: 'name' | 'property', attributeValue: string) => {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? []

  for (const tag of metaTags) {
    const attributePattern = new RegExp(`${attributeName}=["']${escapeRegex(attributeValue)}["']`, 'i')
    if (!attributePattern.test(tag)) {
      continue
    }

    const contentMatch = tag.match(/content=["']([^"']*)["']/i)
    if (contentMatch?.[1]) {
      return contentMatch[1]
    }
  }

  return null
}

const getTitleContent = (html: string) => {
  const match = html.match(/<title>([^<]*)<\/title>/i)
  return match?.[1] ?? null
}

const extractDisplayNameFromTitle = (title: string | null, username: string) => {
  if (!title) {
    return null
  }

  const match = title.match(new RegExp(`^(.*?)\\s*\\(@${escapeRegex(username)}\\)`))
  return match?.[1]?.trim() || null
}

const extractBioFromDescription = (description: string | null) => {
  if (!description) {
    return null
  }

  const match = description.match(/[“"]([^”"]+)[”"]/)
  return match?.[1]?.trim() || null
}

const extractCountFromDescription = (description: string | null, keywords: string[]) => {
  if (!description) {
    return null
  }

  for (const keyword of keywords) {
    const match = description.match(new RegExp(`([\\d.,\\s]+[KMBkmb]?)\\s+${escapeRegex(keyword)}`, 'i'))
    if (!match) {
      continue
    }

    const parsed = parseHumanCount(match[1])
    if (parsed !== null) {
      return parsed
    }
  }

  return null
}

const getFirstNumberCapture = (html: string, patterns: RegExp[]) => {
  for (const pattern of patterns) {
    const match = html.match(pattern)
    if (match?.[1]) {
      return Number(match[1])
    }
  }

  return null
}

const extractBooleanFromHtml = (html: string, patterns: RegExp[]) => {
  for (const pattern of patterns) {
    const match = html.match(pattern)
    if (match?.[1]) {
      return match[1] === 'true'
    }
  }

  return null
}

const decodeJsonCapture = (html: string, pattern: RegExp) => {
  const match = html.match(pattern)
  if (!match?.[1]) {
    return null
  }

  try {
    return JSON.parse(`"${match[1]}"`) as string
  } catch {
    return match[1]
  }
}

const parseHumanCount = (value: string) => {
  const normalized = value.replace(/[\s\u00A0]+/g, '').toUpperCase().replace(/MI$/, 'M')
  const match = normalized.match(/^([\d.,]+)([KMB])?$/)

  if (!match) {
    const numeric = Number(value.replace(/[^\d]/g, ''))
    return Number.isFinite(numeric) ? numeric : null
  }

  if (!match[2]) {
    const integerValue = Number(match[1].replace(/[.,]/g, ''))
    return Number.isFinite(integerValue) ? integerValue : null
  }

  const base = Number(match[1].replace(/,/g, '.'))
  const multiplier = match[2] === 'K' ? 1_000 : match[2] === 'M' ? 1_000_000 : match[2] === 'B' ? 1_000_000_000 : 1
  return Math.round(base * multiplier)
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const decodeHtmlEntities = (value: string | null) => {
  if (!value) {
    return null
  }

  return value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
}

const parseCountFromTextLine = (line: string | undefined) => {
  if (!line) {
    return null
  }

  const match = line.match(/[\d.,\s\u00A0]+(?:[KMBkmb]|mi|MI)?/)
  return match ? parseHumanCount(match[0]) : null
}

const firstMeaningfulLine = (lines: string[]) => {
  for (const line of lines) {
    if (isNoiseLine(line)) {
      continue
    }

    return line
  }

  return null
}

const findProfileCategory = (lines: string[], usernameIndex: number, lastStatsIndex: number) => {
  if (lastStatsIndex < 0) {
    return null
  }

  const candidateAfter = lines[lastStatsIndex + 1]
  if (candidateAfter && looksLikeProfileCategory(candidateAfter)) {
    return candidateAfter
  }
  
  const start = Math.max(0, usernameIndex)
  for (let i = start; i < lines.length; i++) {
    if (i === lastStatsIndex) continue
    if (looksLikeProfileCategory(lines[i]) && !/^@?[\w.]+$/.test(lines[i]) && lines[i] !== 'Log In' && lines[i] !== 'Sign Up') {
      return lines[i]
    }
  }

  return null
}

const extractProfileBio = (lines: string[], usernameIndex: number, categoryLabel: string | null, profileDisplayName: string | null, profileUsername: string) => {
  const bioLines: string[] = []
  const start = Math.max(0, usernameIndex)

  for (let i = start; i < lines.length; i++) {
    const line = lines[i]

    if (normalizeLooseText(line) === normalizeLooseText(profileUsername)) continue
    if (profileDisplayName && line === profileDisplayName) continue
    if (categoryLabel && line === categoryLabel) continue

    if (bioLines.length === 0 && looksLikeProfileCategory(line)) continue

    if (isStatsLine(line)) {
      if (bioLines.length > 0) break
      continue
    }

    if (isNoiseLine(line)) {
      if (bioLines.length > 0 && /^(follow|message|seguir|enviar mensagem)$/i.test(line)) {
        break
      }
      continue
    }

    if (bioLines.length > 0 && looksLikeProfileSectionTitle(line)) {
      break
    }

    bioLines.push(line)
  }

  return bioLines.length > 0 ? bioLines.join('\n') : null
}

const looksLikeProfileCategory = (line: string) => {
  return /creator|criador|artist|entrepreneur|public figure|coach|youtuber|blogger|musician|gamer|education|business|software/i.test(line) && line.length < 30
}

const looksLikeProfileSectionTitle = (line: string) => {
  return [
    /^[A-ZÀ-Ý][\p{L}\p{N}\s&._-]{0,22}$/u,
    /^(curr[ií]culo|dicas|links?|lifestyle|contato|contact|fce|projetos|highlights?)$/i,
  ].some((pattern) => pattern.test(line))
}

const isStatsLine = (line: string) => {
  return /\b(posts?|followers|following|seguidores|seguindo)\b/i.test(line) && /\d/.test(line)
}

const isNoiseLine = (line: string) => {
  return [
    /^(log in|sign up|entrar|cadastre-se)$/i,
    /^(follow|message|seguir|enviar mensagem)$/i,
    /^meta$/i,
    /^threads$/i,
    /^api$/i,
    /^privacy$/i,
    /^privacidade$/i,
    /^terms$/i,
    /^termos$/i,
    /^english$/i,
    /^português/i,
    /^see photos, videos and more/i,
    /^by continuing/i,
    /^©/i,
    /^(posts?|followers|following|seguidores|seguindo)$/i,
    /^[\d.,\s\u00A0]+(?:[KMBkmb]|mi|MI)?$/,
    /^(\.\.\.\s*mais|\.\.\.\s*more|more|mais|\.\.\.)$/i
  ].some((pattern) => pattern.test(line))
}

const isLikelyProfileBodyText = (lines: string[], username: string) => {
  if (lines.length === 0) {
    return false
  }

  const hasUsername = lines.some((line) => normalizeLooseText(line) === normalizeLooseText(username))
  const hasStats = lines.some((line) => isStatsLine(line))
  const hasAuthPrompt = lines.some((line) => /^(log in|sign up|entrar|cadastre-se)$/i.test(line))

  if (hasUsername || hasStats) {
    return true
  }

  return !hasAuthPrompt
}

const normalizeLooseText = (value: string) => value.replace(/^@/, '').trim().toLowerCase()

const inferCrossPostToFacebook = (media: JsonLike): boolean | null => {
  if (findByKey(media, 'crosspost_metadata')) {
    return true
  }

  if (getBooleanByKey(media, ['is_fb_post_from_ig_story', 'share_to_facebook'])) {
    return true
  }

  for (const key of ['fb_like_count', 'fb_play_count', 'fb_aggregated_like_count', 'fb_aggregated_comment_count']) {
    const value = findByKey(media, key)
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return true
    }
  }

  const directKeys = [
    'is_shared_to_fb',
    'is_share_to_fb',
    'is_cross_posted_to_facebook',
    'cross_post_source',
    'crosspost_source',
    'cross_post_app',
  ]

  for (const key of directKeys) {
    const value = findByKey(media, key)

    if (typeof value === 'boolean') {
      return value
    }

    if (typeof value === 'string') {
      return value.toLowerCase().includes('facebook')
    }
  }

  return null
}

const getBooleanByKey = (value: JsonLike, keys: string[]) => {
  for (const key of keys) {
    const candidate = findByKey(value, key)
    if (typeof candidate === 'boolean') {
      return candidate
    }
  }

  return null
}

const getString = (value: JsonLike, keys: string[]) => {
  for (const key of keys) {
    if (typeof value[key] === 'string' && value[key].trim()) {
      return value[key] as string
    }
  }

  return null
}

const getNumber = (value: JsonLike, keys: string[]) => {
  for (const key of keys) {
    const candidate = value[key]

    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate
    }
  }

  return null
}

const getBoolean = (value: JsonLike, keys: string[]) => {
  for (const key of keys) {
    const candidate = value[key]

    if (typeof candidate === 'boolean') {
      return candidate
    }
  }

  return null
}

const getStringFromNested = (value: JsonLike, path: Array<string | number>) => {
  const candidate = getNestedValue(value, path)
  return typeof candidate === 'string' && candidate.trim() ? candidate : null
}

const getNumberFromNested = (value: JsonLike, path: Array<string | number>) => {
  const candidate = getNestedValue(value, path)
  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null
}

const getNestedValue = (value: unknown, path: Array<string | number>) => {
  let current = value

  for (const segment of path) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current) || current.length <= segment) {
        return null
      }

      current = current[segment]
      continue
    }

    if (!isRecord(current) || !(segment in current)) {
      return null
    }

    current = current[segment]
  }

  return current
}

const findByKey = (input: unknown, targetKey: string): unknown | null => {
  const stack: unknown[] = [input]
  const visited = new Set<unknown>()

  while (stack.length > 0) {
    const current = stack.pop()

    if (!current || typeof current !== 'object') {
      continue
    }

    if (visited.has(current)) {
      continue
    }

    visited.add(current)

    if (Array.isArray(current)) {
      stack.push(...current)
      continue
    }

    const record = current as JsonLike

    if (targetKey in record) {
      return record[targetKey]
    }

    stack.push(...Object.values(record))
  }

  return null
}

const isRecord = (value: unknown): value is JsonLike => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
