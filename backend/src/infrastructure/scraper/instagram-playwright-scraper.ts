import { performance } from 'node:perf_hooks'
import { ReelNotFoundError, UpstreamScraperError } from '../../domain/errors.js'
import type {
  ReelsScraper,
  ScrapeReelDetailInput,
  ScrapeRecentReelsOverviewInput,
  ScrapeRecentReelsOverviewResult,
} from '../../application/ports/reels-scraper.js'
import {
  extractRecentReelsPageInfoFromPayloads,
  detectInstagramPageError,
  extractProfileIdFromHtml,
  extractProfileSummaryFromHtml,
  extractReelsTabQueryMetadataFromHtml,
  mergeProfileSummaryWithBodyText,
  parseProfileSummaryFromGraphqlPayload,
  parseProfileSummaryFromWebProfileInfoPayload,
  parseReelDetailFromPayload,
  parseRecentReelsFromHtml,
  parseRecentReelsFromNetworkPayloads,
} from './instagram-payload-parser.js'
import { PlaywrightBrowserManager } from './playwright-browser-manager.js'

const REELS_TAB_QUERY_ID = '26034716619511614'
const REELS_TAB_PAGE_SIZE = 12
const POST_ROOT_QUERY_ID = '26557022933985664'
const INITIAL_RELEVANT_RESPONSE_TIMEOUT_MS = 900

export class InstagramPlaywrightScraper implements ReelsScraper {
  constructor(private readonly browserManager: PlaywrightBrowserManager) {}

