import { signal } from '@preact/signals'
import { YT_KEY } from '../config.js'
import { settings, setSetting, upsertTrack, tracks } from './store.js'
import { norm, isIOS, isHandheld } from './util.js'
import { family, familyKey, sharedVideo, shareVideo, famVideos } from './sync.js'

/*
  Lecture intégrale via le lecteur YouTube intégré.
  - Le lecteur est invisible : on voit la pochette, comme pour n'importe quel titre.
    (Réglages → « Afficher le clip » le montre à la place de la pochette.)
  - Plusieurs lecteurs cachés travaillent en relais (jusqu’à 9 sur ordinateur, 6 sur mobile) : un pour
    le titre qu'on entend, les autres chargent à l'avance les titres suivants sans le son. Leur
    pub éventuelle passe en coulisses, puis ils attendent, prêts, au début du morceau. Au
    changement de titre, on bascule sur le bon lecteur : pas de pub.
  - S'il reste une pub (premier titre lancé) : son coupé, vidéo cachée, et le lecteur Boum
    joue l'extrait du morceau par-dessus (voir player.js).
  - iPhone : Safari peut exiger un toucher sur la vidéo pour la première lecture d'un
    lecteur. Seulement à ce moment-là, la vidéo s'affiche (sans les boutons YouTube).
*/

export const ytVisible = signal(false) // un titre YouTube est chargé
export const ytNeedsTap = signal(false) // iPhone : premier lancement à toucher
export const ytSlot = signal(null) // emplacement de la pochette dans le grand lecteur
export const ytAd = signal(false) // une pub est en cours (masquée)
export const ytWarming = signal(false) // un lecteur de relais prépare un titre (pub en cours ou chargement)
export const ytSkip = signal(false) // pub longue : on montre le bouton « Ignorer » de YouTube
// Détection de la session en cours, jamais déduite d'une visite précédente.
export const ytExtVer = signal('')
export const ytReady = signal({})
export const lastPrepMs = signal(null)
export const lastAdMs = signal(null)
let extLast = ''
let mediaTrack = null

function sendSession(sl) {
  if (!sl.extOrigin || !mobile) return
  const active = sl === A() && !!expected
  sl.frame.querySelector('iframe')?.contentWindow?.postMessage({
    source: 'boum', type: 'session', active, clip: active && ytShowVideo(),
    unlock: active && confirmed && !ytAd.value && ytNeedsTap.value,
    title: active ? mediaTrack?.title : '', artist: active ? mediaTrack?.artist : ''
  }, sl.extOrigin)
}

addEventListener('message', (e) => {
  const d = e.data
  if (!d || typeof d !== 'object' || d.source !== 'boum-pubs') return
  if (!/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return
  const sl = slots.find((s) => e.source && s.frame?.querySelector('iframe')?.contentWindow === e.source)
  if (!sl) return
  if (d.type === 'hello') {
    sl.extOrigin = e.origin
    ytExtVer.value = String(d.ver || '1.0')
    sendSession(sl)
    return
  }
  if (sl.extOrigin !== e.origin) return
  if (d.type === 'start') sl.extAd = true
  if (d.type === 'end') { sl.extAd = false; sl.extEndAt = Date.now() }
  if (sl !== A() || !expected) return
  if (d.type === 'end' && Number.isFinite(d.ms)) lastAdMs.value = d.ms
  if (d.type === 'sound-on' && confirmed && !ytAd.value && !userPaused && ytNeedsTap.value) enableSound()
  if (d.type === 'media') handlers.media?.(d.action, d.time)
  else if (d.type === 'pip-error') handlers.pipError?.()
  else if (!['diag', 'ev', 'cfg'].includes(d.type)) {
    extLast = d.type + (d.d ? ':' + d.d : '')
    if (d.type === 'start' && !userPaused) setAd(true)
  }
})

let apiP = null
let host = null
let handlers = {}
let vol = 100

// Les lecteurs. « cur » est celui qu'on entend, les autres sont des relais.
// Cinq relais au maximum sur téléphone, indépendamment de l'orientation.
const mobile = isHandheld()
export const NEXT_N = 5
export const PREV_N = mobile ? 0 : 2
export const SLOTS = mobile ? 1 + NEXT_N : 9
// Titres d'avant gardés prêts pour « Précédent » (réglé par le nombre de titres préparés).
export const prep = { back: PREV_N }
const slots = Array.from({ length: SLOTS }, (_, i) => ({ i, player: null, readyP: null, warm: null, frame: null, busyUntil: 0 }))
let cur = 0
const A = () => slots[cur]
const relays = () => slots.filter((s) => s !== A())
const P = () => A().player

// Ta propre clé si tu en as mis une (tes 100 recherches à toi), sinon celle de la famille.
export const ytKey = () => (settings.value.ytKey || familyKey() || YT_KEY || '').trim()
export const ytEnabled = () => !!ytKey() && settings.value.fullPlayback !== false
// Une clé sert à chercher, jamais à lire une vidéo déjà trouvée.
export const fullPlayback = () => settings.value.fullPlayback !== false
export const ytShowVideo = () => !!settings.value.ytVideo

function loadApi() {
  if (apiP) return apiP
  apiP = new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT)
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT) }
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    s.onerror = () => { apiP = null; s.remove(); reject(new Error('YouTube indisponible')) }
    document.head.appendChild(s)
  })
  return apiP
}

