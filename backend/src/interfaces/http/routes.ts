import type { FastifyInstance, FastifyReply } from 'fastify'

import type { GetReelDetailController } from './controllers/get-reel-detail-controller.js'
import type { GetReelsController } from './controllers/get-reels-controller.js'

type Dependencies = {
  getReelsController: GetReelsController
  getReelDetailController: GetReelDetailController
}

export const registerRoutes = (app: FastifyInstance, dependencies: Dependencies) => {
  app.get('/api/health', async () => {
    return {
      service: 'viewx-reels-backend',
      status: 'ok',
    }
  })

  app.get<{ Querystring: { url?: string } }>('/api/media', async (request, reply) => {
    return proxyInstagramMedia(request.query.url, request.headers['user-agent'], reply)
  })

  app.get<{ Querystring: { url?: string } }>('/api/avatar', async (request, reply) => {
    return proxyInstagramMedia(request.query.url, request.headers['user-agent'], reply)
  })

  app.get<{ Params: { username: string } }>('/api/reels/:username', (request, reply) => {
    return dependencies.getReelsController.handle(request, reply)
  })

  app.get<{ Params: { shortcode: string } }>('/api/reel/:shortcode', (request, reply) => {
    return dependencies.getReelDetailController.handle(request, reply)
  })
}

const proxyInstagramMedia = async (
  rawUrl: string | undefined,
  userAgent: string | string[] | undefined,
  reply: FastifyReply,
) => {
  if (!rawUrl) {
    return reply.code(400).send({
      error: {
        code: 'INVALID_MEDIA_URL',
        message: 'Media URL is required.',
      },
    })
  }

  let targetUrl: URL

  try {
    targetUrl = new URL(rawUrl)
  } catch {
    return reply.code(400).send({
      error: {
        code: 'INVALID_MEDIA_URL',
        message: 'Media URL is invalid.',
      },
    })
  }

  const allowedHosts = ['cdninstagram.com', 'fbcdn.net']
  if (!allowedHosts.some((host) => targetUrl.hostname.endsWith(host))) {
    return reply.code(400).send({
      error: {
        code: 'INVALID_MEDIA_HOST',
        message: 'Media host is not allowed.',
      },
    })
  }

  const upstreamResponse = await fetch(targetUrl, {
    headers: {
      accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      referer: 'https://www.instagram.com/',
      'user-agent': Array.isArray(userAgent) ? userAgent[0] : userAgent ?? 'Mozilla/5.0',
    },
  }).catch(() => null)

  if (!upstreamResponse || !upstreamResponse.ok) {
    return reply.code(502).send({
      error: {
        code: 'MEDIA_FETCH_FAILED',
        message: 'Failed to fetch media from upstream.',
      },
    })
  }

  const contentType = upstreamResponse.headers.get('content-type') ?? 'image/jpeg'
  const cacheControl = upstreamResponse.headers.get('cache-control') ?? 'public, max-age=3600'
  const body = Buffer.from(await upstreamResponse.arrayBuffer())

  return reply
    .header('Content-Type', contentType)
    .header('Cache-Control', cacheControl)
    .send(body)
}