  async getRecentReelsOverview(input: ScrapeRecentReelsOverviewInput): Promise<ScrapeRecentReelsOverviewResult> {
    return this.browserManager.withPage(async (page) => {
      const timings = createScraperTimings(`overview:${input.username}`)
      const responseBodies: string[] = []
      const profileResponseBodies: string[] = []
      const responseBodyReads: Array<Promise<void>> = []

      page.on('response', async (response) => {
        const url = response.url()
        if (!isRelevantInstagramResponse(url) && !isRelevantInstagramProfileResponse(url)) {
          return
        }

        const contentType = response.headers()['content-type'] ?? ''
        if (!/json|javascript|text\/plain/i.test(contentType)) {
          return
        }

        responseBodyReads.push(
          response.text().then((body) => {
            if (isRelevantInstagramResponse(url)) {
              responseBodies.push(body)
            }

            if (isRelevantInstagramProfileResponse(url)) {
              profileResponseBodies.push(body)
            }
          }).catch(() => {
            // Ignore partial or non-readable responses and keep scanning others.
          }),
        )
      })

      await page.goto(`https://www.instagram.com/${input.username}/reels/`, {
        waitUntil: 'domcontentloaded',
      })
      timings.mark('goto')

      const html = await page.content()
      const manualExactProfileInfoPromise = fetchExactProfileInfo(page, input.username, html)

      await dismissLoginPrompt(page)
      await Promise.any([
        waitForRelevantInstagramResponse(page, INITIAL_RELEVANT_RESPONSE_TIMEOUT_MS),
        waitForRelevantInstagramProfileResponse(page, INITIAL_RELEVANT_RESPONSE_TIMEOUT_MS),
      ]).catch(() => undefined)
      await Promise.allSettled(responseBodyReads)
      timings.mark('initial_network')

      const resolvedHtml = await page.content().catch(() => html)

      const pageError = detectInstagramPageError(resolvedHtml, input.username)
      if (pageError) {
        throw pageError
      }

      const exactProfileInfoPromise = Promise.resolve(
        extractExactProfileInfoFromResponses(profileResponseBodies, input.username),
      ).then(async (resolvedProfile) => {
        if (resolvedProfile) {
          timings.mark('profile_from_captured_responses')
          return resolvedProfile
        }

        const manualProfile = await manualExactProfileInfoPromise
        timings.mark('profile_from_manual_fetch')
        return manualProfile
      })

      const appId = html.match(/"X-IG-App-ID":"(\d+)"/)?.[1] ?? '936619743392459'
      const csrfToken = html.match(/"csrf_token":"([^"]+)"/)?.[1] ?? ''
      const initialPageInfo = extractRecentReelsPageInfoFromPayloads(responseBodies)
      const reelsTabQueryFromHtml = extractReelsTabQueryMetadataFromHtml(resolvedHtml)
      const htmlProfileId = extractProfileIdFromHtml(resolvedHtml)

      const paginatedPayloadsPromise = buildPaginatedPayloadsPromise(page, {
        appId,
        csrfToken,
        reelsTabQueryFromHtml,
        htmlProfileId,
        exactProfileInfoPromise,
        initialPageInfo,
        limit: input.limit,
      })

      const [exactProfileInfo, paginatedResult] = await Promise.all([
        exactProfileInfoPromise,
        paginatedPayloadsPromise,
      ])
      for (const step of paginatedResult.steps) {
        timings.note('pagination_step', `${step.edgeCount} reels in ${step.elapsedMs}ms cursor=${step.cursor ?? 'initial'}`)
      }
      timings.mark('profile_and_pagination')

      const bodyText = exactProfileInfo
        ? ''
        : await page.locator('body').innerText().catch(() => '')

      const profile = exactProfileInfo?.profile ?? mergeProfileSummaryWithBodyText(
        extractProfileSummaryFromHtml(html, input.username),
        bodyText,
      )

      const networkResult = parseRecentReelsFromNetworkPayloads([...responseBodies, ...paginatedResult.payloads], input)
      if (networkResult) {
        timings.finish('network_result')
        return {
          profile,
          ...networkResult,
        }
      }

      const fallbackResult = parseRecentReelsFromNetworkPayloads(responseBodies, input)
      if (fallbackResult) {
        timings.finish('network_fallback')
        return {
          profile,
          ...fallbackResult,
        }
      }

      const htmlResult = parseRecentReelsFromHtml(resolvedHtml, input)
      if (htmlResult) {
        timings.finish('html_fallback')
        return {
          profile,
          ...htmlResult,
        }
      }

      timings.finish('empty_result')
      return {
        profile,
        reels: [],
        fetchedAt: new Date().toISOString(),
        source: 'html-fallback',
      }
    })
  }

  async getReelDetail(input: ScrapeReelDetailInput) {
    return this.browserManager.withPage(async (page) => {
      await page.goto('https://www.instagram.com/', {
        waitUntil: 'domcontentloaded',
      })

      const { html, detailPayload } = await fetchReelDetailResources(page, input.shortcode)

      const pageError = detectInstagramPageError(html, input.shortcode)
      if (pageError) {
        throw pageError
      }

      const detail = parseReelDetailFromPayload(detailPayload, input.shortcode)

      if (!detail) {
        throw new ReelNotFoundError(input.shortcode)
      }

      return detail
    })
  }

  async getReelDetails(input: { shortcodes: string[] }) {
    const shortcodes = [...new Set(input.shortcodes)]
    if (shortcodes.length === 0) {
      return []
    }

    return this.browserManager.withPage(async (page) => {
      await page.goto('https://www.instagram.com/', {
        waitUntil: 'domcontentloaded',
      })

      const resources = await fetchMultipleReelDetailResources(page, shortcodes)
      const details = []

      for (const resource of resources) {
        const pageError = detectInstagramPageError(resource.html, resource.shortcode)
        if (pageError) {
          continue
        }

        const detail = parseReelDetailFromPayload(resource.detailPayload, resource.shortcode)
        if (detail) {
          details.push(detail)
        }
      }

      return details
    })
  }
}

const buildFallbackReelsTabQuery = (html: string, exactProfileId?: string | null) => {
  const profileId = exactProfileId ?? extractProfileIdFromHtml(html)
  if (!profileId) {
    return null
  }

  return {
    queryId: REELS_TAB_QUERY_ID,
    targetUserId: profileId,
    pageSize: REELS_TAB_PAGE_SIZE,
  }
}

const isRelevantInstagramResponse = (url: string) => {
  return /instagram\.com\/(api\/graphql|graphql\/query|ajax\/bz)/.test(url)
}