function ensureHost() {
  if (host) return host
  host = document.createElement('div')
  host.id = 'yt-host'
  host.className = 'yt-host'
  host.innerHTML = slots.map((s) => `<div class="yt-frame"><div id="yt-player-${s.i}"></div></div>`).join('') + '<div class="yt-cap">Touche pour lancer la lecture intégrale</div>'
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
  // Un iframe qui ne répond pas ne doit pas immobiliser la file et l'extrait.
  let timeout
  const loaded = loadApi().then((YT) => new Promise((resolve, reject) => {
    if (sl.readyP !== request) return reject(new Error('Lecture remplacée'))
    sl.player = new YT.Player('yt-player-' + sl.i, {
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0, controls: mobile ? 1 : 0, disablekb: 1, iv_load_policy: 3, fs: 0, cc_load_policy: 0, origin: location.origin },
      events: {
        onReady: () => resolve(sl.player),
        onAutoplayBlocked: () => {
          if (sl === A() && expected && !userPaused && !ytAd.value) ytNeedsTap.value = true
        },
        onStateChange: (e) => {
          if (sl !== A()) {
            // Le premier relevé dès PLAYING évite d'attendre un cycle de
            // 400 ms par paire de titres, sans augmenter la fréquence de suivi.
            const w = sl.warm
            if (e.data === 1 && w?.started && !w.prev) {
              warmOne(sl)
              if (mobile && !w.hadAd) {
                for (const delay of [160, 330]) setTimeout(() => {
                  if (sl === A() || sl.warm !== w || w.state !== 'loading' || document.hidden) return
                  warmOne(sl)
                  syncWarming()
                }, delay)
              }
            }
            return
          }
          if (e.data === 1 && expected) {
            ensureMonitor()
            if (confirmed && !ytAd.value) checkSound()
            else if (!prevA && !ytAd.value) sampleStartup(sl, loadId)
          }
          handlers.state?.(e.data)
        },
        onError: (e) => {
          if (sl !== A()) { if (sl.warm) sl.warm.state = 'failed'; syncWarming(); return }
          handlers.error?.(e.data)
        }
      }
    })
  }))
  const request = Promise.race([loaded, new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error('YouTube ne répond pas')), 12000)
  })]).catch((e) => {
    sl.player?.destroy?.()
    sl.readyP = sl.player = sl.extOrigin = null
    sl.extAd = false
    sl.frame.innerHTML = `<div id="yt-player-${sl.i}"></div>`
    throw e
  }).finally(() => clearTimeout(timeout))
  sl.readyP = request
  return request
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
  if (mobile && !import.meta.env.DEV) return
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
  if (on) ytNeedsTap.value = false
  ytAd.value = on
  try { if (on) P()?.mute?.() } catch {}
  adSince = on ? Date.now() : 0
  if (!on) ytSkip.value = false
  handlers.ad?.(on)
}

// Une vidéo qui avance peut rester muette sur mobile. Garder l'extrait
// jusqu'à ce que le lecteur confirme le son, ou proposer un geste explicite.
let soundTimer
function checkSound() {
  const request = loadId
  const p = P()
  clearTimeout(soundTimer)
  function check() {
    if (request !== loadId || !expected || p !== P() || userPaused || !confirmed || ytAd.value) return
    const blocked = vol > 0 && (p.isMuted?.() || p.getVolume?.() === 0)
    const playing = p.getPlayerState?.() === 1
    ytNeedsTap.value = !!blocked || !playing
    if (!ytNeedsTap.value) {
      handlers.started?.(expected)
      handlers.ad?.(false)
    }
  }
  // Les commandes de l'API traversent une iframe, leur effet est asynchrone.
  if (p?.isMuted || p?.getVolume) soundTimer = setTimeout(check, 160)
  else check()
}

export function enableSound() {
  if (!expected || ytAd.value) return
  const p = P()
  userPaused = false
  try {
    if (confirmed) { p.setVolume(vol); p.unMute() }
    p.playVideo()
    ensureMonitor()
    if (confirmed) checkSound()
  } catch { ytNeedsTap.value = true }
}

function confirmContent(x) {
  const p = P()
  confirmed = true
  stuck = adTicks = 0
  try {
    if (x.t - startAt < 4 && x.t - startAt > 0.3) p.seekTo(startAt, true)
    p.setVolume(vol)
    p.unMute()
  } catch {}
  ytSkip.value = false
  // Fin de la pub, mais le relais audio attend le résultat de checkSound.
  ytAd.value = false
  adSince = 0
  checkSound()
  releaseHeld()
}

// Deux mesures rapprochées au démarrage seulement. Garder le moniteur
// habituel pour les pubs, les attentes et les vidéos déjà en lecture.
function sampleStartup(sl, request) {
  const read = () => {
    if (request !== loadId || sl !== A() || !expected || confirmed || userPaused ||
        ytAd.value || sl.extAd || (import.meta.env.DEV && window.__boumAdHold)) return
    try {
      const x = sample(sl.player, expected, expectedDur, prevA)
      if (x.st !== 1 || x.vid !== expected || !x.d || x.sig.length) return
      prevA = x
      if (x.moved && ++okTicks >= 2) confirmContent(x)
    } catch {}
  }
  queueMicrotask(read)
  setTimeout(read, 140)
  setTimeout(read, 285)
}

