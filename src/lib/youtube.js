import { signal } from '@preact/signals'
import { YT_KEY } from '../config.js'
import { settings, patchTrack, tracks } from './store.js'
import { norm, isIOS } from './util.js'

/*
  Lecture intégrale via le lecteur YouTube intégré.
  - Le lecteur est invisible : on voit la pochette, comme pour n'importe quel titre.
    (Réglages → « Afficher le clip » le montre à la place de la pochette.)
  - Deux lecteurs cachés travaillent en relais. Pendant qu'un titre joue, l'autre charge
    le titre suivant sans le son : sa pub éventuelle passe en coulisses, puis il attend,
    prêt, au tout début du morceau. Au changement de titre, on bascule : pas de pub.
  - S'il reste une pub (premier titre lancé) : son coupé, vidéo cachée, et le lecteur Boum
    joue l'extrait du morceau par-dessus (voir player.js).
  - iPhone : Safari peut exiger un toucher sur la vidéo pour la première lecture d'un
    lecteur. Seulement à ce moment-là, la vidéo s'affiche (sans les boutons YouTube).
*/

export const ytVisible = signal(false) // un titre YouTube est chargé
export const ytNeedsTap = signal(false) // iPhone : premier lancement à toucher
export const ytSlot = signal(null) // emplacement de la pochette dans le grand lecteur
export const ytAd = signal(false) // une pub est en cours (masquée)
export const ytWarming = signal(false) // le lecteur de relais prépare le titre suivant

let apiP = null
let host = null
let handlers = {}
let vol = 100

// Les deux lecteurs. « cur » est celui qu'on entend, l'autre est le relais.
const slots = [0, 1].map((i) => ({ i, player: null, readyP: null, warm: null, frame: null }))
let cur = 0
const A = () => slots[cur]
const B = () => slots[1 - cur]
const P = () => A().player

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
  host.innerHTML = '<div class="yt-frame"><div id="yt-player-0"></div></div><div class="yt-frame"><div id="yt-player-1"></div></div><div class="yt-cap">Touche pour lancer la lecture intégrale</div>'
  slots.forEach((sl, i) => { sl.frame = host.children[i] })
  document.body.appendChild(host)
  markFrames()
  return host
}

// Seul le lecteur actif peut apparaître ; le relais reste toujours invisible.
function markFrames() {
  slots.forEach((sl) => sl.frame?.classList.toggle('standby', sl !== A()))
}

function ensurePlayer(sl = A()) {
  if (sl.readyP) return sl.readyP
  ensureHost()
  sl.readyP = loadApi().then((YT) => new Promise((resolve) => {
    sl.player = new YT.Player('yt-player-' + sl.i, {
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0, controls: 0, disablekb: 1, iv_load_policy: 3, fs: 0, cc_load_policy: 0, origin: location.origin },
      events: {
        onReady: () => resolve(sl.player),
        onStateChange: (e) => {
          if (sl !== A()) return // le relais travaille en silence
          if (e.data === 1) ytNeedsTap.value = false
          handlers.state?.(e.data)
        },
        onError: (e) => {
          if (sl !== A()) { if (sl.warm) sl.warm.state = 'failed'; syncWarming(); return }
          handlers.error?.(e.data)
        }
      }
    })
  }))
  return sl.readyP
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

const looksLikeAd = (vid, d, want, wantDur) => (!!vid && vid !== want) || (d > 0 && d < 75 && (wantDur === 0 || wantDur > 90))

function setAd(on) {
  if (ytAd.value === on) return
  ytAd.value = on
  try {
    if (on) P()?.mute?.()
    else { P()?.unMute?.(); P()?.setVolume?.(vol) }
  } catch {}
  adSince = on ? Date.now() : 0
  handlers.ad?.(on)
}

