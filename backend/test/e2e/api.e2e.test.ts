import assert from 'node:assert'
import { test } from 'node:test'
import { buildApp } from '../../src/app.js'

test('API E2E - GET /api/health should return ok', async () => {
  const app = await buildApp()
  
  const response = await app.inject({
    method: 'GET',
    url: '/api/health',
  })

  assert.strictEqual(response.statusCode, 200)
  assert.deepStrictEqual(JSON.parse(response.payload), {
    service: 'viewx-reels-backend',
    status: 'ok',
  })
  
  await app.close()
})

test('API E2E - GET /api/media rejects invalid hosts', async () => {
  const app = await buildApp()

  const response = await app.inject({
    method: 'GET',
    url: '/api/media?url=https%3A%2F%2Fexample.com%2Fcover.jpg',
  })

  assert.strictEqual(response.statusCode, 400)
  assert.deepStrictEqual(JSON.parse(response.payload), {
    error: {
      code: 'INVALID_MEDIA_HOST',
      message: 'Media host is not allowed.',
    },
  })

  await app.close()
})