function monitor() {
  if (ytWarming.value) warmTick()
  const paused = confirmed && !ytAd.value && P()?.getPlayerState?.() === 2
  if (!ytWarming.value && (!expected || userPaused || paused)) {
    clearInterval(monitorTimer)
    monitorTimer = null
    return
  }
  handlers.tick?.()
  const player = P()
  if (!player || !ytVisible.value || !expected || userPaused) return
  if (import.meta.env.DEV && window.__boumAdHold) return
  let x
  try { x = sample(player, expected, expectedDur, prevA) } catch { return }
  prevA = x
  if (x.moved) {
    lastMove = Date.now()
    if (confirmed && !ytAd.value && !A().extAd && vol > 0) {
      const silent = player.isMuted?.() === true || player.getVolume?.() === 0
      if (silent !== ytNeedsTap.value) checkSound()
    }
  }
  if (Date.now() - loadedAt < 150000 || ytAd.value) logDiag(x, 'A')
  stuck = x.st === 1 && !x.moved ? stuck + 1 : 0
  const adNow = A().extAd || x.sig.length > 0 || stuck >= 4
  if (adNow) {
    okTicks = 0
    adTicks++
    // Indice sûr (autre vidéo, barre de pub) : on masque tout de suite ; sinon on attend une confirmation.
    const sure = x.sig.includes('pdur') || x.sig.includes('id')
    if (!ytAd.value && x.st !== 2 && (adTicks >= 2 || sure)) { ytNeedsTap.value = false; setAd(true) }
  } else if (x.st === 1 && x.moved) {
    adTicks = 0
    okTicks++
    const adEnded = mobile && ytAd.value && A().extEndAt >= adSince
    if ((okTicks >= 2 || adEnded) && (!confirmed || ytAd.value)) confirmContent(x)
  }
  if (ytAd.value && adSince) {
    // Pas de rechargement pendant une pub : YouTube en remet une série à chaque fois.
    // Pub figée (ça arrive juste avant la fin) : on relance doucement la lecture. Mais pas juste
    // après une pub passée par l'extension : YouTube retient alors le morceau environ la durée de
    // la pub (mesuré le 19/12/2026 : ~10 s de lecteur vide après une pub de 13 s), et relancer
    // à ce moment-là peut déclencher une nouvelle série de pubs.
    const wait = Date.now() - (A().extEndAt || 0) < 20000 ? 16000 : 5000
    if (!userPaused && Date.now() - lastMove > wait && Date.now() - lastNudge > wait) {
      lastNudge = Date.now()
      try { player.playVideo() } catch {}
    }
    // Sur mobile, recharger une pub relance souvent le décompte. Laisser
    // le bouton natif accessible si le script est absent ou n'avance plus.
    if (mobile && !A().extOrigin && Date.now() - adSince > 5000) ytSkip.value = true
    if (!mobile && !A().extOrigin && x.adLen > LONG_AD && (x.raw ?? x.t) < x.adLen - 4 && Date.now() - rerollAt > 4000) {
      if (rerolls < MAX_REROLLS) {
        rerolls++
        rerollAt = Date.now()
        try { player.mute(); player.loadVideoById({ videoId: expected, startSeconds: startAt }) } catch {}
      } else if (!ytSkip.value && (x.raw ?? x.t) > 3) ytSkip.value = true
    }
    // Garde-fou : jamais muet indéfiniment si plus rien ne ressemble à une pub.
    const strong = x.sig.some((s) => s === 'id' || s === 'dur' || s === 'pdur')
    if (!A().extAd && !strong && Date.now() - adSince > 180000) confirmContent(x)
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
  lastMove = loadedAt = Date.now()
  ensureMonitor()
}

// ---------- Relais : préparer les titres suivants ----------
// Chaque relais charge sa vidéo sans le son. Dès qu'on est sûr que le vrai morceau joue
// (pub finie ou absente), on le met en pause au début du morceau : il attend la bascule.
function syncWarming() {
  const m = {}
  let warming = false
  for (const s of relays()) {
    if (!s.warm) continue
    m[s.warm.id] = s.warm.state
    if (s.warm.state === 'loading' || s.warm.state === 'ad') warming = true
  }
  ytWarming.value = warming
  const prev = ytReady.value
  const ks = Object.keys(m)
  // Une place de chargement vient de se libérer : avancer dans la file.
  if (ks.some((id) => m[id] !== prev[id] && ['ready', 'failed'].includes(m[id]))) {
    queueMicrotask(() => ytWant(lastWant))
  }
  if (ks.length !== Object.keys(prev).length || ks.some((k) => prev[k] !== m[k])) ytReady.value = m
}

function warmTick() {
  for (const sl of relays()) warmOne(sl)
  syncWarming()
}

function warmOne(sl) {
  const w = sl.warm
  if (!w || !w.started || !sl.player || w.state === 'ready' || w.state === 'failed') return
  let x
  try { x = sample(sl.player, w.id, w.dur, w.prev) } catch { return }
  w.prev = x
  logDiag(x, 'R' + sl.i)
  if (x.moved) w.moved = Date.now()
  if (sl.extAd || x.sig.length) {
    w.state = 'ad'
    w.hadAd = true
    w.ok = 0
    // Pub de plus d'une minute : là, on l'avance quand même.
    if (watchAds() && !w.forced && x.adLen > 60) { w.forced = true; extCfg(sl, { jump: true, far: 20 }) }
    if (!mobile && !sl.extOrigin && x.adLen > LONG_AD && (x.raw ?? x.t) > 0.5 && (w.rerolls || 0) < MAX_REROLLS && Date.now() - (w.rerollAt || 0) > 4000) {
      w.rerolls = (w.rerolls || 0) + 1
      w.rerollAt = Date.now()
      try { sl.player.mute(); sl.player.loadVideoById({ videoId: w.id, startSeconds: 0 }) } catch {}
    }
  }
  else if (x.st === 1 && x.moved) {
    w.ok = (w.ok || 0) + 1
    if (w.ok >= 2) { // morceau confirmé (2 relevés de suite) : prêt
      try { sl.player.pauseVideo(); sl.player.seekTo(w.start || 0, true) } catch {}
      w.state = 'ready'
      lastPrepMs.value = Date.now() - w.since
      noteAd(!!w.hadAd)
      releaseHeld()
      extCfg(sl, { jump: true, far: 20 }) // s'il devient le titre en cours, ses pubs seront passées
    }
  } else if ((x.st === -1 || x.st === 5 || x.st === 2) && !w.kicked && !w.hadAd && Date.now() - w.since > 5000) {
    // Lecture automatique pas encore partie (et pas de pub en vue) : on la relance une fois.
    w.kicked = true
    try { sl.player.mute(); sl.player.playVideo() } catch {}
  }
  // Après une pub, YouTube peut retenir le morceau une dizaine de secondes : on patiente plus
  // longtemps avant de relancer (relancer trop tôt peut redonner une série de pubs).
  const nudgeAfter = sl.extOrigin ? 16000 : 6000
  if (w.state === 'ad' && Date.now() - (w.moved || w.since) > nudgeAfter && Date.now() - (w.nudged || 0) > nudgeAfter) {
    w.nudged = Date.now()
    try { sl.player.mute(); sl.player.playVideo() } catch {}
  }
  if (w.state !== 'ready' && Date.now() - w.since > 150000) {
    w.state = 'failed'
    try { sl.player.stopVideo() } catch {}
  }
}

// ---------- Pubs regardées en entier en coulisses ----------
// Idée testée à ta demande : une pub regardée jusqu'au bout rendrait les suivantes plus rares.
// Personne n'attend un titre préparé en coulisses : on laisse donc sa pub jouer en entier (sans
// le son) au lieu de la faire avancer par l'extension. Seules les pubs très longues (plus d'une
// minute) sont encore avancées. Le titre qu'on attend, lui, voit toujours sa pub passée tout de suite.
// Essai abandonné à ta demande : toutes les pubs sont passées tout de suite, même en coulisses.
const watchAds = () => false
function extCfg(sl, cfg) {
  try { sl.player?.getIframe?.()?.contentWindow?.postMessage({ source: 'boum', type: 'cfg', cfg }, '*') } catch {}
}

// Statistiques : sur les derniers titres préparés, combien ont eu une pub (Réglages).
export const adStats = signal(readAdStats())
function readAdStats() { try { return JSON.parse(localStorage.getItem('boum-adstats') || '[]') } catch { return [] } }
function noteAd(had) {
  const list = [...readAdStats(), { t: Date.now(), a: had ? 1 : 0, w: watchAds() ? 1 : 0 }].slice(-60)
  try { localStorage.setItem('boum-adstats', JSON.stringify(list)) } catch {}
  adStats.value = list
}

async function warmSlot(sl, x) {
  sl.warm = { id: x.id, dur: x.dur || 0, start: x.start || 0, state: 'loading', since: Date.now() }
  syncWarming()
  const warm = sl.warm
  let p
  try { p = await ensurePlayer(sl) } catch {
    if (sl.warm === warm) { warm.state = 'failed'; syncWarming() }
    return
  }
  if (sl === A() || sl.warm !== warm) return
  warm.started = true
  // Titre urgent (le suivant, celui qu'on reprend ou qu'on attend) : pub passée tout de suite.
  extCfg(sl, watchAds() && !x.fast ? { jump: false, far: 0 } : { jump: true, far: 20 })
  try { p.mute(); p.loadVideoById({ videoId: x.id, startSeconds: x.start || 0 }) } catch { sl.warm.state = 'failed' }
  ensureMonitor()
  syncWarming()
}

// Les titres à avoir prêts, du plus urgent au moins urgent : [{ id, dur, start }].
// Ceux déjà préparés (ou en cours) restent, les autres relais sont libérés puis réutilisés.
// Le titre que tu lances passe avant tout : tant qu'il charge ou que sa pub passe, aucune
// autre préparation ne démarre (elles se partageraient le réseau et le processeur avec lui).
// Celles déjà en cours continuent ; les autres partent dès que ton titre joue.
let lastWant = []
let held = false
let heldSince = 0
function releaseHeld() {
  if (!held) return
  held = false
  queueMicrotask(() => ytWant(lastWant))
}
// En pause ou en arrière-plan, les relais déjà prêts restent en pause.
// Aucun nouveau chargement, même si une recherche vient juste de se terminer.
export function suspendPrep() {
  ytWant(lastWant.filter((x) => ytReady.value[x.id] === 'ready'))
}
export function ytWant(list) {
  if (mobile && document.hidden) list = list.filter((x) => ytReady.value[x.id] === 'ready')
  lastWant = list
  const want = []
  for (const x of list) if (x?.id && !want.some((y) => y.id === x.id)) want.push(x)
  want.splice(SLOTS - 1)
  const ids = new Set(want.map((x) => x.id))
  const now = Date.now()
  const free = []
  for (const s of relays()) {
    if (s.busyUntil > now) continue // il finit un fondu : on y touchera après
    if (s.warm && ids.has(s.warm.id)) continue
    if (s.warm) { s.warm = null; try { s.player?.mute?.(); s.player?.stopVideo?.() } catch {} }
    free.push(s)
  }
  const nowItem = want.find((x) => x.now)
  const nowReady = nowItem && relays().some((s) => s.warm?.id === nowItem.id && s.warm.state === 'ready')
  held = want.length > 0 && ((expected && (!confirmed || ytAd.value)) || (nowItem && !nowReady))
  if (!held) heldSince = 0
  else if (!heldSince) { heldSince = now; setTimeout(releaseHeld, 25500) }
  else if (now - heldSince > 25000) held = false // garde-fou : on n'attend jamais plus de 25 s
  // Les lecteurs prêts restent en pause. Seuls deux relais chargent en
  // parallèle, même si les cinq titres suivants sont connus dès le départ.
  let capacity = 2 - relays().filter((s) => ['loading', 'ad'].includes(s.warm?.state)).length
  for (const x of want) {
    if (relays().some((s) => s.warm?.id === x.id)) continue
    if (capacity <= 0 || (held && !x.now)) continue
    const s = free.shift()
    if (!s) break
    capacity--
    warmSlot(s, x)
  }
  syncWarming()
}

// ---------- Commandes ----------
// Rien ne bouge au bout de quelques secondes (ni morceau ni pub) : sur ordinateur on relance,
// sur iPhone (ou si ça ne suffit pas) on montre la vidéo à toucher. Jamais pendant une pub.
function checkTap(p, videoId, delay = 3000, retried = false) {
  setTimeout(() => {
    try {
      if (expected !== videoId || p !== P() || userPaused || confirmed || ytAd.value) return
      if (Date.now() - lastMove < 1500) return // ça avance : une pub ou le morceau, pas un blocage
      const st = p.getPlayerState()
      if (st === 3) { if (!retried) checkTap(p, videoId, 3000, true); return } // ça charge encore
      if (!isIOS() && !retried) { p.playVideo(); checkTap(p, videoId, 3000, true); return }
      ytNeedsTap.value = true
    } catch {}
  }, delay)
}

// Fondu enchaîné : le titre qu'on quitte baisse pendant que le nouveau monte.
let fadeTm = null
function crossfade(oldP, newP, ms = 1000) {
  clearInterval(fadeTm)
  const steps = 10
  const from = ducked ? Math.round(vol * DUCK) : vol
  let i = 0
  try { newP.setVolume(0); newP.unMute(); newP.playVideo() } catch {}
  fadeTm = setInterval(() => {
    i++
    const k = i / steps
    try { oldP?.setVolume(Math.round(from * (1 - k))) } catch {}
    try { newP.setVolume(Math.round(vol * k)) } catch {}
    if (i >= steps) {
      clearInterval(fadeTm)
      fadeTm = null
      // Il reste prêt (pub déjà passée) pour « Précédent » : en pause, au début, sans le son.
      try { oldP?.mute(); oldP?.pauseVideo(); oldP?.seekTo(0, true); oldP?.setVolume(vol) } catch {}
    }
  }, ms / steps)
}

// Pendant qu'on attend que le titre demandé soit prêt, celui en cours continue, moins fort.
const DUCK = 0.4
let ducked = false
export function ytDuck(on) {
  if (ducked === on) return
  ducked = on
  if (!ytAd.value && confirmed) try { P()?.setVolume?.(on ? Math.round(vol * DUCK) : vol) } catch {}
}

let loadId = 0
export async function ytLoad(videoId, start = 0, trackDuration = 0, opts = {}) {
  const request = ++loadId
  lastWant = lastWant.filter((x) => x.id !== videoId)
  mediaTrack = opts.track
  const candidate = relays().find((s) => s.warm?.id === videoId && s.warm.state !== 'failed')
  if (candidate && !candidate.warm.started) {
    // Réutiliser l'iframe en cours de création, sans appeler playVideo avant onReady.
    try { await ensurePlayer(candidate) } catch {}
    if (request !== loadId) return
  }
  const relay = candidate?.warm?.id === videoId && candidate.warm.started && candidate.warm.state !== 'failed' ? candidate : null
  const w = relay?.warm
  if (w) {
    // Bascule sur le relais : sa pub est déjà passée (ou presque).
    const old = A()
    const fade = !mobile && !fadeTm && opts.fade && w.state === 'ready' && confirmed && !ytAd.value && old.player
    // Le titre qu'on quitte jouait déjà (pub passée) : on le garde prêt pour « Précédent ».
    const keepOld = prep.back > 0 && confirmed && !ytAd.value && expected && old.player
      ? { id: expected, dur: expectedDur, start: 0, state: 'ready', started: true, since: Date.now() } : null
    cur = relay.i
    relay.warm = null
    syncWarming()
    markFrames()
    if (fade) {
      old.busyUntil = Date.now() + 1300
      crossfade(old.player, relay.player)
    } else if (keepOld) try { old.player.mute(); old.player.pauseVideo(); old.player.seekTo(0, true) } catch {}
    else try { old.player?.mute?.(); old.player?.stopVideo?.() } catch {}
    old.warm = keepOld
    ducked = false
    extCfg(relay, { jump: true, far: 20 }) // le titre qu'on attend : pubs passées tout de suite
    expected = videoId
    sendSession(old)
    sendSession(relay)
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
      try { if (Math.abs(start - (w.start || 0)) > 0.5) p.seekTo(start, true) } catch {}
      if (!fade) {
        try { p.setVolume(vol); p.unMute(); p.playVideo() } catch {}
        checkSound()
      }
    } else {
      // Pas encore vérifié (pub peut-être en cours) : muet, l'extrait couvre jusqu'à confirmation.
      confirmed = false
      setAd(true)
      try { p.playVideo() } catch {}
    }
    checkTap(p, videoId)
    return
  }
  let p
  try { p = await ensurePlayer(A()) } catch {
    if (request === loadId) handlers.error?.()
    return
  }
  if (request !== loadId) return
  extCfg(A(), { jump: true, far: 20 })
  expected = videoId
  sendSession(A())
  expectedDur = trackDuration || 0
  startAt = start
  confirmed = false
  ducked = false
  userPaused = false
  rerolls = 0
  ytSkip.value = false
  ytAd.value = false
  adSince = 0
  ytNeedsTap.value = false
  ytVisible.value = true
  // Muet au départ : si une pub passe avant qu'on la repère, on ne l'entend pas.
  try { p.mute() } catch {}
  p.loadVideoById({ videoId, startSeconds: start })
  startMonitor()
  checkTap(p, videoId)
}

