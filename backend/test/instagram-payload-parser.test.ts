import test from 'node:test'
import assert from 'node:assert/strict'

import {
  detectInstagramPageError,
  extractProfileIdFromHtml,
  extractProfileSummaryFromHtml,
  extractRecentReelsPageInfoFromPayloads,
  extractReelsTabQueryMetadataFromHtml,
  mergeProfileSummaryWithBodyText,
  parseProfileSummaryFromGraphqlPayload,
  parseProfileSummaryFromWebProfileInfoPayload,
  parseReelDetailFromPayload,
  parseRecentReelsFromHtml,
  parseRecentReelsFromNetworkPayloads,
} from '../src/infrastructure/scraper/instagram-payload-parser.js'

const fixedNow = () => new Date('2026-04-08T20:00:00.000Z')

test('extracts reels from network payloads with for(;;); prefix', () => {
  const payload = `for (;;);${JSON.stringify({
    require: [
      [
        'ScheduledServerJS',
        'handle',
        null,
        [
          {
            __bbox: {
              result: {
                data: {
                  xdt_api__v1__clips__user__connection_v2: {
                    edges: [
                      {
                        node: {
                          media: {
                            id: '1',
                            code: 'ABC123',
                            play_count: 101,
                            like_count: 9,
                            comment_count: 3,
                            taken_at: 1712600000,
                            caption: { text: 'hello world' },
                            cross_post_source: 'facebook_story',
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        ],
      ],
    ],
  })}`

  const result = parseRecentReelsFromNetworkPayloads([payload], {
    username: 'nasa',
    limit: 20,
    now: fixedNow,
  })

  assert.ok(result)
  assert.equal(result.source, 'network')
  assert.equal(result.fetchedAt, '2026-04-08T20:00:00.000Z')
  assert.deepEqual(result.reels, [
    {
      id: '1',
      shortcode: 'ABC123',
      url: 'https://www.instagram.com/reel/ABC123/',
      coverUrl: null,
      videoUrl: null,
      caption: 'hello world',
      views: 101,
      likes: 9,
      comments: 3,
      publishedAt: '2024-04-08T18:13:20.000Z',
      isCrossPostedToFacebook: true,
      hasFullDetails: false,
    },
  ])
})

test('extracts reels and paging info from clips REST payloads', () => {
  const payload = JSON.stringify({
    items: [
      {
        media: {
          id: '1',
          code: 'REST123',
          play_count: 999,
          like_count: 123,
          comment_count: 12,
          taken_at: 1712611200,
          caption: { text: 'clip rest' },
          fb_play_count: 50,
          image_versions2: { candidates: [{ url: 'https://cdn.example.com/rest.jpg' }] },
        },
      },
    ],
    paging_info: {
      more_available: true,
      max_id: 'cursor123',
    },
  })

  const result = parseRecentReelsFromNetworkPayloads([payload], {
    username: 'nasa',
    limit: 20,
    now: fixedNow,
  })

  assert.ok(result)
  assert.equal(result.reels[0]?.shortcode, 'REST123')
  assert.equal(result.reels[0]?.isCrossPostedToFacebook, true)

  assert.deepEqual(extractRecentReelsPageInfoFromPayloads([payload]), {
    fetchedCount: 1,
    endCursor: 'cursor123',
    hasNextPage: true,
  })
})

test('extracts reels from HTML application/json scripts as fallback', () => {
  const html = `
    <html>
      <body>
        <script type="application/json">${JSON.stringify({
          require: [
            [
              'ScheduledServerJS',
              'handle',
              null,
              [
                {
                  __bbox: {
                    result: {
                      data: {
                        xdt_api__v1__clips__user__connection_v2: {
                          edges: [
                            {
                              node: {
                                media: {
                                  pk: '2',
                                  code: 'XYZ987',
                                  edge_media_preview_like: { count: 12 },
                                  edge_media_to_comment: { count: 4 },
                                  video_view_count: 222,
                                  taken_at_timestamp: 1712600100,
                                  edge_media_to_caption: {
                                    edges: [{ node: { text: 'from html' } }],
                                  },
                                  is_shared_to_fb: false,
                                },
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              ],
            ],
          ],
        })}</script>
      </body>
    </html>
  `

  const result = parseRecentReelsFromHtml(html, {
    username: 'nasa',
    limit: 20,
    now: fixedNow,
  })

  assert.ok(result)
  assert.equal(result.source, 'html-fallback')
  assert.deepEqual(result.reels[0], {
    id: '2',
    shortcode: 'XYZ987',
    url: 'https://www.instagram.com/reel/XYZ987/',
    coverUrl: null,
    videoUrl: null,
    caption: 'from html',
    views: 222,
    likes: 12,
    comments: 4,
    publishedAt: '2024-04-08T18:15:00.000Z',
    isCrossPostedToFacebook: false,
    hasFullDetails: false,
  })
})

