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
export const ytSkip = signal(false) // pub longue : on montre le bouton « Ignorer » de YouTube
// Extension « passe-pubs » (ordinateur) : date de la dernière fois qu'on l'a vue, '' si jamais.
export const ytExt = signal(localStorage.getItem('boum-ext') || '')
let extActive = false // vue pendant cette session : elle passe les pubs elle-même
let extLast = ''
addEventListener('message', (e) => {
  const d = e.data
  if (!d || typeof d !== 'object' || d.source !== 'boum-pubs') return
  if (!/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return
  extActive = true
  if (d.type === 'hello') {
    ytExt.value = new Date().toISOString()
    try { localStorage.setItem('boum-ext', ytExt.value) } catch {}
  } else extLast = d.type + (d.d ? ':' + d.d : '')
})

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
// L'API YouTube ne signale pas les pubs : on les reconnaît à plusieurs indices.
//   id    la vidéo en cours n'est pas celle demandée ;
//   dur   sa durée est celle d'une pub (moins de 75 s pour un morceau de plus de 1 min 30) ;
//   state l'horloge avance alors que le lecteur ne dit pas « lecture » ;
//   ref   l'horloge avance mais pas la position du morceau ;
//   gap   l'horloge et la position du morceau ne disent pas la même chose ;
//   pdur  la barre de progression de YouTube a la durée de la pub, pas celle du morceau ;
//   stuck le lecteur dit « lecture » mais rien n'avance.
// Et surtout : le son reste coupé tant qu'on n'est pas sûr que c'est le morceau qui joue.
let expected = null
let expectedDur = 0
let startAt = 0
let confirmed = false // le vrai morceau joue (son rétabli)
let prevA = null
let stuck = 0
let okTicks = 0
let adTicks = 0
let adSince = 0
let lastMove = 0
let monitorTimer = null
let userPaused = false // pause demandée par toi : on ne relance rien
let lastNudge = 0
// Pub longue (plus de 31 s) : on relance le clip pour en tirer une plus courte (3 fois au plus),
// puis on montre le bouton « Ignorer » de YouTube.
const LONG_AD = 31
const MAX_REROLLS = 3
let rerolls = 0
let rerollAt = 0
let diagExtra = () => ''
export const setDiagExtra = (fn) => { diagExtra = fn }

const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null)

function sample(player, want, wantDur, prev) {
  const st = player.getPlayerState()
  const t = player.getCurrentTime() || 0
  const d = player.getDuration() || 0
  const vid = player.getVideoData?.()?.video_id
  const pi = player.playerInfo || {}
  const raw = num(pi.currentTime)
  const ref = num(pi.progressState?.current) ?? num(pi.mediaReferenceTime)
  const pdur = num(pi.progressState?.duration)
  const idur = num(pi.duration)
  const moved = !!prev && t - prev.t > 0.05
  const rawMoved = !!prev && raw != null && prev.raw != null && raw - prev.raw > 0.05
  const refMoved = !!prev && ref != null && prev.ref != null && ref - prev.ref > 0.05
  const sig = []
  if (vid && vid !== want) sig.push('id')
  if (d > 0 && d < 75 && (wantDur === 0 || wantDur > 90)) sig.push('dur')
  if ((rawMoved || moved) && st !== 1 && st !== 2) sig.push('state')
  if (rawMoved && ref != null && prev?.ref != null && !refMoved) sig.push('ref')
  if (raw != null && ref != null && Math.abs(raw - ref) > 2) sig.push('gap')
  if (pdur > 0 && idur > 0 && Math.abs(pdur - idur) > 1.5) sig.push('pdur')
  // Durée de la pub en cours (barre de YouTube), si on la connaît.
  const adLen = sig.includes('pdur') ? pdur : 0
  return { st, t, d, vid, raw, ref, adLen, moved: moved || rawMoved, sig, opts: (pi.options || []).join(',') }
}

// Journal de diagnostic (les 2 dernières minutes environ), lisible avec boumDiag() dans la console.
const diag = []
let diagSaved = 0
function logDiag(x, who) {
  diag.push([Date.now(), who, x.st, +x.t.toFixed(1), x.raw == null ? null : +x.raw.toFixed(1), x.ref == null ? null : +x.ref.toFixed(1), +x.d.toFixed(0), x.vid === expected ? 1 : x.vid || 0, x.sig.join(','), ytAd.value ? 1 : 0, confirmed ? 1 : 0, x.opts, diagExtra(), extLast])
  extLast = ''
  if (diag.length > 400) diag.splice(0, diag.length - 400)
  // Sauvegardé seulement par l'onglet qui joue (sinon un autre onglet Boum ouvert l'écrase).
  if (expected && Date.now() - diagSaved > 5000) { diagSaved = Date.now(); try { localStorage.setItem('boum-diag', JSON.stringify(diag.slice(-300))) } catch {} }
}
// Journal de cet onglet ; à défaut, le dernier sauvegardé.
window.boumDiag = () => { if (diag.length) return diag.slice(); try { return JSON.parse(localStorage.getItem('boum-diag') || '[]') } catch { return [] } }