export const ytPlay = () => { if (!ytAd.value) enableSound(); else { userPaused = false; ensureMonitor(); P()?.playVideo?.() } }
export const ytPause = () => { userPaused = true; ytNeedsTap.value = false; P()?.pauseVideo?.() }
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
  if (!ytAd.value && confirmed) P()?.setVolume?.(ducked ? Math.round(vol * DUCK) : vol)
}
// all : arrête aussi les relais (plus rien à jouer).
export function ytStop(all = false) {
  ++loadId
  expected = null
  mediaTrack = null
  sendSession(A())
  confirmed = false
  if (all) { lastWant = []; held = false; heldSince = 0 }
  else releaseHeld()
  try { P()?.stopVideo?.() } catch {}
  if (all) {
    for (const r of relays()) {
      r.warm = null
      try { r.player?.stopVideo?.() } catch {}
    }
    syncWarming()
  }
  if (ytAd.value) setAd(false)
  ytVisible.value = false
  ytNeedsTap.value = false
  if (!ytWarming.value) { clearInterval(monitorTimer); monitorTimer = null }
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
    const txt = skip ? 'Touche « Ignorer » si disponible' : 'Touche pour lancer la lecture intégrale'
    if (cap && cap.textContent !== txt) cap.textContent = txt
    if (docked) {
      const r = el.getBoundingClientRect()
      Object.assign(host.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
    } else host.style.left = host.style.top = host.style.width = host.style.height = ''
    // Seule la vidéo calée sur la pochette suit les animations de l'interface.
    if (docked) raf = requestAnimationFrame(tick)
  }
  tick()
}
ytSlot.subscribe(() => host && follow())
ytNeedsTap.subscribe(() => { if (host) { follow(); sendSession(A()) } })
ytAd.subscribe(() => host && follow())
ytSkip.subscribe(() => host && follow())
settings.subscribe(() => { if (host) { follow(); sendSession(A()) } })
ytVisible.subscribe((v) => { if (v) ensureHost(); if (host) follow() })
ytWarming.subscribe((v) => { if (v) ensureHost(); if (host) follow() })

