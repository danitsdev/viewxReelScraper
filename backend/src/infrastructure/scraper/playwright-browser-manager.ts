import type { Browser, BrowserContext, Page, Route } from 'playwright'
import { chromium } from 'playwright-extra'
import StealthPlugin from 'puppeteer-extra-plugin-stealth'

let stealthConfigured = false

const BLOCKED_RESOURCE_TYPES = new Set(['font', 'image', 'media', 'script', 'stylesheet'])
const BLOCKED_RESOURCE_URL_PATTERN = /\.(?:avif|bmp|css|gif|ico|jpe?g|png|svg|webp|woff2?|ttf|otf)(?:\?|$)/i
const BLOCKED_HOSTNAME_KEYWORDS = ['doubleclick', 'google-analytics', 'googletagmanager', 'hotjar']
const ESSENTIAL_INSTAGRAM_PATH_PATTERN = /^https:\/\/www\.instagram\.com\/(?:$|[^?#]+|api\/v1\/users\/web_profile_info\/|api\/graphql|graphql\/query|ajax\/bz)/

export class PlaywrightBrowserManager {
  private browserPromise: Promise<Browser> | null = null

  async withPage<T>(callback: (page: Page, context: BrowserContext) => Promise<T>) {
    const browser = await this.getBrowser()
    const context = await browser.newContext({
      serviceWorkers: 'block',
    })

    await context.route('**/*', (route) => handleRoute(route))

    const page = await context.newPage()

    try {
      return await callback(page, context)
    } finally {
      await context.close()
    }
  }

  async close() {
    const browser = await this.browserPromise

    if (browser) {
      await browser.close()
    }

    this.browserPromise = null
  }

  private async getBrowser(): Promise<Browser> {
    if (!this.browserPromise) {
      configureStealth()
      this.browserPromise = chromium.launch({
        headless: true,
        args: [
          '--disable-background-networking',
          '--disable-background-timer-throttling',
          '--disable-breakpad',
          '--disable-dev-shm-usage',
          '--disable-renderer-backgrounding',
          '--mute-audio',
          '--no-default-browser-check',
          '--no-first-run',
          '--no-sandbox',
        ],
      })
    }

    return this.browserPromise
  }
}

const configureStealth = () => {
  if (stealthConfigured) {
    return
  }

  chromium.use(StealthPlugin())
  stealthConfigured = true
}

const handleRoute = async (route: Route) => {
  const request = route.request()
  const url = request.url()
  const resourceType = request.resourceType()

  if (resourceType === 'document') {
    await route.continue()
    return
  }

  if ((resourceType === 'xhr' || resourceType === 'fetch') && ESSENTIAL_INSTAGRAM_PATH_PATTERN.test(url)) {
    await route.continue()
    return
  }

  if (BLOCKED_RESOURCE_TYPES.has(resourceType) || BLOCKED_RESOURCE_URL_PATTERN.test(url)) {
    await route.abort()
    return
  }

  if (isBlockedThirdPartyRequest(url)) {
    await route.abort()
    return
  }

  await route.continue()
}

const isBlockedThirdPartyRequest = (url: string) => {
  try {
    const hostname = new URL(url).hostname
    return BLOCKED_HOSTNAME_KEYWORDS.some((keyword) => hostname.includes(keyword))
  } catch {
    return false
  }
}
