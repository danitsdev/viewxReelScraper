import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, SVGProps } from 'react'

import { ApiError, buildAvatarProxyUrl, buildMediaProxyUrl, fetchRecentReelsOverview, fetchReelDetail } from './lib/api'
import type { RecentReelsResponse, ReelItem } from './types/api'
import { translations, type Language } from './translations'

export default function App() {
  const [username, setUsername] = useState('')
  const [isLoadingOverview, setIsLoadingOverview] = useState(false)
  const [overview, setOverview] = useState<RecentReelsResponse | null>(null)
  const [activeShortcode, setActiveShortcode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pendingShortcodesRef = useRef(new Set<string>())
  
  const [lang, setLang] = useState<Language>(() => {
    return (localStorage.getItem('viewx_lang') as Language) || 'pt'
  })

  const t = translations[lang]

  const toggleLang = () => {
    setLang(prev => {
      const newLang = prev === 'pt' ? 'en' : 'pt'
      localStorage.setItem('viewx_lang', newLang)
      return newLang
    })
  }

  const activeReel = useMemo(() => {
    return overview?.reels.find((reel) => reel.shortcode === activeShortcode) ?? null
  }, [activeShortcode, overview])

  const analytics = useMemo(() => {
    if (!overview) return null
    return calculateAnalytics(overview.reels) ?? overview.analytics
  }, [overview])

  const loadProfile = async (targetUser: string, updateUrl = true) => {
    const target = targetUser.trim().replace('@', '')
    if (!target) {
      setError(t.typeUsername)
      setOverview(null)
      setActiveShortcode(null)
      return
    }

    if (updateUrl) {
      const newUrl = new URL(window.location.href)
      newUrl.searchParams.set('u', target)
      window.history.pushState({}, '', newUrl)
    }

    setError(null)
    try {
      setIsLoadingOverview(true)
      const data = await fetchRecentReelsOverview(target)
      setOverview(data)
      setActiveShortcode(null)
    } catch (err) {
      setOverview(null)
      setActiveShortcode(null)
      if (err instanceof ApiError) {
        setError(buildErrorMessage(err, lang))
      } else {
        setError(t.serviceUnavailable)
      }
    } finally {
      setIsLoadingOverview(false)
    }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    await loadProfile(username)
  }

  const handleExportCSV = () => {
    if (!overview) return

    const headers = t.csvHeaders
    const rows = overview.reels.map((r) => {
      const engagement = r.views ? (((r.likes || 0) + (r.comments || 0)) / r.views * 100).toFixed(2) : '0.00'
      return [
        r.url,
        r.shortcode,
        r.publishedAt || '',
        r.views || 0,
        r.likes || 0,
        r.comments || 0,
        engagement,
        r.isCrossPostedToFacebook ? t.yes : t.no,
        (r.caption || '').replace(/\n/g, ' ').replace(/"/g, '""')
      ]
    })

    const csvContent = [
      headers.join(','),
      ...rows.map((row) => row.map((cell) => `"${cell}"`).join(','))
    ].join('\n')

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.setAttribute('href', url)
    link.setAttribute('download', `viewx_relatorio_${overview.profile.username}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search)
      const userFromUrl = params.get('u')
      if (userFromUrl) {
        setUsername(userFromUrl)
        void loadProfile(userFromUrl, false)
      } else {
        setOverview(null)
        setUsername('')
        setError(null)
      }
    }

    handlePopState()
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]) // Added lang to deps so it translates errors if they reload

  useEffect(() => {
    if (!overview) return

    let cancelled = false

    const hydrateReelDetail = async (shortcode: string) => {
      if (pendingShortcodesRef.current.has(shortcode)) return
      pendingShortcodesRef.current.add(shortcode)

      try {
        const { reel } = await fetchReelDetail(shortcode)
        if (cancelled) return

        setOverview((current) => {
          if (!current) return current
          return {
            ...current,
            reels: current.reels.map((item) => item.shortcode === reel.shortcode ? mergeReelData(item, reel) : item),
          }
        })
      } catch {
        // Silently fail and keep overview data
      } finally {
        pendingShortcodesRef.current.delete(shortcode)
      }
    }

    const hydratePriorityReels = async () => {
      const priorityShortcodes = [
        activeShortcode,
        ...overview.reels.slice(0, 4).map((reel) => reel.shortcode),
      ].filter((value, index, array): value is string => Boolean(value) && array.indexOf(value) === index)

      const missingDetails = priorityShortcodes.filter((shortcode) => {
        const reel = overview.reels.find((item) => item.shortcode === shortcode)
        return reel && !reel.hasFullDetails
      })

      if (cancelled || missingDetails.length === 0) return

      await Promise.allSettled(missingDetails.map((shortcode) => hydrateReelDetail(shortcode)))
    }

    void hydratePriorityReels()

    return () => {
      cancelled = true
    }
  }, [activeShortcode, overview])

  return (
    <main className="min-h-screen relative bg-[#0a0a0a] text-slate-200 font-sans selection:bg-[#ff4b4b]/30 pb-20 overflow-x-hidden flex flex-col">
      {/* Absolute top-right Lang Toggle for Landing Page */}
      {!overview && !isLoadingOverview && !error && (
        <div className="absolute top-4 right-4 md:top-6 md:right-8 z-50">
          <button onClick={toggleLang} className="flex items-center justify-center h-9 w-9 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 transition-colors shadow-sm cursor-pointer group">
            <span className="text-[10px] font-bold text-slate-300 group-hover:text-white transition-colors">{lang.toUpperCase()}</span>
          </button>
        </div>
      )}

      {!overview && !isLoadingOverview && !error ? (
        // --- Landing Page State ---
        <div className="flex-1 flex flex-col items-center justify-center px-4 relative z-10">
            <div className="w-full max-w-xl text-center space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-700">
              <div className="font-display text-5xl md:text-6xl font-black tracking-tighter text-white drop-shadow-[0_0_25px_rgba(255,75,75,0.4)]">
                VIEW<span className="text-transparent bg-clip-text bg-gradient-to-r from-[#ff4b4b] to-orange-500">X</span>
              </div>
            
            <div className="space-y-3">
              <h1 className="font-display text-2xl md:text-3xl font-semibold tracking-tight text-white/90">
                {t.heroTitle}
              </h1>
              <p className="text-slate-400 font-light text-base md:text-lg max-w-lg mx-auto leading-relaxed">
                {t.heroSub}
              </p>
            </div>

            <form className="relative group w-full max-w-md mx-auto mt-8 flex items-center" onSubmit={handleSubmit}>
              <div className="absolute left-0 pl-5 z-10 text-slate-400 group-focus-within:text-white transition-colors duration-300 pointer-events-none">
                <SearchIcon className="h-5 w-5" />
              </div>
              <input
                className="w-full rounded-2xl border border-white/5 bg-[#141414]/80 backdrop-blur-md py-4 pl-14 pr-32 text-base text-white outline-none transition-all duration-300 placeholder:text-slate-500 focus:border-[#ff4b4b]/50 focus:bg-[#1a1a1a]/90 focus:ring-4 focus:ring-[#ff4b4b]/10 shadow-[0_8px_30px_rgb(0,0,0,0.5)] relative z-0"
                placeholder={t.searchPlaceholder}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoFocus
              />
              <button
                className="absolute right-1.5 top-1.5 bottom-1.5 rounded-xl bg-gradient-to-r from-[#ff4b4b] to-[#ff6b4b] px-6 text-sm font-bold text-white transition-all duration-300 hover:shadow-[0_0_20px_rgba(255,75,75,0.4)] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 z-10 cursor-pointer"
                type="submit"
                disabled={!username.trim()}
              >
                {t.analyzeBtn}
              </button>
            </form>
          </div>
        </div>
      ) : (
        // --- Dashboard State ---
        <div className="relative z-10 flex-1 flex flex-col">
          {/* Sticky Header */}
          <nav className="sticky top-0 z-40 border-b border-white/5 bg-[#0a0a0a]/80 backdrop-blur-xl">
            <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
              <button 
                type="button"
                onClick={() => { 
                  setOverview(null); 
                  setError(null); 
                  setUsername(''); 
                  window.history.pushState({}, '', window.location.pathname);
                }}
                className="flex items-center gap-1 text-xl md:text-2xl font-black tracking-tighter text-white hover:opacity-80 transition-opacity shrink-0 cursor-pointer"
              >
                VIEW<span className="text-[#ff4b4b]">X</span>
              </button>

              <div className="flex items-center gap-3 w-full md:w-auto max-w-[240px] sm:max-w-sm md:max-w-md justify-end flex-1">
                <form className="relative group flex items-center flex-1" onSubmit={handleSubmit}>
                  <div className="absolute left-0 pl-3.5 z-10 text-slate-400 group-focus-within:text-white transition-colors duration-300 pointer-events-none">
                    <SearchIcon className="h-4 w-4" />
                  </div>
                  <input
                    className="w-full rounded-full border border-white/10 bg-[#141414]/80 backdrop-blur-sm py-2 pl-10 pr-20 md:pr-24 text-sm text-white outline-none transition-all placeholder:text-slate-500 focus:border-[#ff4b4b]/50 focus:bg-[#1a1a1a] focus:ring-2 focus:ring-[#ff4b4b]/20 shadow-inner relative z-0"
                    placeholder={t.headerSearchPlaceholder}
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                  />
                  <button
                    className="absolute right-1 top-1 bottom-1 rounded-full bg-white/10 px-3 md:px-4 text-xs font-medium text-white transition-all hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50 z-10 cursor-pointer"
                    type="submit"
                    disabled={isLoadingOverview || !username.trim()}
                  >
                    {isLoadingOverview ? <SpinnerIcon className="h-4 w-4 animate-spin" /> : t.searchBtn}
                  </button>
                </form>

                <button onClick={toggleLang} className="flex items-center justify-center h-9 w-9 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 transition-colors cursor-pointer shrink-0 group">
                  <span className="text-[10px] font-bold text-slate-300 group-hover:text-white transition-colors">{lang.toUpperCase()}</span>
                </button>
              </div>
            </div>
          </nav>

          <div className="mx-auto w-full max-w-7xl px-4 mt-8 sm:px-6 lg:px-8 space-y-8 animate-in fade-in duration-500">
            
            {error && (
              <div className="rounded-xl border border-red-500/20 bg-gradient-to-r from-red-500/10 to-transparent px-5 py-4 text-sm flex items-start gap-3 backdrop-blur-sm shadow-lg">
                <ErrorIcon className="h-5 w-5 text-[#ff4b4b] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-red-400">{t.analysisError}</p>
                  <p className="text-red-200/80 mt-0.5">{error}</p>
                </div>
              </div>
            )}

            {isLoadingOverview && !overview && (
              <div className="flex flex-col items-center justify-center py-28 space-y-6">
                <div className="relative flex items-center justify-center">
                  <div className="absolute inset-0 rounded-full bg-[#ff4b4b]/15 blur-2xl"></div>
                  <div className="relative flex h-16 w-16 items-center justify-center rounded-full border border-white/10 bg-[#141414]/80 shadow-[0_0_35px_rgba(255,75,75,0.12)]">
                    <SpinnerIcon className="h-8 w-8 animate-spin text-[#ff4b4b]" />
                  </div>
                </div>
                <div className="space-y-2 text-center">
                  <p className="font-display text-lg font-bold tracking-tight text-white">{t.gatheringData}</p>
                  <p className="text-sm text-slate-500">{t.gatheringDataDesc}</p>
                </div>
              </div>
            )}

            {overview && (
              <>
                {/* Profile Header */}
                <div className="flex flex-col md:flex-row items-center md:items-start justify-between gap-6 md:gap-8 rounded-3xl border border-white/5 bg-[#141414]/80 p-6 md:p-8 shadow-xl relative overflow-hidden group/header hover:shadow-2xl transition-all duration-500">
                  <div className="absolute inset-0 bg-gradient-to-r from-white/[0.01] to-transparent opacity-0 group-hover/header:opacity-100 transition-opacity duration-700 pointer-events-none"></div>
                  
                  <div className="flex flex-col md:flex-row items-center md:items-start gap-5 relative z-10 text-center md:text-left w-full md:w-auto flex-1">
                    <div className="h-24 w-24 shrink-0 rounded-full bg-gradient-to-tr from-[#ff4b4b] via-orange-500 to-[#ff9b4b] p-[2px] shadow-[0_0_30px_rgba(255,75,75,0.2)] group-hover/header:shadow-[0_0_40px_rgba(255,75,75,0.3)] transition-shadow duration-500">
                      <div className="h-full w-full overflow-hidden rounded-full border-[3px] border-[#141414] bg-[#141414]">
                        {overview.profile.avatarUrl ? (
                          <img className="h-full w-full object-cover" src={buildAvatarProxyUrl(overview.profile.avatarUrl) ?? undefined} alt={overview.profile.username} />
                        ) : (
                          <div className="grid h-full w-full place-items-center text-3xl font-bold text-white bg-gradient-to-br from-[#1a1a1a] to-[#0a0a0a]">
                            {overview.profile.username.charAt(0).toUpperCase()}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex-1 max-w-2xl">
                      <div className="flex items-center justify-center md:justify-start gap-2">
                        <h1 className="font-display text-2xl md:text-3xl font-extrabold text-white tracking-tight">@{overview.profile.username}</h1>
                        {overview.profile.isVerified ? <VerifiedBadgeIcon className="h-5 w-5 shrink-0 text-[#4da3ff]" /> : null}
                      </div>
                      {overview.profile.displayName && (
                         <span className="block text-sm font-medium text-slate-400 mt-1">{overview.profile.displayName}</span>
                      )}
                      {overview.profile.bio && (
                         <p className="text-[13px] md:text-sm text-slate-300 mt-4 whitespace-pre-line leading-relaxed mx-auto md:mx-0">
                           {overview.profile.bio}
                         </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 md:flex md:gap-8 relative z-10 w-full md:w-auto pt-6 md:pt-0 border-t border-white/10 md:border-0 shrink-0">
                    <div className="flex flex-col items-center justify-center text-center">
                      <div className="text-xl md:text-2xl font-black text-white">{formatMetric(overview.profile.followersCount, lang)}</div>
                      <div className="text-[9px] md:text-[10px] font-bold text-slate-500 uppercase tracking-widest mt-1">{t.followers}</div>
                    </div>
                    <div className="w-px bg-white/10 hidden md:block"></div>
                    <div className="flex flex-col items-center justify-center text-center">
                      <div className="text-xl md:text-2xl font-black text-white">{formatMetric(overview.profile.postsCount, lang)}</div>
                      <div className="text-[9px] md:text-[10px] font-bold text-slate-500 uppercase tracking-widest mt-1">{t.posts}</div>
                    </div>
                    <div className="w-px bg-white/10 hidden md:block"></div>
                    <div className="flex flex-col items-center justify-center text-center">
                      <div className="text-xl md:text-2xl font-black text-white">{formatMetric(overview.profile.followingCount, lang)}</div>
                      <div className="text-[9px] md:text-[10px] font-bold text-slate-500 uppercase tracking-widest mt-1">{t.following}</div>
                    </div>
                  </div>
                </div>

                {/* Metrics Row */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-2xl border border-white/5 bg-[#111111]/80 backdrop-blur-sm p-5 md:p-6 relative overflow-hidden shadow-lg group hover:border-[#ff4b4b]/30 hover:bg-[#ff4b4b]/[0.02] hover:-translate-y-1 transition-all duration-300 cursor-default">
                    <div className="absolute right-[-5px] top-[-5px] p-4 opacity-5 group-hover:opacity-10 group-hover:scale-110 group-hover:rotate-12 group-hover:text-[#ff4b4b] transition-all duration-500">
                      <EyeIcon className="h-16 w-16" />
                    </div>
                    <div className="relative z-10">
                       <p className="text-[9px] md:text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2 group-hover:text-[#ff4b4b]/80 transition-colors">{t.avgViews}</p>
                       <p className="text-2xl md:text-3xl font-black text-white tracking-tight">{formatMetric(analytics?.averageViews, lang)}</p>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/5 bg-[#111111]/80 backdrop-blur-sm p-5 md:p-6 relative overflow-hidden shadow-lg group hover:border-[#ff4b4b]/30 hover:bg-[#ff4b4b]/[0.02] hover:-translate-y-1 transition-all duration-300 cursor-default">
                    <div className="absolute right-[-5px] top-[-5px] p-4 opacity-5 group-hover:opacity-10 group-hover:scale-110 group-hover:rotate-12 group-hover:text-[#ff4b4b] transition-all duration-500">
                      <HeartIcon className="h-16 w-16" />
                    </div>
                    <div className="relative z-10">
                       <p className="text-[9px] md:text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2 group-hover:text-[#ff4b4b]/80 transition-colors">{t.avgLikes}</p>
                       <p className="text-2xl md:text-3xl font-black text-white tracking-tight">{formatMetric(analytics?.averageLikes, lang)}</p>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/5 bg-[#111111]/80 backdrop-blur-sm p-5 md:p-6 relative overflow-hidden shadow-lg group hover:border-[#ff4b4b]/30 hover:bg-[#ff4b4b]/[0.02] hover:-translate-y-1 transition-all duration-300 cursor-default">
                    <div className="absolute right-[-5px] top-[-5px] p-4 opacity-5 group-hover:opacity-10 group-hover:scale-110 group-hover:rotate-12 group-hover:text-[#ff4b4b] transition-all duration-500">
                      <FireIcon className="h-16 w-16" />
                    </div>
                    <div className="relative z-10">
                       <p className="text-[9px] md:text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2 group-hover:text-[#ff4b4b]/80 transition-colors">{t.engagement}</p>
                       <p className="text-2xl md:text-3xl font-black text-white tracking-tight">{formatRate(analytics?.averageEngagementRate)}</p>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/5 bg-[#111111]/80 backdrop-blur-sm p-5 md:p-6 relative overflow-hidden shadow-lg group hover:border-[#ff4b4b]/30 hover:bg-[#ff4b4b]/[0.02] hover:-translate-y-1 transition-all duration-300 cursor-default">
                    <div className="absolute right-[-5px] top-[-5px] p-4 opacity-5 group-hover:opacity-10 group-hover:scale-110 group-hover:rotate-12 group-hover:text-[#ff4b4b] transition-all duration-500">
                      <CalendarIcon className="h-16 w-16" />
                    </div>
                    <div className="relative z-10">
                       <p className="text-[9px] md:text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2 group-hover:text-[#ff4b4b]/80 transition-colors">{t.weeklyFreq}</p>
                       <p className="text-2xl md:text-3xl font-black text-white tracking-tight flex items-baseline gap-1.5">
                         {formatFrequency(analytics?.postingFrequencyPerWeek)}
                         <span className="text-[10px] md:text-[11px] font-bold text-white/30 uppercase tracking-widest">{t.weeklyFreqUnit}</span>
                       </p>
                    </div>
                  </div>
                </div>

                {/* Reels Grid */}
                <div>
                  <div className="flex items-center justify-between mb-6 mt-10 gap-2">
                    <div className="min-w-0">
                       <h2 className="text-lg md:text-xl font-bold text-white tracking-tight flex items-center gap-1.5 md:gap-2 truncate">
                         <PlayIcon className="h-4 w-4 md:h-5 md:w-5 text-[#ff4b4b] shrink-0" />
                         <span className="truncate">{t.recentReels}</span>
                       </h2>
                    </div>
                    <button
                      onClick={handleExportCSV}
                      className="inline-flex items-center gap-1.5 md:gap-2 rounded-xl bg-white/5 border border-white/10 px-3 md:px-4 py-1.5 md:py-2 text-xs md:text-sm font-semibold text-white transition-all hover:bg-white/10 active:scale-95 shadow-sm cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <DownloadIcon className="h-3.5 w-3.5 md:h-4 md:w-4" />
                      {t.exportCSV}
                    </button>
                  </div>

                  {overview.reels.length === 0 ? (
                    <div className="rounded-3xl border border-white/5 bg-[#111111]/50 p-16 text-center">
                      <p className="text-slate-400 font-medium">{t.noReels}</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5">
                      {overview.reels.map((reel) => (
                        <ReelCard
                          key={reel.id}
                          reel={reel}
                          isActive={activeShortcode === reel.shortcode}
                          onOpen={() => setActiveShortcode(reel.shortcode)}
                          lang={lang}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <ReelModal reel={activeReel} onClose={() => setActiveShortcode(null)} lang={lang} />
        </div>
      )}
    </main>
  )
}

function ReelCard({ reel, isActive, onOpen, lang }: { reel: ReelItem; isActive: boolean; onOpen: () => void; lang: Language }) {
  const t = translations[lang]
  const coverUrl = buildMediaProxyUrl(reel.coverUrl)

  return (
    <button
      type="button"
      onClick={onOpen}
      className={[
        'group relative flex aspect-[9/16] w-full flex-col overflow-hidden rounded-2xl bg-[#141414] text-left transition-all duration-300 cursor-pointer',
        isActive ? 'ring-2 ring-[#ff4b4b] shadow-[0_0_20px_rgba(255,75,75,0.3)] z-10 scale-[1.02]' : 'ring-1 ring-white/10 hover:ring-[#ff4b4b]/30 hover:shadow-xl hover:-translate-y-1'
      ].join(' ')}
    >
      {/* Background Image */}
      {coverUrl ? (
        <img className="absolute inset-0 h-full w-full object-cover opacity-80 transition-all duration-700 group-hover:scale-105 group-hover:opacity-60" src={coverUrl} alt={reel.shortcode} />
      ) : (
        <div className="absolute inset-0 bg-[#111] flex items-center justify-center text-xs text-slate-600 font-medium">{t.coverUnavailable}</div>
      )}

      {/* Gradient Overlay */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent transition-opacity duration-300"></div>

      {/* Badges (Top) */}
      <div className="absolute top-2.5 left-2.5 right-2.5 flex justify-between items-start gap-2">
        <div className="flex flex-col gap-1.5 items-start">
          {reel.isCrossPostedToFacebook && (
            <div className="rounded bg-[#1877F2]/90 backdrop-blur px-1.5 py-0.5 text-[8px] font-bold text-white uppercase tracking-wider shadow-sm">
              FB
            </div>
          )}
          {reel.publishedAt && (
             <div className="rounded bg-black/60 backdrop-blur px-1.5 py-0.5 text-[9px] font-medium text-slate-200 shadow-sm border border-white/5">
               {new Date(reel.publishedAt).toLocaleDateString(lang === 'pt' ? 'pt-BR' : 'en-US', { month: 'short', day: 'numeric' })}
             </div>
          )}
        </div>
      </div>

      {/* Center Play Overlay */}
      <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none">
        <PlayIcon className="h-14 w-14 text-[#ff4b4b] drop-shadow-[0_0_15px_rgba(255,75,75,0.8)] scale-90 group-hover:scale-110 transition-transform duration-300" />
      </div>

      {/* Content (Bottom) */}
      <div className="absolute bottom-0 left-0 right-0 p-4 z-10 flex flex-col justify-end w-full">
        <div className="flex items-center justify-between w-full text-[11px] font-bold text-white mb-2">
          <div className="flex items-center gap-1.5 drop-shadow-md">
            <EyeIcon className="h-3.5 w-3.5 text-white" />
            {formatMetric(reel.views, lang)}
          </div>
          <div className="flex items-center gap-1.5 drop-shadow-md">
            <HeartIcon className="h-3.5 w-3.5 text-white" />
            {formatMetric(reel.likes, lang)}
          </div>
        </div>
        
        <p className="line-clamp-2 text-[11px] leading-snug text-slate-200 font-medium opacity-90 drop-shadow-md group-hover:text-white transition-colors duration-300">
          {buildCaptionPreview(reel.caption, lang)}
        </p>
      </div>
    </button>
  )
}

function ReelModal({ reel, onClose, lang }: { reel: ReelItem | null; onClose: () => void; lang: Language }) {
  const [copiedShortcode, setCopiedShortcode] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const t = translations[lang]

  useEffect(() => {
    setIsPlaying(false)
  }, [reel?.shortcode])

  if (!reel) return null

  const handleCopy = async () => {
    if (!reel.caption) return
    try {
      await navigator.clipboard.writeText(reel.caption)
      setCopiedShortcode(reel.shortcode)
      window.setTimeout(() => {
        setCopiedShortcode((current) => current === reel.shortcode ? null : current)
      }, 2000)
    } catch {
      setCopiedShortcode(null)
    }
  }

  const isCopied = copiedShortcode === reel.shortcode
  const coverUrl = buildMediaProxyUrl(reel.coverUrl)

  // Calculate Engagement based on Views
  const totalEngagement = (reel.likes ?? 0) + (reel.comments ?? 0);
  const engagementRate = reel.views ? ((totalEngagement / reel.views) * 100).toFixed(2) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 md:p-6 backdrop-blur-sm animate-in fade-in duration-300" onClick={onClose}>
      <div className="flex w-full max-w-[900px] max-h-[90vh] md:max-h-[85vh] flex-col overflow-hidden rounded-[2rem] bg-[#111111] border border-white/10 shadow-[0_0_50px_rgba(0,0,0,0.8)] md:flex-row scale-100 animate-in zoom-in-95 duration-300" onClick={(e) => e.stopPropagation()}>
        
        {/* Mobile Header (Hidden on Desktop) */}
        <div className="flex md:hidden items-start justify-between p-5 border-b border-white/5 shrink-0 bg-[#141414] z-20">
          <div className="space-y-1">
             <h3 className="text-lg font-bold text-white tracking-tight">{t.reelAnalysis}</h3>
             <div className="flex items-center gap-2">
               <span className="text-xs font-medium text-slate-400">
                 {reel.publishedAt ? formatDate(reel.publishedAt, lang) : t.dateUnavailable}
               </span>
               {reel.isCrossPostedToFacebook && (
                 <>
                   <span className="text-slate-600">•</span>
                   <span className="text-[10px] font-bold text-[#1877F2] uppercase tracking-wider bg-[#1877F2]/10 px-2 py-0.5 rounded border border-[#1877F2]/20">
                     FB
                   </span>
                 </>
               )}
             </div>
          </div>
          <button
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/5 border border-white/10 text-slate-400 transition-all hover:bg-white/10 hover:text-white shrink-0"
            onClick={onClose}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Left Side: Video/Image Area */}
        <div className="relative w-full h-[35vh] md:h-auto md:w-5/12 bg-black flex items-center justify-center overflow-hidden shrink-0 group p-3 md:p-4">
          {coverUrl && (
             <img className="h-full w-full object-cover opacity-30 blur-2xl scale-125 absolute inset-0" src={coverUrl} alt="Background blur" />
          )}
          <div className="relative z-10 h-full aspect-[9/16] max-w-full overflow-hidden rounded-[1.4rem] bg-black shadow-[0_0_30px_rgba(0,0,0,0.45)]">
            {isPlaying && reel.videoUrl ? (
              <video
                src={reel.videoUrl}
                className="h-full w-full object-contain bg-black"
                controls
                autoPlay
                playsInline
              />
            ) : coverUrl ? (
              <img className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.02]" src={coverUrl} alt={reel.shortcode} />
            ) : (
              <div className="w-full h-full bg-[#0a0a0a] flex items-center justify-center">
                <VideoIcon className="h-16 w-16 text-white/10" />
              </div>
            )}

            {(!isPlaying || !reel.videoUrl) && (
              reel.videoUrl ? (
                <button onClick={() => setIsPlaying(true)} className="absolute inset-0 z-20 flex items-center justify-center group/play bg-black/10 hover:bg-black/30 transition-colors duration-300 cursor-pointer">
                  <PlayIcon className="h-20 w-20 text-[#ff4b4b] drop-shadow-[0_0_25px_rgba(255,75,75,0.8)] group-hover/play:scale-110 transition-transform duration-300" />
                </button>
              ) : (
                <a href={reel.url} target="_blank" rel="noreferrer" className="absolute inset-0 z-20 flex items-center justify-center group/play bg-black/10 hover:bg-black/30 transition-colors duration-300 cursor-pointer">
                  <PlayIcon className="h-20 w-20 text-[#ff4b4b] drop-shadow-[0_0_25px_rgba(255,75,75,0.8)] group-hover/play:scale-110 transition-transform duration-300" />
                </a>
              )
            )}
          </div>
        </div>

        {/* Right Side: Details Area */}
        <div className="relative flex-1 flex flex-col p-5 md:p-8 overflow-y-auto md:overflow-hidden bg-gradient-to-b from-[#141414] to-[#0f0f0f] custom-scrollbar">
          
          {/* Desktop Header (Hidden on Mobile) */}
          <div className="hidden md:flex items-start justify-between mb-8 shrink-0">
            <div className="space-y-1.5">
               <h3 className="text-xl font-bold text-white tracking-tight">{t.reelAnalysis}</h3>
               <div className="flex items-center gap-2">
                 <span className="text-xs font-medium text-slate-400">
                   {reel.publishedAt ? formatDate(reel.publishedAt, lang) : t.dateUnavailable}
                 </span>
                 {reel.isCrossPostedToFacebook && (
                   <>
                     <span className="text-slate-600">•</span>
                     <span className="text-[10px] font-bold text-[#1877F2] uppercase tracking-wider bg-[#1877F2]/10 px-2 py-0.5 rounded border border-[#1877F2]/20">
                       FB Cross-post
                     </span>
                   </>
                 )}
               </div>
            </div>
            <button
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/5 border border-white/10 text-slate-400 transition-all hover:bg-white/10 hover:text-white hover:rotate-90 shrink-0 cursor-pointer"
              onClick={onClose}
            >
              <CloseIcon className="h-5 w-5" />
            </button>
          </div>

          {/* Stats Grid */}
          <div className="grid grid-cols-4 gap-2 md:gap-3 mb-6 md:mb-8 shrink-0">
            <div className="rounded-xl border border-white/5 bg-[#1a1a1a] p-2 md:p-4 flex flex-col items-center justify-center text-center shadow-inner relative overflow-hidden">
              <div className="text-[8px] md:text-[9px] font-bold uppercase tracking-widest text-slate-500 mb-1 truncate w-full">{t.views}</div>
              <div className="text-base md:text-xl font-black text-white truncate w-full">{formatMetric(reel.views, lang)}</div>
            </div>
            <div className="rounded-xl border border-white/5 bg-[#1a1a1a] p-2 md:p-4 flex flex-col items-center justify-center text-center shadow-inner relative overflow-hidden">
              <div className="text-[8px] md:text-[9px] font-bold uppercase tracking-widest text-slate-500 mb-1 truncate w-full">{t.likes}</div>
              <div className="text-base md:text-xl font-black text-white truncate w-full">{formatMetric(reel.likes, lang)}</div>
            </div>
            <div className="rounded-xl border border-white/5 bg-[#1a1a1a] p-2 md:p-4 flex flex-col items-center justify-center text-center shadow-inner relative overflow-hidden">
              <div className="text-[8px] md:text-[9px] font-bold uppercase tracking-widest text-slate-500 mb-1 truncate w-full">{t.comments}</div>
              <div className="text-base md:text-xl font-black text-white truncate w-full">{formatMetric(reel.comments, lang)}</div>
            </div>
            <div className="rounded-xl border border-white/5 bg-[#1a1a1a] p-2 md:p-4 flex flex-col items-center justify-center text-center shadow-inner relative overflow-hidden">
              <div className="text-[8px] md:text-[9px] font-bold uppercase tracking-widest text-slate-500 mb-1 truncate w-full">{t.engagement}</div>
              <div className="text-base md:text-xl font-black text-white truncate w-full">{engagementRate ? `${engagementRate}%` : 'N/A'}</div>
            </div>
          </div>

          {/* Caption Area */}
          <div className="flex-none md:flex-1 md:overflow-y-auto pr-2 custom-scrollbar mb-4 md:mb-6 relative shrink-0 md:shrink">
            <div className="flex items-center justify-between mb-4 relative md:sticky md:top-0 bg-transparent md:bg-[#141414] pb-2 z-10 border-b border-white/5 md:border-b-0">
               <h4 className="text-xs font-bold uppercase tracking-widest text-slate-500">{t.caption}</h4>
               <button
                 className="inline-flex items-center gap-1.5 rounded-lg bg-white/5 border border-white/5 hover:bg-white/10 hover:border-white/20 px-3 py-1.5 text-xs font-semibold text-slate-300 transition-all disabled:opacity-50 shadow-sm cursor-pointer"
                 type="button"
                 onClick={handleCopy}
                 disabled={!reel.caption}
               >
                 {isCopied ? <CheckIcon className="h-4 w-4 text-green-400" /> : <CopyIcon className="h-4 w-4" />}
                 {isCopied ? t.copied : t.copy}
               </button>
            </div>
            
            <div className="text-[13px] leading-relaxed text-slate-300 whitespace-pre-line font-medium pb-4">
              {reel.caption ?? <span className="italic text-slate-600 font-normal">{t.captionNotAvailable}</span>}
            </div>
          </div>

          <div className="pt-4 md:pt-6 border-t border-white/10 shrink-0">
            <a
              className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-[#ff4b4b] to-[#ff6b4b] px-5 py-3.5 md:py-4 text-sm font-bold text-white transition-all duration-300 hover:shadow-[0_0_25px_rgba(255,75,75,0.4)] hover:scale-[1.01] cursor-pointer"
              href={reel.url}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLinkIcon className="h-5 w-5" />
              {t.viewOnIG}
            </a>
          </div>
        </div>
      </div>
    </div>
  )
}

// --- Icons ---
const SearchIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" strokeWidth="2.5" stroke="currentColor"><circle cx="11" cy="11" r="8"/><path strokeLinecap="round" strokeLinejoin="round" d="m21 21-4.35-4.35" /></svg>
)
const CalendarIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor"><rect width="18" height="18" x="3" y="4" rx="2" ry="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/></svg>
)
const FireIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M15.362 5.214A8.252 8.252 0 0 1 12 21 8.25 8.25 0 0 1 6.038 7.047 8.287 8.287 0 0 0 9 9.601a8.983 8.983 0 0 1 3.361-6.866 8.21 8.21 0 0 0 3 2.48Z"/><path strokeLinecap="round" strokeLinejoin="round" d="M12 18a3.75 3.75 0 0 0 .495-7.468 5.99 5.99 0 0 0-1.925 3.547 5.975 5.975 0 0 1-2.133-1.001A3.75 3.75 0 0 0 12 18Z"/></svg>
)
const EyeIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z"/><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"/></svg>
)
const ErrorIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>
)
const PlayIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="currentColor" viewBox="0 0 24 24"><path d="M6 4l15 8-15 8z" /></svg>
)
const HeartIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z" /></svg>
)
const CopyIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" /><path strokeLinecap="round" strokeLinejoin="round" d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
)
const CheckIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
)
const CloseIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
)
const ExternalLinkIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" /></svg>
)
const SpinnerIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v2m0 12v2m8-8h-2M6 12H4m12.728-6.728l-1.414 1.414M7.636 17.636l-1.414 1.414M17.636 17.636l-1.414-1.414M7.636 6.364l-1.414-1.414" /></svg>
)
const DownloadIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>
)
const VideoIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="m15.75 10.5 4.72-4.72a.75.75 0 0 1 1.28.53v11.38a.75.75 0 0 1-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25h-9A2.25 2.25 0 0 0 2.25 7.5v9a2.25 2.25 0 0 0 2.25 2.25Z" /></svg>
)
const VerifiedBadgeIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l2.15 1.33 2.5-.12 1.33 2.15 2.14 1.3-.12 2.52 1.33 2.14-1.33 2.15.12 2.5-2.14 1.33-1.33 2.15-2.5-.14L12 21.5l-2.15-1.33-2.5.14-1.33-2.15-2.14-1.33.12-2.5L2.5 12l1.33-2.14-.12-2.52 2.14-1.3 1.33-2.15 2.5.12L12 2.5zm-1.03 12.82l5.02-5.02-1.06-1.06-3.96 3.96-1.92-1.92-1.06 1.06 2.98 2.98z" /></svg>
)

// --- Utils ---
const buildErrorMessage = (error: ApiError, lang: Language) => {
  const t = translations[lang]
  if (error.code === 'PROFILE_NOT_FOUND') return t.errProfileNotFound
  if (error.code === 'PRIVATE_PROFILE') return t.errPrivateProfile
  if (error.code === 'RATE_LIMITED') return t.errRateLimited
  return `${error.code}: ${error.message}`
}

const calculateAnalytics = (reels: ReelItem[]) => {
  if (reels.length === 0) return null

  const averageViews = averageOf(reels.map(r => r.views))
  const postingFrequencyPerWeek = calculatePostingFrequencyPerWeek(reels)
  
  let averageEngagementRate: number | null = null
  const validReelsForEng = reels.filter(r => r.views && r.views > 0)
  if (validReelsForEng.length > 0) {
    const rates = validReelsForEng.map(r => ((r.likes ?? 0) + (r.comments ?? 0)) / r.views!)
    averageEngagementRate = rates.reduce((a, b) => a + b, 0) / validReelsForEng.length
  }

  return { 
    reelsReturned: reels.length, 
    averageViews, 
    averageLikes: averageOf(reels.map(r => r.likes)), 
    averageComments: averageOf(reels.map(r => r.comments)), 
    averageEngagementRate, 
    postingFrequencyPerWeek 
  }
}

const averageOf = (values: Array<number | null>) => {
  const defined = values.filter((v): v is number => v !== null)
  return defined.length === 0 ? null : Math.round(defined.reduce((a, b) => a + b, 0) / defined.length)
}

const calculatePostingFrequencyPerWeek = (reels: ReelItem[]) => {
  const times = reels.map(r => r.publishedAt ? new Date(r.publishedAt).getTime() : null).filter((v): v is number => v !== null).sort((a, b) => b - a)
  if (times.length < 2) return null
  const days = Math.max((times[0] - times[times.length - 1]) / 86400000, 1)
  return Number((times.length / (days / 7)).toFixed(1))
}

const formatMetric = (value: number | null | undefined, lang: Language = 'pt') => {
  if (value == null) return 'N/A'
  const locale = lang === 'pt' ? 'pt-BR' : 'en-US'
  return new Intl.NumberFormat(locale, { notation: value >= 100000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value)
}

const formatRate = (value: number | null | undefined) => value == null ? 'N/A' : `${(value * 100).toFixed(1)}%`
const formatFrequency = (value: number | null | undefined) => value == null ? '-' : value.toFixed(1)
const formatDate = (value: string, lang: Language) => new Intl.DateTimeFormat(lang === 'pt' ? 'pt-BR' : 'en-US', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(value))

const buildCaptionPreview = (caption: string | null, lang: Language) => {
  if (!caption) return translations[lang].clickToRead
  return caption.replace(/\n{2,}/g, ' ').trim()
}

const mergeReelData = (overview: ReelItem, detail: ReelItem): ReelItem => ({
  ...overview, ...detail,
  coverUrl: detail.coverUrl ?? overview.coverUrl,
  caption: detail.caption ?? overview.caption,
  views: detail.views ?? overview.views,
  likes: detail.likes ?? overview.likes,
  comments: detail.comments ?? overview.comments,
  publishedAt: detail.publishedAt ?? overview.publishedAt,
  isCrossPostedToFacebook: detail.isCrossPostedToFacebook ?? overview.isCrossPostedToFacebook,
  hasFullDetails: detail.hasFullDetails || overview.hasFullDetails,
})