// ---- Recherche du clip correspondant à un titre ----
// Version de la façon de choisir un résultat de recherche.
const MATCH_V = 2
// Ce qui trahit une autre version que l'originale : live, reprise, remix, accéléré… et les fausses
// « exclus » ou versions IA que des fans publient au nom de l'artiste.
const BAD = /\b(live|cover|reprise|karaok\w*|remix|sped ?up|slowed|reverb|nightcore|reaction|tutorial|instrumental|8d|lyrics? video|fan ?made|type beat|exclu\w*|in[eé]dits?|unreleased|leak\w*|snippet|mashup|ai|ia)\b/i
const FAN_CH = /\b(fans?|fanpage|lyrics?|paroles|edits?|nightcore|sped|ai|ia|unofficial|non officiel)\b/i
const unesc = (s = '') => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const isoSec = (s = '') => { const m = s.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0 }

// Quota du jour, compté sur cet appareil : une recherche coûte 100 unités sur 10 000 par jour
// (donc environ 100 titres jamais cherchés), une vérification 1 unité. Remis à zéro à minuit
// heure de Californie, comme chez YouTube.
const quotaDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
const quotaKey = () => 'boum-quota:' + ytKey().slice(-6) // un compteur par clé
function readQuota() {
  try { const q = JSON.parse(localStorage.getItem(quotaKey()) || '{}'); return q.d === quotaDay() ? q : { d: quotaDay(), u: 0, s: 0 } } catch { return { d: quotaDay(), u: 0, s: 0 } }
}
export const ytQuota = signal({ d: '', u: 0, s: 0 })
// Changement de clé (la tienne, celle de la famille) : on relit le compteur de cette clé.
queueMicrotask(() => {
  ytQuota.value = readQuota()
  const refresh = () => { const q = readQuota(); if (JSON.stringify(q) !== JSON.stringify(ytQuota.value)) ytQuota.value = q }
  settings.subscribe(refresh)
  // Ancien compteur commun (avant le 19/12 au soir) : il concernait la clé de la famille. On le lui
  // rattache dès qu'on la connaît, puis on l'efface.
  family.subscribe((f) => {
    refresh()
    const old = localStorage.getItem('boum-quota')
    if (!old || !f.ytKey) return
    try {
      const q = JSON.parse(old)
      const k = 'boum-quota:' + f.ytKey.trim().slice(-6)
      if (q.d === quotaDay() && !localStorage.getItem(k)) localStorage.setItem(k, old)
    } catch {}
    localStorage.removeItem('boum-quota')
    refresh()
  })
})
function spend(path) {
  const q = readQuota()
  q.u += path === 'search' ? 100 : 1
  if (path === 'search') q.s += 1
  try { localStorage.setItem(quotaKey(), JSON.stringify(q)) } catch {}
  ytQuota.value = q
}
// Recherches encore « raisonnables » aujourd'hui pour préparer des titres à l'avance.
// Heure locale de la remise à zéro du quota (minuit en Californie) : « 9 h » en France.
export function resetHour() {
  const d = new Date()
  const pt = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hour12: false }).format(d) % 24
  return ((d.getHours() - pt) % 24 + 24) % 24 + ' h'
}
// Pour l'affichage : suit les changements du compteur.
export const quotaOutNow = () => ytQuota.value?.out === quotaDay()

