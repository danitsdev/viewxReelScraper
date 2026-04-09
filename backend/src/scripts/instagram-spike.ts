import { chromium } from 'playwright-extra'
import StealthPlugin from 'puppeteer-extra-plugin-stealth'

const username = process.argv[2]?.trim().replace(/^@/, '')

if (!username) {
  console.error('Usage: npm run spike:instagram -- <public-username>')
  process.exit(1)
}

chromium.use(StealthPlugin())

let browser

try {
  browser = await chromium.launch({
    headless: true,
  })
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)

  if (message.includes('Executable doesn\'t exist')) {
    console.error('Playwright browser not available locally. Run `npx playwright install chromium` or execute the script inside the backend container.')
    process.exit(1)
  }

  throw error
}

const page = await browser.newPage()
const requestLog = new Set<string>()

page.on('response', (response) => {
  const url = response.url()

  if (!/instagram\.com\/(api\/graphql|graphql\/query|ajax\/bz)/.test(url)) {
    return
  }

  requestLog.add(`[${response.status()}] ${url}`)
})

try {
  await page.goto(`https://www.instagram.com/${username}/reels/`, {
    waitUntil: 'domcontentloaded',
  })

  await page.waitForTimeout(5000)

  const html = await page.content()
  const markers = {
    route: html.includes('PolarisProfileReelsTabRoute'),
    clipsConnection: html.includes('xdt_api__v1__clips__user__connection_v2'),
    shortcode: html.includes('shortcode') || html.includes('code'),
    views: html.includes('video_view_count') || html.includes('play_count'),
    likes: html.includes('edge_media_preview_like') || html.includes('like_count'),
    comments: html.includes('edge_media_to_comment') || html.includes('comment_count'),
    isPrivate: html.includes('is_private'),
    facebookHints: html.includes('fb_user_tags') || html.includes('facebook'),
  }

  console.log(
    JSON.stringify(
      {
        username,
        title: await page.title(),
        url: page.url(),
        markers,
        requests: Array.from(requestLog),
      },
      null,
      2,
    ),
  )
} finally {
  await page.close()
  await browser.close()
}