test('detects private and not-found pages from html markers', () => {
  const privateError = detectInstagramPageError('<html>{"is_private":true}</html>', 'privateuser')
  assert.equal(privateError?.code, 'PRIVATE_PROFILE')

  const notFoundError = detectInstagramPageError("<html>Sorry, this page isn't available.</html>", 'ghost')
  assert.equal(notFoundError?.code, 'PROFILE_NOT_FOUND')

  const loggedOutNotFound = detectInstagramPageError('<html>Profile isn\'t available. The link may be broken.</html>', 'ghost')
  assert.equal(loggedOutNotFound?.code, 'PROFILE_NOT_FOUND')
})

test('extracts reels tab query metadata from HTML bootstrap', () => {
  const html = `
    <script type="application/json">
      {"expectedPreloaders":[{"queryID":"123","queryName":"OtherQuery"},{"actorID":"0","preloaderID":"foo","queryID":"26034716619511614","variables":{"data":{"include_feed_video":true,"page_size":12,"target_user_id":"528817151"}},"queryName":"PolarisProfileReelsTabContentQuery"}]}
    </script>
  `

  assert.deepEqual(extractReelsTabQueryMetadataFromHtml(html), {
    queryId: '26034716619511614',
    targetUserId: '528817151',
    pageSize: 12,
  })
})

test('extracts profile id from logged-out HTML variant', () => {
  const html = '<div>{"profile_id":"528817151","web_profile_info":true}</div>'
  assert.equal(extractProfileIdFromHtml(html), '528817151')
})

test('extracts profile summary from structured html and meta description fallback', () => {
  const html = `
    <html>
      <head>
        <title>NASA (@nasa) • Instagram photos and videos</title>
        <meta property="og:image" content="https://cdn.example.com/nasa-meta.jpg" />
        <meta name="description" content="103M followers, 95 following, 4,705 posts — NASA (@nasa) on Instagram: &quot;In our Moon era 🚀&quot;" />
      </head>
      <body>
        <script type="application/json">{"biography":"In our Moon era \\ud83d\\ude80","full_name":"NASA","profile_pic_url_hd":"https:\/\/cdn.example.com\/nasa.jpg","follower_count":103622865,"following_count":95,"media_count":4705}</script>
      </body>
    </html>
  `

  assert.deepEqual(extractProfileSummaryFromHtml(html, 'nasa'), {
    username: 'nasa',
    displayName: 'NASA',
    isVerified: null,
    categoryLabel: null,
    bio: 'In our Moon era 🚀',
    avatarUrl: 'https://cdn.example.com/nasa.jpg',
    postsCount: 4705,
    followersCount: 103622865,
    followingCount: 95,
  })
})

test('fills missing profile fields from logged-out body text fallback', () => {
  const profile = mergeProfileSummaryWithBodyText(
    {
      username: 'nasa',
      displayName: 'NASA',
      isVerified: null,
      categoryLabel: null,
      bio: null,
      avatarUrl: null,
      postsCount: null,
      followersCount: null,
      followingCount: null,
    },
    ['Log In', 'Sign Up', 'nasa', 'NASA', '4,705 posts', '103M followers', '95 following', 'In our Moon era 🚀', 'Follow'].join('\n'),
  )

  assert.deepEqual(profile, {
    username: 'nasa',
    displayName: 'NASA',
    isVerified: null,
    categoryLabel: null,
    bio: 'In our Moon era 🚀',
    avatarUrl: null,
    postsCount: 4705,
    followersCount: 103000000,
    followingCount: 95,
  })
})

test('separates category label from biography in body text fallback', () => {
  const profile = mergeProfileSummaryWithBodyText(
    {
      username: 'devcelio',
      displayName: 'Celio 💻',
      isVerified: null,
      categoryLabel: null,
      bio: null,
      avatarUrl: null,
      postsCount: 60,
      followersCount: 7046,
      followingCount: 173,
    },
    [
      'Log In',
      'Sign Up',
      'devcelio',
      'Celio 💻',
      '60 posts',
      '7,046 followers',
      '173 following',
      'Digital creator',
      '👾 Programação, lifestyle e piadas ruins',
      '📬 contact.me@devcelio.page',
      '⬇️ Conheça a Napkin.ai',
      'Currículo',
    ].join('\n'),
  )

  assert.deepEqual(profile, {
    username: 'devcelio',
    displayName: 'Celio 💻',
    isVerified: null,
    categoryLabel: 'Digital creator',
    bio: '👾 Programação, lifestyle e piadas ruins\n📬 contact.me@devcelio.page\n⬇️ Conheça a Napkin.ai',
    avatarUrl: null,
    postsCount: 60,
    followersCount: 7046,
    followingCount: 173,
  })
})