const isRelevantInstagramProfileResponse = (url: string) => {
  return /instagram\.com\/api\/v1\/users\/web_profile_info\//.test(url) || /instagram\.com\/graphql\/query/.test(url)
}

const waitForRelevantInstagramResponse = (page: import('playwright').Page, timeout: number) => {
  return page.waitForResponse((response) => isRelevantInstagramResponse(response.url()), {
    timeout,
  })
}

const waitForRelevantInstagramProfileResponse = (page: import('playwright').Page, timeout: number) => {
  return page.waitForResponse((response) => isRelevantInstagramProfileResponse(response.url()), {
    timeout,
  })
}

const extractExactProfileInfoFromResponses = (payloads: string[], username: string) => {
  for (const payload of payloads) {
    const exactProfileInfo =
      parseProfileSummaryFromWebProfileInfoPayload(payload, username) ??
      parseProfileSummaryFromGraphqlPayload(payload, username)

    if (exactProfileInfo) {
      return exactProfileInfo
    }
  }

  return null
}

const fetchExactProfileInfo = async (page: import('playwright').Page, username: string, html: string) => {
  const appId = html.match(/"X-IG-App-ID":"(\d+)"/)?.[1] ?? '936619743392459'
  const csrfToken = html.match(/"csrf_token":"([^"]+)"/)?.[1] ?? ''
  const userAgent = await page.evaluate(() => navigator.userAgent)

  const payload = await page.evaluate(
    async ({ appId, csrfToken, userAgent, username }) => {
      const response = await fetch(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`, {
        credentials: 'include',
        headers: {
          accept: '*/*',
          'user-agent': userAgent,
          'x-asbd-id': '359341',
          'x-csrftoken': csrfToken,
          'x-ig-app-id': appId,
          'x-requested-with': 'XMLHttpRequest',
        },
      })

      if (!response.ok) {
        return null
      }

      return response.text()
    },
    {
      appId,
      csrfToken,
      userAgent,
      username,
    },
  ).catch(() => null)

  if (!payload) {
    return null
  }

  return parseProfileSummaryFromWebProfileInfoPayload(payload, username)
}

const dismissLoginPrompt = async (page: import('playwright').Page) => {
  const dismissTargets = [
    page.getByRole('button', { name: /not now/i }).first(),
    page.getByRole('button', { name: /close/i }).first(),
    page.locator('[aria-label="Close"]').first(),
  ]

  for (const target of dismissTargets) {
    const visible = await target.isVisible({ timeout: 250 }).catch(() => false)
    if (!visible) {
      continue
    }

    await target.click({ timeout: 500 }).catch(() => undefined)
    return
  }

  await page.keyboard.press('Escape').catch(() => undefined)
}

const createScraperTimings = (label: string) => {
  const enabled = process.env.SCRAPER_LOG_TIMINGS === 'true'
  const startedAt = performance.now()
  let lastMark = startedAt

  return {
    mark(step: string) {
      if (!enabled) {
        return
      }

      const now = performance.now()
      console.info(`[scraper:${label}] ${step} +${Math.round(now - lastMark)}ms total=${Math.round(now - startedAt)}ms`)
      lastMark = now
    },
    finish(result: string) {
      if (!enabled) {
        return
      }

      const now = performance.now()
      console.info(`[scraper:${label}] done:${result} total=${Math.round(now - startedAt)}ms`)
    },
    note(step: string, detail: string) {
      if (!enabled) {
        return
      }

      const now = performance.now()
      console.info(`[scraper:${label}] ${step} total=${Math.round(now - startedAt)}ms ${detail}`)
    },
  }
}

const fetchPaginatedReelsPayloads = async (
  page: import('playwright').Page,
  input: {
    queryId: string
    targetUserId: string
    pageSize: number
    limit: number
    initialMaxId?: string | null
  },
) => {
  return page.evaluate(async ({ queryId, targetUserId, pageSize, limit, initialMaxId }) => {
    const payloads: string[] = []
    const steps: Array<{ cursor: string | null, elapsedMs: number, edgeCount: number }> = []
    const seenCursors = new Set<string>()
    let fetchedCount = 0
    let maxId: string | null = initialMaxId ?? null
    let hasNextPage = true

    while (hasNextPage && fetchedCount < limit) {
      const startedAt = Date.now()
      const variables = {
        data: {
          include_feed_video: true,
          page_size: pageSize,
          target_user_id: targetUserId,
          ...(maxId ? { max_id: maxId } : {}),
        },
      }

      const response = await fetch(
        `/graphql/query/?doc_id=${queryId}&variables=${encodeURIComponent(JSON.stringify(variables))}`,
        { credentials: 'include' },
      )

      const text = await response.text()
      payloads.push(text)

      try {
        const data = JSON.parse(text)
        const connection = data?.data?.xdt_api__v1__clips__user__connection_v2
        const edges = Array.isArray(connection?.edges) ? connection.edges : []
        const nextCursor = connection?.page_info?.end_cursor ?? null
        hasNextPage = Boolean(connection?.page_info?.has_next_page)
        fetchedCount += edges.length
        steps.push({
          cursor: maxId,
          elapsedMs: Date.now() - startedAt,
          edgeCount: edges.length,
        })

        if (!nextCursor || seenCursors.has(nextCursor)) {
          break
        }

        seenCursors.add(nextCursor)
        maxId = nextCursor
      } catch {
        break
      }
    }

    return {
      payloads,
      steps,
    }
  }, input)
}

const fetchClipsUserPayloads = async (
  page: import('playwright').Page,
  input: {
    appId: string
    csrfToken: string
    targetUserId: string
    limit: number
    initialMaxId?: string | null
  },
) => {
  return page.evaluate(async ({ appId, csrfToken, targetUserId, limit, initialMaxId }) => {
    const payloads: string[] = []
    const steps: Array<{ cursor: string | null, elapsedMs: number, edgeCount: number }> = []
    const seenCursors = new Set<string>()
    let fetchedCount = 0
    let maxId: string | null = initialMaxId ?? null
    let hasNextPage = true

    while (hasNextPage && fetchedCount < limit) {
      const startedAt = Date.now()
      const body = new URLSearchParams({
        target_user_id: targetUserId,
        page_size: String(Math.min(12, limit - fetchedCount)),
        include_feed_video: 'true',
        ...(maxId ? { max_id: maxId } : {}),
      })

      const response = await fetch('/api/v1/clips/user/', {
        method: 'POST',
        credentials: 'include',
        headers: {
          accept: '*/*',
          'content-type': 'application/x-www-form-urlencoded',
          'x-asbd-id': '359341',
          'x-csrftoken': csrfToken,
          'x-ig-app-id': appId,
          'x-requested-with': 'XMLHttpRequest',
        },
        body,
      })

      const text = await response.text()
      payloads.push(text)

      try {
        const data = JSON.parse(text)
        const items = Array.isArray(data?.items) ? data.items : []
        const pagingInfo = data?.paging_info ?? {}
        const nextCursor = typeof pagingInfo?.max_id === 'string' ? pagingInfo.max_id : null
        hasNextPage = Boolean(pagingInfo?.more_available)
        fetchedCount += items.length
        steps.push({
          cursor: maxId,
          elapsedMs: Date.now() - startedAt,
          edgeCount: items.length,
        })

        if (!nextCursor || seenCursors.has(nextCursor)) {
          break
        }

        seenCursors.add(nextCursor)
        maxId = nextCursor
      } catch {
        break
      }
    }

    return {
      payloads,
      steps,
    }
  }, input)
}

const buildPaginatedPayloadsPromise = async (
  page: import('playwright').Page,
  input: {
    appId: string
    csrfToken: string
    reelsTabQueryFromHtml: ReturnType<typeof extractReelsTabQueryMetadataFromHtml>
    htmlProfileId: string | null
    exactProfileInfoPromise: Promise<ReturnType<typeof extractExactProfileInfoFromResponses>>
    initialPageInfo: ReturnType<typeof extractRecentReelsPageInfoFromPayloads>
    limit: number
  },
) => {
  const remainingLimit = Math.max(input.limit - input.initialPageInfo.fetchedCount, 0)
  const shouldReuseExistingCursor = input.initialPageInfo.fetchedCount > 0

  if (remainingLimit === 0) {
    return {
      payloads: [],
      steps: [],
    }
  }

  let resolvedProfileInfo: Awaited<typeof input.exactProfileInfoPromise> | null = null
  let targetUserId = input.htmlProfileId ?? input.reelsTabQueryFromHtml?.targetUserId ?? null

  if (!targetUserId) {
    resolvedProfileInfo = await input.exactProfileInfoPromise
    targetUserId = resolvedProfileInfo?.profileId ?? null
  }

  if (targetUserId) {
    const restResult = await fetchClipsUserPayloads(page, {
      appId: input.appId,
      csrfToken: input.csrfToken,
      targetUserId,
      limit: shouldReuseExistingCursor ? remainingLimit : input.limit,
      initialMaxId: shouldReuseExistingCursor ? input.initialPageInfo.endCursor : null,
    })

    if (restResult.payloads.length > 0) {
      return restResult
    }
  }

  if (input.reelsTabQueryFromHtml) {
    return fetchPaginatedReelsPayloads(page, {
      queryId: input.reelsTabQueryFromHtml.queryId,
      targetUserId: input.reelsTabQueryFromHtml.targetUserId,
      pageSize: input.reelsTabQueryFromHtml.pageSize,
      limit: shouldReuseExistingCursor ? remainingLimit : input.limit,
      initialMaxId: shouldReuseExistingCursor ? input.initialPageInfo.endCursor : null,
    })
  }

  if (input.htmlProfileId) {
    return fetchPaginatedReelsPayloads(page, {
      queryId: REELS_TAB_QUERY_ID,
      targetUserId: input.htmlProfileId,
      pageSize: REELS_TAB_PAGE_SIZE,
      limit: shouldReuseExistingCursor ? remainingLimit : input.limit,
      initialMaxId: shouldReuseExistingCursor ? input.initialPageInfo.endCursor : null,
    })
  }

  resolvedProfileInfo ??= await input.exactProfileInfoPromise
  if (!resolvedProfileInfo?.profileId) {
    return {
      payloads: [],
      steps: [],
    }
  }

  return fetchPaginatedReelsPayloads(page, {
    queryId: REELS_TAB_QUERY_ID,
    targetUserId: resolvedProfileInfo.profileId,
    pageSize: REELS_TAB_PAGE_SIZE,
    limit: shouldReuseExistingCursor ? remainingLimit : input.limit,
    initialMaxId: shouldReuseExistingCursor ? input.initialPageInfo.endCursor : null,
  })
}

const fetchReelDetailResources = async (page: import('playwright').Page, shortcode: string) => {
  return page.evaluate(async ({ queryId, shortcode }) => {
    const [htmlResponse, detailResponse] = await Promise.all([
      fetch(`/reel/${shortcode}/`, {
        credentials: 'include',
      }),
      fetch(
        `/graphql/query/?doc_id=${queryId}&variables=${encodeURIComponent(JSON.stringify({ shortcode }))}`,
        { credentials: 'include' },
      ),
    ])

    return {
      html: await htmlResponse.text(),
      detailPayload: await detailResponse.text(),
    }
  }, {
    queryId: POST_ROOT_QUERY_ID,
    shortcode,
  })
}

const fetchMultipleReelDetailResources = async (page: import('playwright').Page, shortcodes: string[]) => {
  return page.evaluate(async ({ queryId, shortcodes }) => {
    return Promise.all(
      shortcodes.map(async (shortcode) => {
        const [htmlResponse, detailResponse] = await Promise.all([
          fetch(`/reel/${shortcode}/`, {
            credentials: 'include',
          }),
          fetch(
            `/graphql/query/?doc_id=${queryId}&variables=${encodeURIComponent(JSON.stringify({ shortcode }))}`,
            { credentials: 'include' },
          ),
        ])

        return {
          shortcode,
          html: await htmlResponse.text(),
          detailPayload: await detailResponse.text(),
        }
      }),
    )
  }, {
    queryId: POST_ROOT_QUERY_ID,
    shortcodes,
  })
}