function setAd(on) {
  if (ytAd.value === on) return
  ytAd.value = on
  try { if (on) P()?.mute?.() } catch {}
  adSince = on ? Date.now() : 0
  if (!on) ytSkip.value = false
  handlers.ad?.(on)
}

// Le vrai morceau joue : on remet le son (en revenant au début s'il a démarré en silence).
function confirmContent(x) {
  const p = P()
  confirmed = true
  stuck = adTicks = 0
  try {
    if (x.t - startAt < 4 && x.t - startAt > 0.3) p.seekTo(startAt, true)
    p.unMute()
    p.setVolume(vol)
  } catch {}
  ytSkip.value = false
  if (ytAd.value) setAd(false)
  else handlers.ad?.(false)
}

function monitor() {
  warmTick()
  const player = P()
  if (!player || !ytVisible.value || !expected) return
  if (import.meta.env.DEV && window.__boumAdHold) return
  let x
  try { x = sample(player, expected, expectedDur, prevA) } catch { return }
  prevA = x
  if (x.moved) { lastMove = Date.now(); if (ytNeedsTap.value) ytNeedsTap.value = false }
  if (Date.now() - loadedAt < 150000 || ytAd.value) logDiag(x, 'A')
  stuck = x.st === 1 && !x.moved ? stuck + 1 : 0
  const adNow = x.sig.length > 0 || stuck >= 4
  if (adNow) {
    okTicks = 0
    adTicks++
    // Indice sûr (autre vidéo, barre de pub) : on masque tout de suite ; sinon on attend une confirmation.
    const sure = x.sig.includes('pdur') || x.sig.includes('id')
    if (!ytAd.value && x.st !== 2 && (adTicks >= 2 || sure)) { ytNeedsTap.value = false; setAd(true) }
  } else if (x.st === 1 && x.moved) {
    adTicks = 0
    okTicks++
    if (okTicks >= 2 && (!confirmed || ytAd.value)) confirmContent(x)
  }
  if (ytAd.value && adSince) {
    // Pas de rechargement pendant une pub : YouTube en remet une série à chaque fois.
    // Pub figée (ça arrive juste avant la fin) : on relance doucement la lecture.
    if (!userPaused && Date.now() - lastMove > 5000 && Date.now() - lastNudge > 5000) {
      lastNudge = Date.now()
      try { player.playVideo() } catch {}
    }
    if (!extActive && x.adLen > LONG_AD && (x.raw ?? x.t) < x.adLen - 4 && Date.now() - rerollAt > 4000) {
      if (rerolls < MAX_REROLLS) {
        rerolls++
        rerollAt = Date.now()
        try { player.mute(); player.loadVideoById({ videoId: expected, startSeconds: startAt }) } catch {}
      } else if (!ytSkip.value && (x.raw ?? x.t) > 3) ytSkip.value = true
    }
    // Garde-fou : jamais muet indéfiniment si plus rien ne ressemble à une pub.
    const strong = x.sig.some((s) => s === 'id' || s === 'dur' || s === 'pdur')
    if (!strong && Date.now() - adSince > 180000) confirmContent(x)
  }
}

// En développement seulement : window.__boumAd(true/false) simule une pub pour tester le masquage.
if (import.meta.env.DEV) window.__boumAd = setAd
if (import.meta.env.DEV) window.__boumYt = { slots, cur: () => cur }

let loadedAt = 0
function ensureMonitor() {
  if (!monitorTimer) monitorTimer = setInterval(monitor, 400)
}
function startMonitor() {
  stuck = okTicks = adTicks = 0
  prevA = null
  lastMove = 0
  loadedAt = Date.now()
  ensureMonitor()
}

// ---------- Relais : préparer le titre suivant ----------
// Le relais charge la vidéo sans le son. Dès qu'on est sûr que le vrai morceau joue
// (pub finie ou absente), on le met en pause au tout début : il attend la bascule.
function syncWarming() {
  const w = B().warm
  ytWarming.value = !!w && (w.state === 'loading' || w.state === 'ad')
}

