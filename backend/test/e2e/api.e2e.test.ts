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