// Quota épuisé (YouTube l'a dit) : plus aucune recherche jusqu'à la remise à zéro (9 h en France).
export const searchesOut = () => readQuota().out === quotaDay()
export const searchesLeft = () => (searchesOut() ? 0 : Math.max(0, 100 - readQuota().s))
function markOut() {
  const q = readQuota()
  q.out = quotaDay()
  try { localStorage.setItem(quotaKey(), JSON.stringify(q)) } catch {}
  ytQuota.value = q
}

async function api(path, params) {
  if (path === 'search' && searchesOut()) throw new Error('Plus de recherches YouTube aujourd’hui (retour à 9 h)')
  spend(path)
  const u = new URL('https://www.googleapis.com/youtube/v3/' + path)
  Object.entries({ ...params, key: ytKey() }).forEach(([k, v]) => u.searchParams.set(k, v))
  const r = await fetch(u)
  if (r.ok) return r.json()
  const err = await r.json().catch(() => ({}))
  const quota = err?.error?.errors?.[0]?.reason === 'quotaExceeded' || /quota exceeded/i.test(err?.error?.message || '')
  if (quota) { markOut(); throw new Error('Plus de recherches YouTube aujourd’hui (retour à 9 h)') }
  // Clé refusée : on dit pourquoi, pour pouvoir la réparer.
  const reason = err?.error?.errors?.[0]?.reason || ''
  const msg = err?.error?.message || ''
  if (/referer|referrer/i.test(reason + msg)) throw new Error('Clé YouTube refusée pour ' + location.origin + '/* dans Google Cloud')
  if (/accessNotConfigured|has not been used|disabled/i.test(reason + msg)) throw new Error('Clé YouTube refusée : active « YouTube Data API v3 » dans Google Cloud (Bibliothèque)')
  if (/keyInvalid|API key not valid/i.test(reason + msg)) throw new Error('Clé YouTube invalide : vérifie qu’elle est bien copiée en entier dans Réglages')
  throw new Error('Recherche YouTube impossible')
}

