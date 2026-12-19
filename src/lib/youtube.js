import { signal } from '@preact/signals'
import { YT_KEY } from '../config.js'
import { settings, patchTrack, tracks } from './store.js'
import { norm } from './util.js'

// Lecture intégrale via le lecteur YouTube officiel, intégré dans l'app (la vidéo reste visible).
export const ytVisible = signal(false) // un titre YouTube est chargé
export const ytNeedsTap = signal(false) // iPhone : le premier lancement demande un toucher sur la vidéo
export const ytSlot = signal(null) // élément où afficher la vidéo (null = mini-fenêtre flottante)

let apiP = null
let player = null
let readyP = null
let host = null
let handlers = {}

export const ytKey = () => (settings.value.ytKey || YT_KEY || '').trim()
export const ytEnabled = () => !!ytKey() && settings.value.fullPlayback !== false

function loadApi() {
  if (apiP) return apiP
  apiP = new Promise((resolve) => {
    if (window.YT?.Player) return resolve(window.YT)
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT) }
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    document.head.appendChild(s)
  })
  return apiP
}

function ensureHost() {
  if (host) return host
  host = document.createElement('div')
  host.id = 'yt-host'
  host.className = 'yt-host'
  const inner = document.createElement('div')
  inner.id = 'yt-player'
  host.appendChild(inner)
  document.body.appendChild(host)
  return host
}

export function ensurePlayer() {
  if (readyP) return readyP
  ensureHost()
  readyP = loadApi().then((YT) => new Promise((resolve) => {
    player = new YT.Player('yt-player', {
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, controls: 1, iv_load_policy: 3, fs: 0, origin: location.origin },
      events: {
        onReady: () => resolve(player),
        onStateChange: (e) => {
          if (e.data === 1) ytNeedsTap.value = false
          handlers.state?.(e.data)
        },
        onError: (e) => handlers.error?.(e.data)
      }
    })
  }))
  return readyP
}

export function on(h) { handlers = h }

export async function ytLoad(videoId, start = 0) {
  const p = await ensurePlayer()
  ytVisible.value = true
  p.loadVideoById({ videoId, startSeconds: start })
  // Sur iPhone, si rien ne démarre, on invite à toucher la vidéo une fois.
  setTimeout(() => {
    try { if (p.getPlayerState() !== 1 && p.getPlayerState() !== 3) ytNeedsTap.value = true } catch {}
  }, 2200)
}

export const ytPlay = () => player?.playVideo?.()
export const ytPause = () => player?.pauseVideo?.()
export const ytSeek = (s) => player?.seekTo?.(s, true)
export const ytTime = () => player?.getCurrentTime?.() || 0
export const ytDuration = () => player?.getDuration?.() || 0
export const ytVolume = (v) => player?.setVolume?.(Math.round(v * 100))
export function ytStop() {
  try { player?.stopVideo?.() } catch {}
  ytVisible.value = false
  ytNeedsTap.value = false
}

// Positionne la vidéo au-dessus de l'emplacement prévu (pochette du lecteur), sinon mini-fenêtre.
let raf = 0
function follow() {
  cancelAnimationFrame(raf)
  const tick = () => {
    if (host) {
      const el = ytSlot.value
      host.classList.toggle('on', ytVisible.value)
      if (el && el.isConnected) {
        const r = el.getBoundingClientRect()
        host.classList.add('docked')
        Object.assign(host.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
      } else {
        host.classList.remove('docked')
        host.style.left = host.style.top = host.style.width = host.style.height = ''
      }
    }
    raf = requestAnimationFrame(tick)
  }
  tick()
}
ytSlot.subscribe(() => { if (host) follow() })
ytVisible.subscribe((v) => { if (v) { ensureHost(); follow() } else if (host) host.classList.remove('on') })

// ---- Recherche du clip correspondant à un titre ----
const BAD = /\b(live|cover|karaok|remix|sped up|slowed|nightcore|reaction|tutorial|instrumental|8d|lyrics? video|clip officiel extended|fan made)\b/i

export async function findVideo(t) {
  const cached = tracks.value[t.id]?.yt || t.yt
  if (cached) return cached
  const key = ytKey()
  if (!key) return null
  const q = `${t.artist.split(',')[0]} ${t.title}`
  const u = new URL('https://www.googleapis.com/youtube/v3/search')
  Object.entries({ part: 'snippet', type: 'video', maxResults: '8', q, key, videoEmbeddable: 'true', videoCategoryId: '10', regionCode: 'FR' })
    .forEach(([k, v]) => u.searchParams.set(k, v))
  const r = await fetch(u)
  if (!r.ok) {
    const err = await r.json().catch(() => ({}))
    throw new Error(err?.error?.errors?.[0]?.reason === 'quotaExceeded' ? 'Quota YouTube du jour atteint' : 'Recherche YouTube impossible')
  }
  const items = (await r.json()).items || []
  const title = norm(t.title), artist = norm(t.artist.split(',')[0])
  const allowBad = BAD.test(t.title + ' ' + (t.version || ''))
  let best = null, bestScore = -1e9
  items.forEach((it, i) => {
    const s = it.snippet
    const vt = norm(s.title), ch = s.channelTitle || ''
    let score = -i * 2
    if (vt.includes(title)) score += 30
    if (vt.includes(artist) || norm(ch).includes(artist)) score += 20
    if (/ - Topic$/.test(ch)) score += 25
    if (/vevo/i.test(ch)) score += 12
    if (/official (audio|music video|video)|audio officiel|clip officiel/i.test(s.title)) score += 10
    if (!allowBad && BAD.test(s.title)) score -= 40
    if (score > bestScore) { bestScore = score; best = it }
  })
  if (!best) return null
  const id = best.id.videoId
  patchTrack(t.id, { yt: id })
  t.yt = id
  return id
}