test('truncates bio ending with "... more" correctly for danits.dev edge case', () => {
  const profile = mergeProfileSummaryWithBodyText(
    {
      username: 'danits.dev',
      displayName: 'danits.dev',
      isVerified: null,
      categoryLabel: null,
      bio: null,
      avatarUrl: null,
      postsCount: null,
      followersCount: null,
      followingCount: null,
    },
    `
Log In
Sign Up
@danits.dev
danits.dev
Software
me {
status: code();...
more
9 posts
1,540 followers
390 following
    `,
  )

  assert.strictEqual(profile.username, 'danits.dev')
  assert.strictEqual(profile.displayName, 'danits.dev')
  assert.strictEqual(profile.isVerified, null)
  assert.strictEqual(profile.categoryLabel, null)
  assert.strictEqual(profile.bio, 'me {\nstatus: code();...')
  assert.strictEqual(profile.postsCount, 9)
  assert.strictEqual(profile.followersCount, 1540)
  assert.strictEqual(profile.followingCount, 390)
})

test('ignores login wall body text when it does not resemble a profile', () => {
  const profile = mergeProfileSummaryWithBodyText(
    {
      username: 'nasa',
      displayName: 'NASA',
      isVerified: null,
      categoryLabel: null,
      bio: 'In our Moon era 🚀',
      avatarUrl: 'https://cdn.example.com/nasa.jpg',
      postsCount: 4708,
      followersCount: 103830455,
      followingCount: 95,
    },
    ['Log In', 'Sign Up', 'See photos, videos and more from friends.', 'Meta', 'About', 'Jobs'].join('\n'),
  )

  assert.deepEqual(profile, {
    username: 'nasa',
    displayName: 'NASA',
    isVerified: null,
    categoryLabel: null,
    bio: 'In our Moon era 🚀',
    avatarUrl: 'https://cdn.example.com/nasa.jpg',
    postsCount: 4708,
    followersCount: 103830455,
    followingCount: 95,
  })
})

test('extracts exact profile summary from web profile info payload', () => {
  const payload = JSON.stringify({
    data: {
      user: {
        id: '77177102065',
        full_name: 'Celio 💻',
        biography: '👾 Programação, lifestyle e piadas ruins',
        category_name: 'Digital creator',
        profile_pic_url_hd: 'https://cdn.example.com/devcelio.jpg',
        is_verified: false,
        edge_owner_to_timeline_media: { count: 60 },
        edge_followed_by: { count: 7071 },
        edge_follow: { count: 175 },
      },
    },
  })

  assert.deepEqual(parseProfileSummaryFromWebProfileInfoPayload(payload, 'devcelio'), {
    profileId: '77177102065',
    profile: {
      username: 'devcelio',
      displayName: 'Celio 💻',
      isVerified: false,
      categoryLabel: 'Digital creator',
      bio: '👾 Programação, lifestyle e piadas ruins',
      avatarUrl: 'https://cdn.example.com/devcelio.jpg',
      postsCount: 60,
      followersCount: 7071,
      followingCount: 175,
    },
  })
})

test('extracts exact profile summary from graphql payload', () => {
  const payload = JSON.stringify({
    data: {
      user: {
        pk: '9301267495',
        full_name: 'LOUD',
        biography: 'Follow the noise',
        profile_pic_url: 'https://cdn.example.com/loud.jpg',
        is_verified: true,
        follower_count: 11430757,
        following_count: 99,
        media_count: 1854,
      },
    },
  })

  assert.deepEqual(parseProfileSummaryFromGraphqlPayload(payload, 'loudgg'), {
    profileId: '9301267495',
    profile: {
      username: 'loudgg',
      displayName: 'LOUD',
      isVerified: true,
      categoryLabel: null,
      bio: 'Follow the noise',
      avatarUrl: 'https://cdn.example.com/loud.jpg',
      postsCount: 1854,
      followersCount: 11430757,
      followingCount: 99,
    },
  })
})

test('extracts detail fields from post root query payload', () => {
  const payload = JSON.stringify({
    data: {
      xdt_api__v1__media__shortcode__web_info: {
        items: [
          {
            code: 'DW38lK6jloT',
            id: '3870828841879362067_1104426670',
            taken_at: 1775658866,
            view_count: 2065368,
            like_count: 122903,
            comment_count: 1112,
            crosspost_metadata: null,
            caption: {
              text: 'Hi! I am Rise!',
              created_at: 1775658830,
            },
          },
        ],
      },
    },
  })

  assert.deepEqual(parseReelDetailFromPayload(payload, 'DW38lK6jloT'), {
    id: '3870828841879362067_1104426670',
    shortcode: 'DW38lK6jloT',
    url: 'https://www.instagram.com/reel/DW38lK6jloT/',
    coverUrl: null,
    videoUrl: null,
    caption: 'Hi! I am Rise!',
    views: 2065368,
    likes: 122903,
    comments: 1112,
    publishedAt: '2026-04-08T14:34:26.000Z',
    isCrossPostedToFacebook: null,
    hasFullDetails: true,
  })
})