// Durée, contenu sous licence et pays bloqués de quelques vidéos (1 unité de quota).
async function details(ids) {
  const r = await api('videos', { part: 'snippet,contentDetails', id: ids.join(',') })
  const out = {}
  for (const v of r.items || []) {
    const rr = v.contentDetails?.regionRestriction
    out[v.id] = {
      id: v.id, title: v.snippet?.title || '', channel: v.snippet?.channelTitle || '',
      dur: isoSec(v.contentDetails?.duration), licensed: !!v.contentDetails?.licensedContent,
      blocked: !!(rr && (rr.blocked?.includes('FR') || (rr.allowed && !rr.allowed.includes('FR'))))
    }
  }
  return out
}

// Note d'une vidéo pour un titre : la version studio officielle gagne, les fausses versions perdent.
function rate(c, t, i = 0) {
  const want = norm(t.title), artist = norm(String(t.artist || '').split(',')[0])
  const vt = norm(c.title)
  const topic = / - Topic$/.test(c.channel)
  const ch = norm(c.channel.replace(/ - Topic$/, '').replace(/\s*vevo$/i, ''))
  const official = !!artist && (ch === artist || ch.replace(/ /g, '') === artist.replace(/ /g, '') || ch === artist + ' officiel' || ch === artist + ' official')
  const fake = (!BAD.test(`${t.title} ${t.version || ''}`) && BAD.test(c.title)) || (!official && FAN_CH.test(c.channel))
  const exp = t.duration || 0
  const gap = exp && c.dur ? Math.abs(c.dur - exp) : null
  let s = -i * 2
  // Le titre doit s'y retrouver (tous ses mots, ou presque) : sinon c'est un autre morceau.
  const words = want.split(' ').filter(Boolean), have = new Set(vt.split(' '))
  const titleOk = !!want && (vt.includes(want) || words.filter((w) => have.has(w)).length >= Math.max(1, Math.ceil(words.length * 0.8)))
  if (titleOk) s += 30
  if (artist && vt.includes(artist)) s += 8
  if (official) s += topic ? 45 : 30 // « Artiste - Topic » : la version studio, sans intro de clip
  else if (/vevo/i.test(c.channel)) s += 10
  else if (artist && ch.includes(artist)) s -= 20 // au nom de l'artiste sans être sa chaîne : souvent des fans
  if (c.licensed) s += 12 // vidéo gérée par une maison de disques
  if (/official audio|audio officiel/i.test(c.title)) s += 14
  else if (/official (music )?video|clip officiel/i.test(c.title)) s += 6
  if (gap != null) s += gap <= 2 ? 30 : gap <= 6 ? 18 : gap <= 15 ? 4 : gap <= 60 ? -12 : -30
  if (fake) s -= 60
  return { ...c, s, fake, official, titleOk, durOk: gap != null && gap <= 3, gap }
}
const usable = (c) => !c.fake && !c.blocked && c.titleOk

// Les vidéos candidates pour un titre, de la meilleure à la moins bonne (recherche : 100 unités).
export async function searchVideos(t) {
  if (!ytKey()) throw new Error('Ajoute ta clé YouTube dans Réglages')
  const q = `${String(t.artist || '').split(',')[0]} ${t.title}`
  const r = await api('search', { part: 'snippet', type: 'video', maxResults: '10', q, videoEmbeddable: 'true', regionCode: 'FR' })
  const items = (r.items || []).filter((it) => it.id?.videoId)
  let det = {}
  try { det = await details(items.map((it) => it.id.videoId)) } catch {}
  return items
    .map((it, i) => rate(det[it.id.videoId] || { id: it.id.videoId, title: unesc(it.snippet.title), channel: unesc(it.snippet.channelTitle) }, t, i))
    .filter((c) => !c.blocked)
    .sort((a, b) => b.s - a.s)
}

// Gardé dans le compte (synchronisé), même pour un titre pas encore écouté : on ne cherche
// jamais deux fois la vidéo d'un même titre.
function remember(t, patch) {
  upsertTrack({ ...(tracks.value[t.id] || t), ...patch })
  Object.assign(t, patch)
}

// Versions choisies à la main, rangées dans les réglages : elles suivent le compte sur tous les appareils,
// même pour un titre qui n'est pas dans la bibliothèque.
export const pickedVideo = (t) => settings.value.ytPicks?.[t.id] || null

// Vidéo déjà choisie et vérifiée pour ce titre (sans réseau), sinon null.
export function knownVideo(t) {
  if (t.src === 'youtube') return t.yt || null
  if (pickedVideo(t)) return pickedVideo(t)
  const s = tracks.value[t.id] || {}
  const bad = new Set(String(s.ytBad || t.ytBad || '').split(','))
  const valid = (id) => id && id !== '-' && !bad.has(id)
  const own = valid(s.yt) ? s.yt : valid(t.yt) ? t.yt : null
  if (s.ytPick && valid(s.yt)) return s.yt
  if (t.ytPick && valid(t.yt)) return t.yt
  const fam = famVideos.value[t.id]
  if (valid(fam)) return fam
  // Les anciens liens et ceux des playlists partagées sont utilisables
  // même sans clé. Une entrée négative locale ne doit jamais les masquer.
  return own
}