function warmTick() {
  const sl = B()
  const w = sl.warm
  if (!w || !sl.player || w.state === 'ready' || w.state === 'failed') return
  let x
  try { x = sample(sl.player, w.id, w.dur, w.prev) } catch { return }
  w.prev = x
  logDiag(x, 'R')
  if (x.moved) w.moved = Date.now()
  if (x.sig.length) {
    w.state = 'ad'
    w.ok = 0
    if (!extActive && x.adLen > LONG_AD && (x.raw ?? x.t) > 0.5 && (w.rerolls || 0) < MAX_REROLLS && Date.now() - (w.rerollAt || 0) > 4000) {
      w.rerolls = (w.rerolls || 0) + 1
      w.rerollAt = Date.now()
      try { sl.player.mute(); sl.player.loadVideoById({ videoId: w.id, startSeconds: 0 }) } catch {}
    }
  }
  else if (x.st === 1 && x.moved) {
    w.ok = (w.ok || 0) + 1
    if (w.ok >= 3) {
      try { sl.player.pauseVideo(); sl.player.seekTo(0, true) } catch {}
      w.state = 'ready'
    }
  } else if ((x.st === -1 || x.st === 5 || x.st === 2) && !w.kicked && Date.now() - w.since > 5000) {
    // Lecture automatique pas encore partie : on la relance une fois.
    w.kicked = true
    try { sl.player.mute(); sl.player.playVideo() } catch {}
  }
  if (w.state === 'ad' && Date.now() - (w.moved || w.since) > 6000 && Date.now() - (w.nudged || 0) > 6000) {
    w.nudged = Date.now()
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
// Rien ne bouge au bout de quelques secondes (ni morceau ni pub) : sur ordinateur on relance,
// sur iPhone (ou si ça ne suffit pas) on montre la vidéo à toucher. Jamais pendant une pub.
function checkTap(p, videoId, delay = 3000, retried = false) {
  setTimeout(() => {
    try {
      if (expected !== videoId || p !== P() || confirmed || ytAd.value) return
      if (Date.now() - lastMove < 1500) return // ça avance : une pub ou le morceau, pas un blocage
      const st = p.getPlayerState()
      if (st === 3) { if (!retried) checkTap(p, videoId, 3000, true); return } // ça charge encore
      if (!isIOS() && !retried) { p.playVideo(); checkTap(p, videoId, 3000, true); return }
      ytNeedsTap.value = true
    } catch {}
  }, delay)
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
    startAt = start
    userPaused = false
    rerolls = 0
    ytSkip.value = false
    ytNeedsTap.value = false
    if (ytAd.value) { ytAd.value = false; adSince = 0 }
    ytVisible.value = true
    startMonitor()
    const p = relay.player
    if (w.state === 'ready') {
      // Morceau déjà vérifié par le relais : il démarre tout de suite, avec le son.
      confirmed = true
      try { if (start > 0.5) p.seekTo(start, true); p.unMute(); p.setVolume(vol); p.playVideo() } catch {}
    } else {
      // Pas encore vérifié (pub peut-être en cours) : muet, l'extrait couvre jusqu'à confirmation.
      confirmed = false
      setAd(true)
      try { p.playVideo() } catch {}
    }
    checkTap(p, videoId)
    return
  }
  const p = await ensurePlayer(A())
  expected = videoId
  expectedDur = trackDuration || 0
  startAt = start
  confirmed = false
  userPaused = false
  rerolls = 0
  ytSkip.value = false
  if (ytAd.value) setAd(false)
  ytVisible.value = true
  // Muet au départ : si une pub passe avant qu'on la repère, on ne l'entend pas.
  try { p.mute() } catch {}
  p.loadVideoById({ videoId, startSeconds: start })
  startMonitor()
  checkTap(p, videoId)
}

export const ytPlay = () => { userPaused = false; P()?.playVideo?.() }
export const ytPause = () => { userPaused = true; P()?.pauseVideo?.() }
export const ytSeek = (s) => P()?.seekTo?.(s, true)
// Tant que le morceau n'est pas confirmé (ou pendant une pub), la position reste au départ.
export const ytTime = () => (ytAd.value || !confirmed ? startAt : P()?.getCurrentTime?.() || 0)
// Pendant une pub, YouTube donne quand même la durée du morceau (sauf pubs courtes repérées par 'dur').
export function ytDuration() {
  const d = P()?.getDuration?.() || 0
  if (!ytAd.value && confirmed) return d
  return expectedDur || (d > 75 ? d : 0)
}
export function ytVolume(v) {
  vol = Math.round(v * 100)
  if (!ytAd.value && confirmed) P()?.setVolume?.(vol)
}
// all : arrête aussi le relais (plus rien à jouer).
export function ytStop(all = false) {
  expected = null
  confirmed = false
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
    const skip = live && ytAd.value && ytSkip.value
    const card = skip || (show && !docked && ytNeedsTap.value)
    host.classList.toggle('on', on)
    host.classList.toggle('docked', !!docked)
    host.classList.toggle('tap', !!card)
    host.classList.toggle('ghost', on && !docked && !card)
    const cap = host.querySelector('.yt-cap')
    const txt = skip ? 'Pub longue : clique sur « Ignorer »' : 'Touche pour lancer la lecture intégrale'
    if (cap && cap.textContent !== txt) cap.textContent = txt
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
ytSkip.subscribe(() => host && follow())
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
