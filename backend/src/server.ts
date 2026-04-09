import { buildApp } from './app.js'

const app = await buildApp()

const port = Number(process.env.PORT ?? 3333)
const host = process.env.HOST ?? '0.0.0.0'

try {
  await app.listen({ host, port })
} catch (error) {
  app.log.error(error)
  process.exit(1)
}