// Choix fait à la main (menu « Changer de version ») : on ne le remet plus jamais en cause.
export function pickVideo(t, id) {
  remember(t, { yt: id, ytPick: 1, ytv: MATCH_V })
  setSetting('ytPicks', { ...(settings.value.ytPicks || {}), [t.id]: id })
  shareVideo(t.id, { yt: id, ytAlt: '' })
}

const searches = new Map()
export function findVideo(t) {
  if (pickedVideo(t)) return Promise.resolve(pickedVideo(t))
  if (!searches.has(t.id)) {
    searches.set(t.id, lookupVideo(t).finally(() => searches.delete(t.id)))
  }
  return searches.get(t.id)
}

async function lookupVideo(t) {
  const known = knownVideo(t)
  if (known || t.src === 'youtube') return known
  const saved = tracks.value[t.id] || {}
  // Vérifier le document commun même si le premier instantané n'est pas
  // encore arrivé, si une recherche a échoué hier ou si le quota est épuisé.
  const sh = await sharedFind(t)
  if (sh) return sh
  if (!ytKey() || searchesOut() || (saved.yt || t.yt) === '-') return null
  // On garde aussi les bonnes versions suivantes : « Mauvaise version » passe à la suivante sans
  // nouvelle recherche. Les versions signalées ne sont plus jamais reprises.
  const bad = new Set(String(saved.ytBad || t.ytBad || '').split(',').filter(Boolean))
  const list = (await searchVideos(t)).filter((c) => usable(c) && !bad.has(c.id))
  const best = list[0]
  const alt = list.slice(1, 5).map((c) => c.id).join(',') || undefined
  remember(t, { yt: best ? best.id : '-', ytv: MATCH_V, ytAlt: alt })
  if (best) shareVideo(t.id, { yt: best.id, ytAlt: alt || '' })
  return best ? best.id : null
}

// La vidéo trouvée par un autre membre de la famille (sans rien dépenser), ou null.
export async function sharedFind(t) {
  if (t.src === 'youtube') return t.yt || null
  const sh = await sharedVideo(t.id)
  const known = knownVideo(t)
  if (known) return known
  if (!sh?.yt || sh.yt === '-') return null
  const bad = new Set(String((tracks.value[t.id] || t).ytBad || '').split(',').filter(Boolean))
  if (bad.has(sh.yt)) return null
  remember(t, { yt: sh.yt, ytv: MATCH_V, ytAlt: sh.ytAlt || undefined })
  return sh.yt
}

// « Mauvaise version » : la vidéo en cours est écartée pour ce titre, on passe à la suivante gardée
// lors de la recherche. Rend son id, ou null s'il n'y en a plus (il faut alors choisir à la main).
export function reportBadVersion(t) {
  const s = tracks.value[t.id] || t
  const cur = knownVideo(t)
  const bad = new Set(String(s.ytBad || '').split(',').filter(Boolean))
  if (cur && cur !== '-') bad.add(cur)
  if (pickedVideo(t)) { const p = { ...(settings.value.ytPicks || {}) }; delete p[t.id]; setSetting('ytPicks', p) }
  const alts = String(s.ytAlt || '').split(',').filter((x) => x && !bad.has(x))
  const next = alts[0] || null
  remember(t, { yt: next || undefined, ytv: next ? MATCH_V : undefined, ytPick: undefined, ytBad: [...bad].join(','), ytAlt: alts.slice(1).join(',') || undefined })
  if (next) shareVideo(t.id, { yt: next, ytAlt: alts.slice(1).join(',') }) // la bonne version pour toute la famille
  return next
}

// Seule une recherche explicitement lancée est partagée. Le document
// contient des résultats publics, sans auteur, clé API ni texte de saisie.
async function familyQueryId(q) {
  if (!globalThis.crypto?.subtle) return null
  const term = q.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(term))
  return 'query-' + Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('')
}
function videoTrack({ yt, title, artist, duration }) {
  return {
    id: 'yt:' + yt, src: 'youtube', yt, title, artist,
    artwork: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`,
    duration: Number.isFinite(duration) ? duration : 0,
    link: `https://www.youtube.com/watch?v=${yt}`
  }
}
export async function searchAll(q, { read = sharedVideo, publish = shareVideo } = {}) {
  const key = await familyQueryId(q)
  const shared = key && await read(key)
  if (Array.isArray(shared?.results) && Date.now() - shared.saved < 28 * 86400000) {
    const list = shared.results.slice(0, 20).filter((v) => v && typeof v.yt === 'string' &&
      /^[a-zA-Z0-9_-]{11}$/.test(v.yt) && typeof v.title === 'string' && typeof v.artist === 'string')
    if (list.length) return list.map(videoTrack)
  }
  if (!ytEnabled() || searchesOut()) throw new Error('Aucun résultat familial pour ces mots. Essaie un lien YouTube ou une playlist de la famille.')
  const r = await api('search', { part: 'snippet', type: 'video', maxResults: '20', q, videoEmbeddable: 'true', regionCode: 'FR' })
  const items = (r.items || []).filter((it) => it.id?.videoId)
  let det = {}
  try { det = await details(items.map((it) => it.id.videoId)) } catch {}
  const results = items.filter((it) => !det[it.id.videoId]?.blocked).map((it) => ({
    yt: it.id.videoId,
    title: unesc(it.snippet.title),
    artist: unesc(it.snippet.channelTitle).replace(/ - Topic$/, ''),
    duration: det[it.id.videoId]?.dur || 0
  }))
  if (key && results.length) publish(key, { results, saved: Date.now() })
  return results.map(videoTrack)
}
