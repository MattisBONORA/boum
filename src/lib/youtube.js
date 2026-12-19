import { signal } from '@preact/signals'
import { YT_KEY } from '../config.js'
import { settings, patchTrack, tracks } from './store.js'
import { norm, isIOS } from './util.js'

/*
  Lecture intégrale via le lecteur YouTube intégré.
  - Le lecteur est invisible : on voit la pochette, comme pour n'importe quel titre.
    (Réglages → « Afficher le clip » le montre à la place de la pochette.)
  - Pendant une pub : son coupé, vidéo cachée, et le lecteur Boum joue l'extrait du
    morceau par-dessus (voir player.js). Le morceau démarre en entier juste après.
  - iPhone : Safari exige un toucher sur la vidéo pour la toute première lecture.
    Seulement à ce moment-là, la vidéo s'affiche (sans les boutons YouTube).
*/

export const ytVisible = signal(false) // un titre YouTube est chargé
export const ytNeedsTap = signal(false) // iPhone : premier lancement à toucher
export const ytSlot = signal(null) // emplacement de la pochette dans le grand lecteur
export const ytAd = signal(false) // une pub est en cours (masquée)

let apiP = null
let player = null
let readyP = null
let host = null
let handlers = {}
let vol = 100

export const ytKey = () => (settings.value.ytKey || YT_KEY || '').trim()
export const ytEnabled = () => !!ytKey() && settings.value.fullPlayback !== false
export const ytShowVideo = () => !!settings.value.ytVideo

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
  host.innerHTML = '<div class="yt-frame"><div id="yt-player"></div></div><div class="yt-cap">Touche pour lancer la lecture intégrale</div>'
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
      playerVars: { playsinline: 1, rel: 0, controls: 0, disablekb: 1, iv_load_policy: 3, fs: 0, cc_load_policy: 0, origin: location.origin },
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

// ---------- Détection des pubs ----------
// L'API YouTube ne signale pas les pubs : on les reconnaît à trois indices.
//   1. la vidéo en cours n'est pas celle demandée ;
//   2. sa durée est celle d'une pub (moins de 75 s pour un morceau de plus de 1 min 30) ;
//   3. le lecteur dit « lecture » mais la position du morceau n'avance pas.
let expected = null
let expectedDur = 0
let lastT = 0
let stuck = 0
let moving = 0
let adSince = 0
let reloaded = false
let monitorTimer = null

function setAd(on) {
  if (ytAd.value === on) return
  ytAd.value = on
  try {
    if (on) player?.mute?.()
    else { player?.unMute?.(); player?.setVolume?.(vol) }
  } catch {}
  adSince = on ? Date.now() : 0
  handlers.ad?.(on)
}

function monitor() {
  if (!player || !ytVisible.value || !expected) return
  if (import.meta.env.DEV && window.__boumAdHold) return
  let st, t, d, vid
  try {
    st = player.getPlayerState()
    t = player.getCurrentTime() || 0
    d = player.getDuration() || 0
    vid = player.getVideoData?.()?.video_id
  } catch { return }
  const moved = t - lastT > 0.05
  lastT = t
  const wrongId = !!vid && vid !== expected
  const shortAd = d > 0 && d < 75 && (expectedDur === 0 || expectedDur > 90)
  if (!ytAd.value) {
    stuck = st === 1 && !moved ? stuck + 1 : 0
    if (st !== 2 && (wrongId || (st === 1 && shortAd) || stuck >= 4)) { ytNeedsTap.value = false; setAd(true) }
  } else {
    moving = st === 1 && moved && !wrongId && !shortAd ? moving + 1 : 0
    if (moving >= 2) { moving = 0; setAd(false) }
    // Pub très longue : on relance une fois le clip, souvent sans nouvelle pub.
    else if (!reloaded && adSince && Date.now() - adSince > 40000) {
      reloaded = true
      try { player.loadVideoById({ videoId: expected, startSeconds: 0 }) } catch {}
    }
  }
}

// En développement seulement : window.__boumAd(true/false) simule une pub pour tester le masquage.
if (import.meta.env.DEV) window.__boumAd = setAd

function startMonitor() {
  clearInterval(monitorTimer)
  stuck = moving = 0
  lastT = 0
  monitorTimer = setInterval(monitor, 400)
}

// ---------- Commandes ----------
export async function ytLoad(videoId, start = 0, trackDuration = 0) {
  const p = await ensurePlayer()
  expected = videoId
  expectedDur = trackDuration || 0
  reloaded = false
  if (ytAd.value) setAd(false)
  ytVisible.value = true
  p.loadVideoById({ videoId, startSeconds: start })
  startMonitor()
  // iPhone : si rien ne démarre (ni morceau ni pub), on montre la vidéo à toucher.
  setTimeout(() => {
    try {
      if (expected !== videoId || ytAd.value) return
      const s = p.getPlayerState()
      if (s !== 1 && s !== 3 && s !== 2 && (isIOS() || s === 5 || s === -1)) ytNeedsTap.value = true
    } catch {}
  }, 2500)
}

export const ytPlay = () => player?.playVideo?.()
export const ytPause = () => player?.pauseVideo?.()
export const ytSeek = (s) => player?.seekTo?.(s, true)
export const ytTime = () => (ytAd.value ? 0 : player?.getCurrentTime?.() || 0)
export const ytDuration = () => (ytAd.value ? 0 : player?.getDuration?.() || 0)
export function ytVolume(v) {
  vol = Math.round(v * 100)
  if (!ytAd.value) player?.setVolume?.(vol)
}
export function ytStop() {
  clearInterval(monitorTimer)
  expected = null
  try { player?.stopVideo?.() } catch {}
  if (ytAd.value) setAd(false)
  ytVisible.value = false
  ytNeedsTap.value = false
}

// ---------- Placement ----------
// Trois états : caché (par défaut), sur la pochette du grand lecteur (clip affiché
// ou premier toucher), ou carte flottante (premier toucher hors du grand lecteur).
let raf = 0
function follow() {
  cancelAnimationFrame(raf)
  const tick = () => {
    if (!host) return
    const el = ytSlot.value
    const on = ytVisible.value
    const show = on && !ytAd.value && (ytNeedsTap.value || ytShowVideo())
    const docked = show && el && el.isConnected
    host.classList.toggle('on', on)
    host.classList.toggle('docked', !!docked)
    host.classList.toggle('tap', show && !docked && ytNeedsTap.value)
    host.classList.toggle('ghost', on && !docked && !(show && ytNeedsTap.value))
    if (docked) {
      const r = el.getBoundingClientRect()
      Object.assign(host.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
    } else host.style.left = host.style.top = host.style.width = host.style.height = ''
    if (on) raf = requestAnimationFrame(tick)
  }
  tick()
}
ytSlot.subscribe(() => host && follow())
ytNeedsTap.subscribe(() => host && follow())
ytAd.subscribe(() => host && follow())
settings.subscribe(() => host && follow())
ytVisible.subscribe((v) => { if (v) ensureHost(); if (host) follow() })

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
    // Les « Artiste - Topic » sont les versions audio officielles : son studio, pas d'intro de clip.
    if (/ - Topic$/.test(ch)) score += 28
    if (/vevo/i.test(ch)) score += 10
    if (/official audio|audio officiel/i.test(s.title)) score += 14
    else if (/official (music video|video)|clip officiel/i.test(s.title)) score += 6
    if (!allowBad && BAD.test(s.title)) score -= 40
    if (score > bestScore) { bestScore = score; best = it }
  })
  if (!best) return null
  const id = best.id.videoId
  patchTrack(t.id, { yt: id })
  t.yt = id
  return id
}