function monitor() {
  warmTick()
  const player = P()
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
  const shortAd = looksLikeAd(null, d, expected, expectedDur)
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
if (import.meta.env.DEV) window.__boumYt = { slots, cur: () => cur }

function ensureMonitor() {
  if (!monitorTimer) monitorTimer = setInterval(monitor, 400)
}
function startMonitor() {
  stuck = moving = 0
  lastT = 0
  ensureMonitor()
}

// ---------- Relais : préparer le titre suivant ----------
// Le relais charge la vidéo sans le son. Dès que le vrai morceau démarre (pub finie ou
// absente), on le met en pause au tout début : il attend qu'on bascule dessus.
function syncWarming() {
  const w = B().warm
  ytWarming.value = !!w && (w.state === 'loading' || w.state === 'ad')
}

function warmTick() {
  const sl = B()
  const w = sl.warm
  if (!w || !sl.player || w.state === 'ready' || w.state === 'failed') return
  let st, t, d, vid
  try {
    st = sl.player.getPlayerState()
    t = sl.player.getCurrentTime() || 0
    d = sl.player.getDuration() || 0
    vid = sl.player.getVideoData?.()?.video_id
  } catch { return }
  if (looksLikeAd(vid, d, w.id, w.dur)) w.state = 'ad'
  else if (st === 1 && t > 0.25) {
    // Le morceau lui-même joue : pub passée. On le cale au début et on attend.
    try { sl.player.pauseVideo(); sl.player.seekTo(0, true) } catch {}
    w.state = 'ready'
  } else if ((st === -1 || st === 5 || st === 2) && !w.kicked && Date.now() - w.since > 5000) {
    // Lecture automatique pas encore partie : on la relance une fois.
    w.kicked = true
    try { sl.player.mute(); sl.player.playVideo() } catch {}
  }
  if (w.state !== 'ready' && Date.now() - w.since > 150000) {
    w.state = 'failed'
    try { sl.player.stopVideo() } catch {}
  }
  syncWarming()
}

export async function ytPrepare(videoId, trackDuration = 0) {
  if (!videoId) return
  const sl = B()
  if (sl.warm && sl.warm.id === videoId && sl.warm.state !== 'failed') return
  sl.warm = { id: videoId, dur: trackDuration || 0, state: 'loading', since: Date.now() }
  syncWarming()
  const p = await ensurePlayer(sl)
  if (sl !== B() || sl.warm?.id !== videoId) return
  try { p.mute(); p.loadVideoById({ videoId, startSeconds: 0 }) } catch { sl.warm.state = 'failed' }
  ensureMonitor()
  syncWarming()
}

// ---------- Commandes ----------
// pausedToo : après une bascule sur le relais, un lecteur resté en pause veut dire
// que Safari a refusé de lancer le son sans toucher.
function checkTap(p, videoId, pausedToo = false) {
  // iPhone : si rien ne démarre (ni morceau ni pub), on montre la vidéo à toucher.
  setTimeout(() => {
    try {
      if (expected !== videoId || ytAd.value || p !== P()) return
      const s = p.getPlayerState()
      if (s !== 1 && s !== 3 && (pausedToo || s !== 2) && (isIOS() || s === 5 || s === -1 || pausedToo)) ytNeedsTap.value = true
    } catch {}
  }, 2500)
}

export async function ytLoad(videoId, start = 0, trackDuration = 0) {
  const relay = B()
  const w = relay.warm
  if (w && w.id === videoId && w.state !== 'failed' && relay.player) {
    // Bascule sur le relais : sa pub est déjà passée (ou presque).
    const old = A()
    cur = relay.i
    relay.warm = null
    syncWarming()
    markFrames()
    try { old.player?.mute?.(); old.player?.stopVideo?.() } catch {}
    expected = videoId
    expectedDur = trackDuration || 0
    reloaded = false
    ytNeedsTap.value = false
    if (ytAd.value) { ytAd.value = false; adSince = 0 }
    ytVisible.value = true
    startMonitor()
    const p = relay.player
    if (w.state === 'ready') {
      try { if (start > 0.5) p.seekTo(start, true); p.unMute(); p.setVolume(vol); p.playVideo() } catch {}
    } else {
      // La pub n'est pas finie : on la laisse finir en silence, l'extrait prend le relais.
      setAd(true)
      try { p.playVideo() } catch {}
    }
    checkTap(p, videoId, w.state === 'ready')
    return
  }
  const p = await ensurePlayer(A())
  expected = videoId
  expectedDur = trackDuration || 0
  reloaded = false
  if (ytAd.value) setAd(false)
  ytVisible.value = true
  try { p.unMute(); p.setVolume(vol) } catch {}
  p.loadVideoById({ videoId, startSeconds: start })
  startMonitor()
  checkTap(p, videoId)
}

export const ytPlay = () => P()?.playVideo?.()
export const ytPause = () => P()?.pauseVideo?.()
export const ytSeek = (s) => P()?.seekTo?.(s, true)
export const ytTime = () => (ytAd.value ? 0 : P()?.getCurrentTime?.() || 0)
export const ytDuration = () => (ytAd.value ? 0 : P()?.getDuration?.() || 0)
export function ytVolume(v) {
  vol = Math.round(v * 100)
  if (!ytAd.value) P()?.setVolume?.(vol)
}
// all : arrête aussi le relais (plus rien à jouer).
export function ytStop(all = false) {
  expected = null
  try { P()?.stopVideo?.() } catch {}
  if (all) {
    const r = B()
    r.warm = null
    try { r.player?.stopVideo?.() } catch {}
    syncWarming()
  }
  if (ytAd.value) setAd(false)
  ytVisible.value = false
  ytNeedsTap.value = false
  if (!ytWarming.value && !B().warm) { clearInterval(monitorTimer); monitorTimer = null }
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
    const live = ytVisible.value
    const on = live || ytWarming.value
    const show = live && !ytAd.value && (ytNeedsTap.value || ytShowVideo())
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
ytWarming.subscribe((v) => { if (v) ensureHost(); if (host) follow() })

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
