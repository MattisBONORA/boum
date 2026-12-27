import { signal } from '@preact/signals'
import { boost, boostDb, profile, customMix, profiles } from './equalizer.js'
import { backgroundAudio, energySaver, canUseCombined, acceptAudio, directAudio } from './mobile-audio.js'
import { YT_KEY } from '../config.js'
import { settings, setSetting, upsertTrack, tracks } from './store.js'
import { norm, isIOS, isHandheld } from './util.js'
import { family, familyKey, sharedVideo, shareVideo, famVideos, waitFamily, catalogLive } from './sync.js'

// Le lecteur actif et ses relais restent masqués. Seul un clip confirmé ou une
// demande explicite d'interaction peut remplacer la pochette.
export const ytContent = signal(false)
export const ytManual = signal(false)
export const ytUnlock = signal(false)
export const pipAvailable = signal(false)
export const pipActive = signal(false)
const pipPrompt = signal(false)
let pipTimer
function clearPip() {
  clearTimeout(pipTimer)
  pipPrompt.value = pipAvailable.value = pipActive.value = false
}
// Ordinateur : relit les fichiers de l'extension après une mise à jour de son dossier.
export function reloadExtension() {
  for (const sl of slots) if (sl.extOrigin) sl.frame?.querySelector('iframe')?.contentWindow?.postMessage({ source: 'boum', type: 'reload-ext' }, sl.extOrigin)
}
export function showMiniPlayerButton() {
  const sl = A()
  if (!mobile || !sl.extOrigin || !pipAvailable.value || !ytContent.value || ytAd.value) return
  sl.frame.querySelector('iframe')?.contentWindow?.postMessage({ source: 'boum', type: 'pip' }, sl.extOrigin)
}
export const ytRetryTap = signal(false)
export const lastWarmMs = signal(null)
export const ytVisible = signal(false) // un titre YouTube est chargé
export const ytNeedsTap = signal(false) // iPhone : premier lancement à toucher
export const ytSlot = signal(null) // emplacement de la pochette dans le grand lecteur
export const ytAd = signal(false) // une pub est en cours (masquée)
// Détection de la session en cours, jamais déduite d'une visite précédente.
export const ytExtVer = signal('')
export const ytGain = signal(0) // gain confirmé par le script dans le lecteur YouTube (0, 3 ou 5 dB)
export const ytEq = signal(false) // profil sonore confirmé par le script dans le lecteur YouTube
// Sur téléphone : appliquer aussi le mixage à la vidéo YouTube (coupé au départ).
export const ytMix = signal(false)
// Android : un mix déjà choisi vaut accord. Avant, choisir « Rap » ou +5 dB ne changeait rien aux vidéos, sans le dire
// (demande du 27/12/2026). iPhone : Safari peut couper un son mixé à l'écran verrouillé, l'interrupteur reste un choix.
try {
  const said = localStorage.getItem('boum-yt-mix')
  ytMix.value = said === '1' || (said == null && isHandheld() && !isIOS() && !!localStorage.getItem('boum-eq-profile'))
} catch {}
export function setYtMix(on) {
  ytMix.value = !!on
  try { localStorage.setItem('boum-yt-mix', on ? '1' : '0') } catch {}
}
// Un mix vient d'être choisi : il s'applique aussi aux vidéos, sauf si l'interrupteur a déjà été coupé à la main.
export function followMix() {
  let said = null
  try { said = localStorage.getItem('boum-yt-mix') } catch {}
  if (said == null && isHandheld() && !isIOS()) ytMix.value = true
}
export const ytChecking = signal(false)
export const ytFailure = signal('')
// Titre suivant préparé : { id, state: 'loading' | 'ready' | 'failed' }. « ready » = sa pub est passée, il démarrera sans pub.
// État des lecteurs cachés : [{ id, state, role }] (role : 'next' = titre suivant, 'hover' = titre survolé ou choisi).
export const warmSig = signal([])
const setWarmSig = () => { warmSig.value = slots.filter((s) => s !== A() && s.warm).map((s) => ({ id: s.warm.id, state: s.warm.state, role: s.warm.role, seen: s.warm.seen })) }
let probeTimer
let probeSlot
function clearProbe() {
  clearPip()
  clearTimeout(probeTimer)
  probeSlot = null
  ytChecking.value = false
  ytExtVer.value = ''
  ytGain.value = 0
  ytUnlock.value = false
}

function disconnectScript(sl) {
  if (sl === A() || sl === probeSlot) clearProbe()
  sl.extOrigin = sl.version = null
  sl.mixed = false
  sl.extAd = false
  sl.extEndAt = 0
}

// Le script 1.7 répond déjà à une lecture de sa configuration. Une requête
// vide ne modifie aucun réglage et fonctionne sans réinstaller le script.
export function checkExtension() {
  const sl = A()
  const frame = sl.frame?.querySelector('iframe')
  if (!frame?.isConnected || !frame.contentWindow) { disconnectScript(sl); return }
  if (ytChecking.value && sl === probeSlot) return
  if (sl !== probeSlot) clearProbe()
  probeSlot = sl
  ytChecking.value = true
  const origin = new URL(frame.src, location.href).origin
  if (!isEmbedOrigin(origin)) { disconnectScript(sl); return }
  probeTimer = setTimeout(() => disconnectScript(sl), 2500)
  frame.contentWindow.postMessage({ source: 'boum', type: 'cfg', cfg: {} }, origin)
}

const isEmbedOrigin = (origin) => /^https:\/\/www\.youtube(-nocookie)?\.com$/.test(origin)
export const lastAdMs = signal(null)
let extLast = ''
let mediaTrack = null

export function requestPhoneAudio() {
  if (mobile) for (const sl of slots) askForAudio(sl)
}
function askForAudio(sl) {
  const id = sl === A() ? expected : sl.warm?.id
  if (!mobile || !sl.extOrigin || !id || directAudio(id)) return
  const combined = canUseCombined()
  sl.frame.querySelector('iframe')?.contentWindow?.postMessage({ source: 'boum', type: 'track', id, combined }, sl.extOrigin)
}

// Le script 1.14 applique le profil et le gain ; un script plus ancien ne connaît que +5 dB.
// Sur téléphone, le mixage de la vidéo est un choix : il peut gêner l'écoute écran verrouillé.
// Ordinateur : le mix se branche pendant la préparation, son coupé. Branché après le départ, il coupait le son 0,15 à
// 0,25 s vers 0,4 s : la première note s'entendait deux fois (enregistré le 24/12/2026).
// Le passe-pubs oublie le mix à chaque pub : le renvoyer à sa fin.
const mixWanted = () => !energySaver.peek() && !backgroundAudio.peek() && profile.peek() !== 'original'
const mixAhead = (sl) => !mobile && !!sl.extOrigin && !sl.mixed && mixWanted()
export const strongScript = (ver) => !!ver && ver.localeCompare('1.17', 'en', { numeric: true }) >= 0
function sendGain(sl) {
  const active = sl === A()
  if (active) { ytGain.value = 0; ytEq.value = false }
  if (!sl.extOrigin) return
  // Avant la 1.17, le passe-pubs ne connaît que +5 dB et s'arrête à 6 dB par réglage.
  const want = boost.peek() ? boostDb.peek() : 0, db = strongScript(sl.version) ? want : Math.min(want, 5)
  const on = mixWanted() &&
    (!mobile || (active && expected && ytContent.peek() && !ytAd.peek() && !sl.extAd && (ytMix.peek() || want === 8)))
  const p = profiles[profile.peek()]
  sl.gainRequest = (sl.gainRequest || 0) + 1
  sl.frame.querySelector('iframe')?.contentWindow?.postMessage({
    source: 'boum', type: 'gain', db: on ? db : 0, eq: on ? p.db : null, trim: on ? p.trim : 0, room: on ? p.room || 0 : 0, request: sl.gainRequest
  }, sl.extOrigin)
}
function sendSession(sl) {
  sendGain(sl)
  if (!sl.extOrigin || !mobile) return
  const active = sl === A() && !!expected
  sl.frame.querySelector('iframe')?.contentWindow?.postMessage({
    source: 'boum', type: 'session', active, clip: active && ytShowVideo(), eco: energySaver.value && !ytManual.value,
    confirmed, unlock: active && !ytAd.value && ytNeedsTap.value,
    title: active ? mediaTrack?.title : '', artist: active ? mediaTrack?.artist : ''
  }, sl.extOrigin)
}

addEventListener('message', (e) => {
  const d = e.data
  if (!d || typeof d !== 'object' || d.source !== 'boum-pubs') return
  if (!isEmbedOrigin(e.origin)) return
  const sl = slots.find((s) => e.source && s.frame?.querySelector('iframe')?.contentWindow === e.source)
  if (!sl) return
  if (d.type === 'hello') {
    sl.extOrigin = e.origin
    sl.version = String(d.ver || '1.0')
    sendSession(sl)
    askForAudio(sl)
    if (sl === A()) {
      // La première sonde peut avoir précédé le chargement du script.
      if (sl === probeSlot && ytChecking.value) { clearTimeout(probeTimer); ytChecking.value = false }
      checkExtension()
    }
    return
  }
  if (d.type === 'cfg' && sl === A() && sl === probeSlot && ytChecking.value && d.cfg && typeof d.cfg === 'object') {
    if (sl.extOrigin && sl.extOrigin !== e.origin) return
    clearTimeout(probeTimer)
    sl.extOrigin = e.origin
    ytChecking.value = false
    ytExtVer.value = sl.version || 'détecté'
    sendSession(sl)
    return
  }
  if (sl.extOrigin !== e.origin) return
  if (d.type === 'gain') {
    if (d.db > 0 || d.eq === true) { sl.mixed = true; sl.warm?.mixed?.() }
    if (sl === A() && d.request === sl.gainRequest && expected && ytContent.value && !ytAd.value) {
      ytGain.value = d.db === 5 || d.db === 8 ? d.db : 0
      ytEq.value = d.eq === true
    }
    return
  }
  if (d.type === 'audio') {
    const id = sl === A() ? expected : sl.warm?.id
    if (!mobile || !id || d.id !== id || !acceptAudio(id, d.url, d.mime)) return
    if (sl !== A()) {
      if (!ytShowVideo() || backgroundAudio.value || document.hidden) finishWarm(sl, sl.warm, true)
    } else if (!userPaused) handlers.audio?.(id, startAt)
    return
  }
  if (d.type === 'unlock-ready' && sl === A() && ytNeedsTap.value && !ytAd.value && !userPaused) {
    ytUnlock.value = true
    return
  }
  if (d.type === 'start') {
    sl.extAd = true
    const w = sl.warm
    if (w && !w.direct) {
      w.hadAd = true
      w.ok = 0
      w.lastMove = Date.now()
      if (w.state === 'ready') {
        w.state = 'loading'
        w.since = w.lastMove
        setWarmSig()
        w.burst?.()
      }
    }
  }
  if (d.type === 'end') {
    sl.extAd = false
    sl.extEndAt = Date.now()
    if (!mobile) { sendGain(sl); adCut.value = { id: sl === A() ? expected : sl.warm?.id } }
    if (sl.warm) { sl.warm.prev = null; sl.warm.ok = 0; sl.warm.lastMove = Date.now(); sl.warm.burst?.() }
    else if (sl === A() && expected && !userPaused) {
      prevA = null
      okTicks = 0
      sampleStartup(sl, loadId)
    }
  }
  if (sl !== A() || !expected) return
  if (mobile && d.type === 'pip-state') {
    pipAvailable.value = !!d.available
    pipActive.value = !!d.open
    clearTimeout(pipTimer)
    pipPrompt.value = !!d.prompt && ytContent.value && !ytAd.value
    if (pipPrompt.value) pipTimer = setTimeout(() => { pipPrompt.value = false }, 15000)
    if (d.error) handlers.pipError?.()
    return
  }
  if (d.type === 'end' && Number.isFinite(d.ms)) lastAdMs.value = d.ms
  if (d.type === 'sound-on' && !ytAd.value && !userPaused && ytNeedsTap.value) {
    rememberSoundChoice()
    if (!confirmed) ytNeedsTap.value = false
    enableSound()
  }
  if (d.type === 'media') handlers.media?.(d.action, d.time)
  else if (!['diag', 'ev', 'cfg'].includes(d.type)) {
    extLast = d.type + (d.d ? ':' + d.d : '')
    if (d.type === 'start' && !userPaused) setAd(true)
  }
})

let apiP = null
let host = null
let handlers = {}
let vol = 100

const mobile = isHandheld()
// Seule l’intention est conservée. Le navigateur décide de l’autorisation
// pour chaque lecteur, et rien ne démarre à la réouverture de la page.
const soundKey = 'boum-mobile-sound-until'
const soundDuration = 2 * 60 * 60 * 1000
let soundUntil = 0
let retryFor = -1
let startRetryFor = -1
function readSoundChoice() {
  if (!mobile) return
  try { soundUntil = Number(localStorage.getItem(soundKey)) || 0 } catch {}
}
readSoundChoice()
export function rememberSoundChoice() {
  if (!mobile) return
  soundUntil = Date.now() + soundDuration
  try { localStorage.setItem(soundKey, String(soundUntil)) } catch {}
}
function canRestoreSound() {
  return mobile && vol > 0 && !ytNeedsTap.value && (!ytContent.value || P()?.getPlayerState?.() === 1) &&
    Date.now() < soundUntil && !A().extAd && !userPaused && !ytAd.value
}
const ecoKey = 'boum-mobile-eco'
export { energySaver }
if (mobile) {
  try { energySaver.value = localStorage.getItem(ecoKey) === '1' } catch {}
}
export function setEnergySaver(on) {
  if (!mobile) return
  energySaver.value = !!on
  try { localStorage.setItem(ecoKey, on ? '1' : '0') } catch {}
}
// Deux lecteurs : celui qu'on entend (A) et un relais caché qui prépare le titre suivant
// (sa pub passe en coulisses, sans le son). Au changement, ils échangent leurs rôles.
// Lecteurs YouTube : celui qu'on entend (A) et des relais cachés. Sur ordinateur, trois relais :
// le titre suivant et les titres survolés ou déjà joués, qui restent prêts.
// Deux relais si l'ordinateur a peu de mémoire, quatre s'il en a 8 Go ou plus. Sur téléphone, un seul (batterie).
const slots = (isHandheld() ? [0, 1] : navigator.deviceMemory < 4 ? [0, 1, 2] : navigator.deviceMemory < 8 ? [0, 1, 2, 3] : [0, 1, 2, 3, 4, 5, 6]).map((i) => ({ i, spare: i > 4, player: null, readyP: null, frame: null, warm: null }))
let cur = 0
const A = () => slots[cur]
const relays = () => slots.filter((s) => s !== A())
// Le relais qui prépare (ou a préparé) cette vidéo.
const warmOf = (id) => relays().find((s) => s.warm && s.warm.id === id && s.warm.state !== 'failed') || relays().find((s) => s.warm && s.warm.id === id)
// Le relais à utiliser pour un rôle : celui qui a déjà ce rôle, sinon un libre, sinon le moins utile.
let wanted = null // vidéo que l'utilisateur vient de demander : personne ne prend son lecteur
// `spare` : deux lecteurs de secours (8 Go et plus), utilisés seulement si tous les autres servent. Les prendre avant de
// jeter un titre prêt : sa pub repartait quand on y revenait (journal réel du 24/12/2026 : 4,5 s au lieu de 0,4 s).
function relayFor(role, asked = false) {
  if (relays().length === 1) return relays()[0]
  let rs = relays().filter(s => !wanted || s.warm?.id !== wanted)
  // Boum caché : un lecteur qui n'a jamais joué reste figé à 0 (voir silence). Prendre ceux qui ont déjà joué.
  if (document.hidden && role === 'next') {
    const used = rs.filter(s => s.played && (!s.warm || s.warm.role === 'next' || s.warm.state !== 'loading'))
    if (used.length) rs = used
  }
  // Titre préparé par une page, jamais survolé : il ne compte pas comme un choix, et cède sa place en premier.
  const page = rs.find(s => s.warm?.page && !s.warm.seen && s.warm.role === 'hover')
  const pageReady = page?.warm.state === 'ready' ? page : null
  // Il ne réutilise jamais le lecteur réservé au prochain morceau.
  const hovered = rs.filter(s => s !== page && s.warm?.role === 'hover').sort((a, b) => a.warm.since - b.warm.since)
  if (role === 'hover') {
    // Une préparation en cours n'est jetée qu'en dernier recours : la pub repartait de zéro, et YouTube
    // laissait ensuite le titre bloqué plus de 20 s (journal réel du 23/12/2026).
    const failed = hovered.find(s => s.warm.state === 'failed')
    const loading = hovered.filter(s => s.warm.state === 'loading')
    const free = failed || rs.find(s => !s.warm && !s.previous && !s.spare) || rs.find(s => !s.warm && !s.previous) || (loading.length && rs.find(s => !s.warm && !s.spare))
    // Seul un titre à peine frôlé par la souris peut être jeté. Les autres ont leur « Pub en cours » affiché :
    // sans lecteur libre, le nouveau survol attend son tour (hoverWait dans player.js).
    return free || pageReady || loading.find(s => !s.warm.seen) || hovered.find(s => s.warm.state === 'ready') || rs.find(s => !s.warm) || page || (asked && loading[0]) || null
  }
  return rs.find(s => s.warm?.role === role) || rs.find(s => !s.warm && !s.previous) ||
    pageReady || hovered.find(s => s.warm.state !== 'loading' || !s.warm.seen) || rs.find(s => !s.warm) || page || hovered[0] || null
}
// Un lecteur vide est-il libre ? Sinon, préparer un titre en ferait oublier un autre.
export const hasRoom = () => relays().some(s => (!s.warm || s.warm.state === 'failed') && !s.previous)
// Y a-t-il un lecteur pour préparer cette vidéo sans jeter une pub en cours ?
export const canWarm = (id) => (warmOf(id)?.warm?.state || 'failed') !== 'failed' || !!relayFor('hover')
// La souris est restée une seconde, ou le titre a été demandé : sa préparation est affichée, donc gardée.
export function markSeen(id) {
  const w = warmOf(id)?.warm
  if (w && !w.seen) { w.seen = true; setWarmSig() }
}
// Ordinateur : une page ouverte prépare son premier titre, sans survol, et seulement dans un lecteur de secours
// (8 Go et plus). Dans un lecteur ordinaire, elle prenait la place des titres écoutés juste avant, qui restent
// prêts : les relancer repartait avec la pub, 5 s au lieu de 0,5 s (journal réel du 24/12/2026).
// Un seul titre de page à la fois : le nouveau remplace l'ancien quand il est prêt, jamais pendant sa pub.
export function pageWarm(id, start, dur) {
  if ((warmState(id) && warmState(id) !== 'failed') || relays().some(s => s.previous === id)) return
  const old = relays().find(s => s.warm?.page && !s.warm.seen && s.warm.role === 'hover')
  if (old?.warm.state === 'loading') return 'busy'
  const sl = (old?.spare && old) || relays().find(s => s.spare && !s.warm && !s.previous)
  if (!sl) return
  if (old && old !== sl) old.warm.page = false
  ytWarm(id, start, dur, 'hover', false, sl)
  if (sl.warm?.id === id) sl.warm.page = true
}
// La file a changé : l'ancien suivant garde son lecteur, comme un titre survolé.
export function setWarmRoles(next) {
  let changed = false
  for (const { warm: w } of relays()) {
    if (!w) continue
    const role = w.id === next ? 'next' : 'hover'
    if (w.role !== role) { w.role = role; changed = true }
  }
  if (changed) setWarmSig()
}
function markFrames() { slots.forEach((s) => s.frame?.classList.toggle('relay', s !== A())) }
const P = () => A().player

// Ta propre clé si tu en as mis une (tes 100 recherches à toi), sinon celle de la famille.
export const ytKey = () => (settings.value.ytKey || familyKey() || YT_KEY || '').trim()
export const ytEnabled = () => !!ytKey() && settings.value.fullPlayback !== false
// Une clé sert à chercher, jamais à lire une vidéo déjà trouvée.
export const fullPlayback = () => settings.value.fullPlayback !== false
export const ytShowVideo = () => !energySaver.value && !!settings.value.ytVideo

let cancelApi
function loadApi() {
  if (apiP) return apiP
  apiP = new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT)
    const prev = window.onYouTubeIframeAPIReady
    const s = document.createElement('script')
    function finish() {
      cancelApi = null
      window.onYouTubeIframeAPIReady = prev
      s.onerror = null
    }
    window.onYouTubeIframeAPIReady = () => {
      if (!window.YT?.Player) return
      finish()
      resolve(window.YT)
      prev?.()
    }
    s.src = 'https://www.youtube.com/iframe_api'
    cancelApi = s.onerror = () => {
      finish()
      s.remove()
      apiP = null
      reject(new Error('api'))
    }
    document.head.appendChild(s)
  })
  return apiP
}

// À la réouverture, amorcer uniquement le script commun aux vidéos.
// Aucune iframe, recherche ni lecture avant le choix de l’utilisateur.
export function prepareApi(requested = false) {
  if (apiP || (!requested && energySaver.value) || document.hidden || !navigator.onLine || navigator.connection?.saveData ||
      /(^|-)2g$/.test(navigator.connection?.effectiveType)) return
  loadApi().catch(() => {}) // Le clic pourra réessayer si le réseau revient.
}

// Android : ouvrir le lecteur pendant que la vidéo se cherche, au lieu d'attendre la réponse. Seulement pour un titre
// qu'on vient de toucher : rien n'est préparé en plus. Jamais essayé sur un vrai iPhone, donc pas activé là-bas.
export function openMeanwhile() {
  if (mobile && !isIOS() && !document.hidden && navigator.onLine && fullPlayback() && !A().readyP) ensurePlayer(A()).catch(() => {})
}

function ensureHost() {
  if (host) return host
  host = document.createElement('div')
  host.id = 'yt-host'
  host.className = 'yt-host ghost'
  host.innerHTML = slots.map((s) => `<div class="yt-frame"><div id="yt-player-${s.i}"></div></div>`).join('') + '<div class="yt-cap">Touche pour lancer la lecture intégrale</div>'
  slots.forEach((sl, i) => { sl.frame = host.children[i] })
  markFrames()
  document.body.appendChild(host)
  return host
}

function resetPlayer(sl) {
  const old = sl.player
  sl.readyP = sl.player = null
  sl.played = false
  disconnectScript(sl)
  try { old?.destroy?.() } catch {}
  sl.frame.innerHTML = `<div id="yt-player-${sl.i}"></div>`
}

// Téléphone : lecteur YouTube officiel « confidentialité renforcée ». YouTube y met bien moins de pubs.
// Mesuré le 23/12/2026, navigateur en mode téléphone, démarrages avec pub : iPhone 8 sur 30 au lieu de
// 27 sur 30, Android 13 sur 20 au lieu de 18 sur 20. S'il ne répond pas, retour au lecteur habituel.
let privateHost = mobile
function ensurePlayer(sl, videoId) {
  if (sl.readyP) return sl.readyP
  ensureHost()
  // Safari peut différer le chargement d’une iframe sans surface.
  if (!ytVisible.value) host.classList.add('on', 'ghost')
  let timeout
  const loaded = loadApi().then((YT) => new Promise((resolve, reject) => {
    if (sl.readyP !== request) return reject(new Error('Lecture remplacée'))
    sl.player = new YT.Player('yt-player-' + sl.i, {
      ...(privateHost ? { host: 'https://www.youtube-nocookie.com' } : {}),
      ...(videoId ? { videoId } : {}),
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0, controls: mobile ? 1 : 0, disablekb: 1, iv_load_policy: 3, fs: 0, cc_load_policy: 0, origin: location.origin },
      events: {
        onReady: () => {
          if (sl.readyP !== request) return
          resolve(sl.player)
        },
        onAutoplayBlocked: () => {
          if (sl !== A()) {
            if (sl.readyP === request && sl.warm?.state === 'loading') failWarm(sl, sl.warm)
            return
          }
          if (sl.readyP === request && expected && !userPaused && !ytAd.value) {
            if (confirmed && canRestoreSound()) checkSound()
            else if (!confirmed && canRestoreSound() && startRetryFor !== loadId) {
              // Le premier démarrage muet peut être refusé avant même
              // la confirmation. Ne jamais ouvrir le son à cette étape.
              const id = startRetryFor = loadId
              setTimeout(() => {
                if (id !== loadId || sl !== A() || userPaused || confirmed || sl.extAd || ytAd.value) return
                try {
                  if (sl.player.getPlayerState() !== 1) {
                    sl.player.mute()
                    sl.player.playVideo()
                  }
                } catch { ytNeedsTap.value = true }
              }, 120)
            } else ytNeedsTap.value = true
          }
        },
        onStateChange: (e) => {
          if (sl.readyP !== request) return
          if (e.data === 1) sl.played = true
          if (sl !== A()) {
            if (e.data === 1) sl.warm?.burst?.()
            return
          }
          if (!expected || userPaused) return
          if (e.data === 1 && expected) {
            ensureMonitor()
            if (confirmed && !ytAd.value) checkSound()
            // Après une pub coupée, les données de YouTube arrivent un peu après « lecture » : quelques mesures
            // rapprochées. Sans elles, le contrôle toutes les 0,4 s perdait 0,4 s (journal réel du 23/12/2026).
            else if (!quickConfirm(sl) && (!ytAd.value || !mobile)) sampleStartup(sl, loadId)
          }
          handlers.state?.(e.data)
        },
        onError: (e) => {
          if (sl.readyP !== request) return
          if (sl !== A()) {
            if (sl.warm) failWarm(sl, sl.warm)
            reject(new Error(String(e.data)))
            return
          }
          if (!expected) { reject(new Error(String(e.data))); return }
          if (userPaused) return
          const id = loadId
          // Une erreur de l’ancien titre peut arriver pendant un saut rapide.
          queueMicrotask(() => {
            if (id === loadId && sl.readyP === request && !userPaused) handlers.error?.(Number(e.data))
          })
        }
      }
    })
  }))
  const request = Promise.race([loaded, new Promise((_, reject) => {
    timeout = setTimeout(() => { privateHost = false; reject(new Error('YouTube ne répond pas')) }, mobile && isIOS() ? 6000 : 12000)
  })]).catch((e) => {
    if (sl.readyP === request) {
      cancelApi?.()
      resetPlayer(sl)
    }
    throw e
  }).finally(() => clearTimeout(timeout))
  sl.readyP = request
  return request
}

// Ordinateur : ouvrir les lecteurs à l'avance, vides (ni vidéo, ni pub, ni son). Un titre y démarre
// en 0,6 s environ, contre 1,5 s dans un lecteur neuf (mesuré le 23/12/2026).
let openLater = false
export async function openPlayers() {
  if (mobile || !navigator.onLine || !fullPlayback() || navigator.connection?.saveData) return
  // Boum rechargé derrière une autre fenêtre (mise à jour) : les ouvrir au retour. Sans cela, chaque titre ouvrait
  // son lecteur au moment du clic, 0,5 s de plus à chaque fois (journal réel du 24/12/2026, 15 h 37).
  if (document.hidden) {
    if (!openLater) { openLater = true; document.addEventListener('visibilitychange', () => { openLater = false; openPlayers() }, { once: true }) }
    return
  }
  for (const sl of [A(), ...relays()]) {
    if (!sl.readyP && !sl.spare) try { await ensurePlayer(sl) } catch { return } // le clic réessaiera
  }
  clearTimeout(spareTimer)
  spareTimer = setTimeout(openSpares, 2500)
}
// Les lecteurs de secours s'ouvrent ensuite, un par un et seulement quand rien ne charge. Ouverts au moment du
// survol, ils ralentissaient ce titre : 1,5 s au lieu de 0,7 s (mesuré le 24/12/2026).
let spareTimer
async function openSpares() {
  const sl = relays().find(s => s.spare && !s.readyP)
  if (!sl || !navigator.onLine || !fullPlayback()) return
  const busy = document.hidden || (expected && !confirmed) || relays().some(s => s.warm?.state === 'loading')
  if (!busy) try { await ensurePlayer(sl) } catch { return }
  spareTimer = setTimeout(openSpares, 1000)
}

// Boum caché derrière une autre fenêtre (ordinateur) : Chrome ne démarre pas une vidéo en sourdine tant qu'on
// ne la voit pas. Vérifié le 23/12/2026 : figée à 0 en sourdine, lecture normale à volume 0 dans un lecteur
// qui a déjà joué. Dans le journal réel, le suivant échouait en boucle toutes les 57 s.
function silence(p) {
  if (document.hidden && !mobile) { p.setVolume(0); p.unMute() } else p.mute()
}

// L’iframe peut avoir déjà chargé la bonne vidéo à sa création. Dans ce
// cas, lancer la lecture sans recommencer le chargement ni sa coupure.
function startMutedVideo(p, videoId, startSeconds) {
  silence(p)
  if (!startSeconds && p.getPlayerState?.() === 5 && p.getVideoData?.()?.video_id === videoId) {
    p.playVideo()
  } else {
    p.loadVideoById({ videoId, startSeconds })
  }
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
// Pub longue (plus de 31 s) : on relance le clip pour en tirer une plus courte (3 fois au plus).
// Jamais sur téléphone : essayé le 23/12/2026, YouTube remet d'autres pubs à chaque rechargement.
const LONG_AD = 31
const MAX_REROLLS = 3
let rerolls = 0
let rerollAt = 0
// Téléphone sans passe-pubs, pub de plus de 10 s : rouvrir le titre dans un lecteur neuf, 3 fois au plus.
// Recharger le même lecteur ne sert à rien : YouTube y remet d'autres pubs.
let reopened = { id: null, n: 0 }
let scriptless = false // déjà vérifié pendant cette visite : le passe-pubs n'est pas là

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
  // Barre de lecture connue et de la même durée que le morceau : ce n'est pas celle d'une pub.
  const sameBar = pdur > 0 && idur > 0 && !sig.length
  return { st, t, d, vid, raw, ref, adLen, sameBar, moved: moved || rawMoved, sig, opts: (pi.options || []).join(',') }
}

// Journal de diagnostic (les 2 dernières minutes environ), lisible avec boumDiag() dans la console.
const diag = []
let diagSaved = 0
function logDiag(x, who) {
  diag.push([Date.now(), who, x.st, +x.t.toFixed(1), x.raw == null ? null : +x.raw.toFixed(1), x.ref == null ? null : +x.ref.toFixed(1), +x.d.toFixed(0), x.vid === expected ? 1 : x.vid || 0, x.sig.join(','), ytAd.value ? 1 : 0, confirmed ? 1 : 0, x.opts, '', extLast])
  extLast = ''
  if (diag.length > 400) diag.splice(0, diag.length - 400)
  // Sauvegardé seulement par l'onglet qui joue (sinon un autre onglet Boum ouvert l'écrase).
  if (expected && !document.hidden && Date.now() - diagSaved > (mobile ? 25000 : 5000)) { diagSaved = Date.now(); try { localStorage.setItem('boum-diag', JSON.stringify(diag.slice(-300))) } catch {} }
}
// Événement (préparation du suivant, bascule…) : ligne « E » du journal.
export function logEvent(msg) {
  diag.push([Date.now(), 'E', null, 0, null, null, 0, 0, msg, ytAd.value ? 1 : 0, confirmed ? 1 : 0, '', '', ''])
  if (diag.length > 400) diag.splice(0, diag.length - 400)
}
// Journal de cet onglet ; à défaut, le dernier sauvegardé.
window.boumDiag = () => { if (diag.length) return diag.slice(); try { return JSON.parse(localStorage.getItem('boum-diag') || '[]') } catch { return [] } }

function setAd(on) {
  if (ytAd.value === on) return
  if (on) {
    pipPrompt.value = false
    ytContent.value = false
    ytNeedsTap.value = false
  }
  ytManual.value = false
  ytAd.value = on
  try { if (on && P()) silence(P()) } catch {}
  adSince = on ? Date.now() : 0
  handlers.ad?.(on)
}

let soundTimer
function checkSound() {
  const request = loadId
  const p = P()
  clearTimeout(soundTimer)
  function check() {
    if (request !== loadId || !expected || p !== P() || userPaused || !confirmed || ytAd.value) return
    const blocked = vol > 0 && (p.isMuted?.() || p.getVolume?.() === 0)
    const state = p.getPlayerState?.()
    if (state === 3 || state === 0) return
    // La première commande peut arriver avant que le relais ait pris
    // la main. Une tentative bornée par titre, sans simuler un toucher.
    if ((blocked || state === 2) && canRestoreSound() && retryFor !== request) {
      retryFor = request
      const sl = A()
      try {
        p.setVolume(vol)
        p.unMute()
        if (state === 2) p.playVideo()
        if (sl.extOrigin) sl.frame.querySelector('iframe')?.contentWindow?.postMessage({
          source: 'boum', type: 'resume-sound', id: expected, volume: vol
        }, sl.extOrigin)
      } catch {}
      soundTimer = setTimeout(check, 320)
      return
    }
    ytNeedsTap.value = !!blocked || state !== 1
    ytContent.value = !ytNeedsTap.value
    if (ytContent.value) {
      ytManual.value = false
      handlers.started?.(expected)
      handlers.ad?.(false)
    }
  }
  // Les commandes de l'API traversent une iframe, leur effet est asynchrone.
  if (p?.isMuted || p?.getVolume) soundTimer = setTimeout(check, 90)
  else check()
}

export function enableSound(manual = false) {
  if (!expected || ytAd.value) return
  if (manual && ytNeedsTap.value) {
    rememberSoundChoice()
    const request = loadId
    setTimeout(() => {
      if (request === loadId && ytNeedsTap.value && !ytAd.value && !userPaused) ytRetryTap.value = true
    }, 350)
  }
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
  if (ytNeedsTap.value) sendSession(A())
  stuck = adTicks = 0
  try {
    if (x.t - startAt < 4 && x.t - startAt > 0.3) p.seekTo(startAt, true)
  } catch {}
  try {
    p.setVolume(vol)
    p.unMute()
  } catch {}
  ytManual.value = false
  ytAd.value = false
  adSince = 0
  checkSound()
}

// Sur ordinateur, YouTube n'annonce « lecture » que pour le morceau : pendant une pub, l'état reste à -1
// (18 démarrages mesurés le 23/12/2026, dont 4 avec pub). Avec la bonne vidéo et la bonne durée, une seule
// lecture suffit : le son part tout de suite, sans revenir à zéro ni recharger. Le moniteur coupe
// toujours le son si une pub arrive ensuite. Pas vérifié sur téléphone : il garde les deux mesures.
function quickConfirm(sl) {
  if (mobile || sl.extAd || userPaused || (import.meta.env.DEV && window.__boumAdHold)) return false
  try {
    const x = sample(sl.player, expected, expectedDur, prevA)
    if (x.st !== 1 || x.vid !== expected || !x.d || !x.sameBar) return false
    prevA = x
    logDiag(x, 'A')
    confirmContent(x)
    return true
  } catch { return false }
}

// Deux mesures rapprochées au démarrage seulement. Garder le moniteur
// habituel pour les pubs, les attentes et les vidéos déjà en lecture.
function sampleStartup(sl, request) {
  const read = () => {
    if (request !== loadId || sl !== A() || !expected || (confirmed && !ytAd.value) || userPaused ||
        sl.extAd || (ytAd.value && !(sl.extEndAt >= adSince)) || (import.meta.env.DEV && window.__boumAdHold)) return
    try {
      const x = sample(sl.player, expected, expectedDur, prevA)
      if (x.st !== 1 || x.vid !== expected || !x.d || x.sig.length) return
      prevA = x
      if (x.moved && ++okTicks >= (ytAd.value ? 1 : 2)) confirmContent(x)
    } catch {}
  }
  queueMicrotask(read)
  setTimeout(read, 75)
  setTimeout(read, 150)
  // Si les premières mesures ont précédé les données de l’iframe.
  setTimeout(read, 270)
}

// Téléphone, démarrage sans nouvelles. « Je charge » (3) avec la bonne vidéo : YouTube va répondre, le laisser
// finir. Moins longtemps sur iPhone, où Safari peut rester bloqué sur « je charge » pour toujours.
// « Pas démarré » (-1) : un peu moins longtemps. Sinon, le lecteur est bloqué.
// Android : plus de patience partout. Mesuré le 27/12/2026 (processeur et réseau ralentis) : le titre partait après 5 à 10 s
// de chargement, et Boum le jugeait bloqué à cet instant. Tout repartait de zéro (21 s au lieu de 12), puis l'extrait.
const startLimit = (x) => {
  const ios = isIOS()
  if (x.vid !== expected) return ios ? 5000 : 10000
  if (ytContent.value) return ios ? 5000 : 15000
  if (x.st === 3) return ios ? 10000 : STALL_MAX
  return x.st === -1 || !ios ? 10000 : 5000
}
// Le lecteur vient de changer d'état (« je charge » → « lecture ») : ce sont des nouvelles, l'attente repart de là.
// Au-delà de 40 s, seul un titre qui avance vraiment compte.
let seenState = null, newsAt = 0

function monitor() {
  const paused = confirmed && ytContent.value && !ytAd.value && P()?.getPlayerState?.() === 2
  if (!expected || userPaused || paused) {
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
  if (!document.hidden && (!energySaver.value || !ytContent.value) && (Date.now() - loadedAt < 150000 || ytAd.value)) logDiag(x, 'A')
  if (mobile && x.st !== seenState) {
    seenState = x.st
    if (Date.now() - loadedAt < 40000) newsAt = Date.now()
  }
  stuck = x.st === 1 && !x.moved ? stuck + 1 : 0
  // Juste après une avance dans le titre, seuls les signes sûrs (autre vidéo, barre de pub) comptent.
  const seeking = confirmed && Date.now() - seekAt < 3000
  const sig = seeking ? x.sig.filter((s) => s === 'id' || s === 'pdur' || s === 'dur') : x.sig
  // Safari peut rester en mémoire tampon, même après la promotion
  // d’un titre prêt. Une horloge immobile au démarrage ne prouve pas une pub.
  const adNow = A().extAd || sig.length > 0 || (confirmed && ytContent.value && !seeking && stuck >= 4)
  if (mobile && (!ytContent.value || x.st === 3) && !ytNeedsTap.value && !document.hidden &&
      !adNow && !ytAd.value && Date.now() - Math.max(lastMove, newsAt) > startLimit(x)) {
    logEvent('démarrage bloqué, état ' + x.st)
    handlers.error?.('timeout')
    return
  }
  if (mobile && !ytContent.value && confirmed && !adNow && !ytAd.value && x.st === 2 &&
      Date.now() - lastMove > 1500) ytNeedsTap.value = true
  if (adNow) {
    if (!A().extAd) checkLength(expected, expectedDur, x)
    okTicks = 0
    adTicks++
    // Indice sûr (autre vidéo, barre de pub) : on masque tout de suite ; sinon on attend une confirmation.
    const sure = x.sig.includes('pdur') || x.sig.includes('id')
    if (!ytAd.value && x.st !== 2 && (adTicks >= 2 || sure)) { ytNeedsTap.value = false; setAd(true) }
  } else if (x.st === 1 && x.moved) {
    adTicks = 0
    okTicks++
    const adEnded = ytAd.value && A().extEndAt >= adSince
    if ((okTicks >= 2 || adEnded) && (!confirmed || ytAd.value)) confirmContent(x)
  }
  if (ytAd.value && adSince) {
    // Pas de rechargement pendant une pub : YouTube en remet une série à chaque fois.
    // Pub figée (ça arrive juste avant la fin) : on relance doucement la lecture. Mais pas juste
    // après une pub passée par l'extension : YouTube retient alors le morceau environ la durée de
    // la pub (mesuré le 19/12/2026 : ~10 s de lecteur vide après une pub de 13 s), et relancer
    // à ce moment-là peut déclencher une nouvelle série de pubs.
    // Exception sur mobile : après une fin explicite, le bon morceau
    // est parfois déjà chargé mais en pause. Le reprendre une seule fois
    // sans recharger la vidéo ni rétablir le son avant confirmation.
    const end = A().extEndAt
    if (mobile && end >= adSince && !adNow && x.st === 2 && x.vid === expected &&
        x.d > 0 && !ytNeedsTap.value && Date.now() - end >= 700 && lastNudge < end) {
      lastNudge = Date.now()
      logEvent('reprise après coupure')
      try { player.playVideo() } catch {}
    }
    const wait = Date.now() - (end || 0) < HOLD_MAX ? 32000 : 5000
    if (!userPaused && Date.now() - lastMove > wait && Date.now() - lastNudge > wait) {
      lastNudge = Date.now()
      try { player.playVideo() } catch {}
    }
    if (mobile && privateHost && !A().extOrigin && x.adLen > 10 && (x.raw ?? x.t) < x.adLen - 6 && Date.now() - adSince > (scriptless ? 400 : 2000) && !document.hidden) {
      scriptless = true
      if (reopened.id !== expected) reopened = { id: expected, n: 0 }
      if (reopened.n < 3) {
        reopened.n++
        logEvent('pub de ' + Math.round(x.adLen) + ' s : lecteur neuf pour ' + expected)
        resetPlayer(A())
        ytLoad(expected, startAt, expectedDur, { track: mediaTrack })
        return
      }
    }
    if (!mobile && !A().extOrigin && x.adLen > LONG_AD && (x.raw ?? x.t) < x.adLen - 4 && Date.now() - rerollAt > 4000) {
      if (rerolls < MAX_REROLLS) {
        rerolls++
        rerollAt = Date.now()
        try { silence(player); player.loadVideoById({ videoId: expected, startSeconds: startAt }) } catch {}
      }
    }
    // Garde-fou : jamais muet indéfiniment si plus rien ne ressemble à une pub.
    const strong = x.sig.some((s) => s === 'id' || s === 'dur' || s === 'pdur')
    if (!A().extAd && !strong && Date.now() - adSince > 180000) confirmContent(x)
  }
}

// En développement seulement : window.__boumAd(true/false) simule une pub pour tester le masquage.
if (import.meta.env.DEV) window.__boumAd = setAd
if (import.meta.env.DEV) window.__boumYt = { slots, cur: () => cur, st: () => ({ loadId, expected, confirmed, userPaused, vol }) }

// ---------- Préparation du titre suivant ----------
// Le relais charge la vidéo sans le son, laisse passer sa pub (le passe-pubs l'avance s'il est là),
// puis s'arrête au début du morceau : « prêt ». Au changement de titre, il prend la main en fondu.
const WARM_MAX = 75000
// Préparation interrompue par une pub ou par un chargement trop lent : la vidéo n'est pas en cause,
// donc la musique en cours ne doit pas être coupée. Une vidéo illisible (erreur du lecteur) n'en fait pas partie.
export function warmAdFailed(id) {
  const w = warmOf(id)?.warm
  return w?.state === 'failed' && (w.hadAd || !!w.slow)
}
// Sans pub aussi, YouTube met parfois 6 à 9 s à envoyer le son (mesuré dans Brave le 23/12/2026).
// À 4,5 s, le titre était jugé en panne : la musique se coupait et tout repartait de zéro.
// Et jusqu'à 18,7 s pour « Get Lucky » : relancer à 12 s remettait l'attente à zéro, puis Boum abandonnait.
// La musique en cours continue pendant ce temps, donc patienter ne coûte rien.
const STALL_MAX = 25000

// Une fois la pub coupée par le script, YouTube retient le morceau pendant la durée minimale de la
// pub : 4 à 5 s en général, 16 s mesurées avec deux pubs, sans doute 30 s au pire. Le lecteur est
// immobile mais pas bloqué : le recharger ferait repartir une série de pubs.
const HOLD_MAX = 35000
const held = (sl) => !!sl?.warm && !sl.extAd && sl.extEndAt >= sl.warm.since && Date.now() - sl.extEndAt < HOLD_MAX

// Pub coupée, morceau retenu par YouTube : plus rien ne l'accélère, la place est libre pour préparer la suite.
export const adCut = signal(null)
export function adWaiting(id) {
  if (!id) return false
  if (id === expected) return !confirmed && !A().extAd && A().extEndAt >= loadedAt && Date.now() - A().extEndAt < HOLD_MAX
  return held(warmOf(id))
}

function warmStalled(id) {
  const sl = warmOf(id)
  const w = sl?.warm
  if (!w || w.state !== 'loading' || held(sl)) return false
  const idle = Date.now() - w.lastMove
  // Téléphone : le lecteur charge encore ce titre. Le reprendre tel quel, au lieu de recommencer à zéro.
  if (mobile && !w.hadAd && idle < (isIOS() ? 5000 : 15000)) {
    try { if ([1, 3].includes(sl.player?.getPlayerState?.())) return false } catch {}
  }
  return idle > (w.hadAd ? 5000 : 1600)
}

export function canPromote(id) {
  const w = warmOf(id)?.warm
  return !!w?.started && !w.direct && w.state !== 'failed' && !warmStalled(id)
}

function failWarm(sl, w) {
  if (sl.warm !== w || sl === A()) return
  clearTimeout(w.timer)
  w.state = 'failed'
  w.failedAt = Date.now()
  setWarmSig()
  try { sl.player?.stopVideo?.() } catch {}
}

function finishWarm(sl, w, direct = false) {
  if (sl.warm !== w || w.state !== 'loading' || sl === A()) return
  clearTimeout(w.timer)
  // Ordinateur, titre déjà demandé : il prend la main dans l'instant, donc la vidéo continue. La mettre en pause et
  // la ramener au début coûtait 0,13 s, parfois 0,64 s (mesuré le 24/12/2026 : 0,03 s sans pause).
  const park = () => { w.live = false; sl.player.pauseVideo(); if (!direct) sl.player.seekTo(w.start, true) }
  try {
    if (!mobile && !direct && wanted === w.id) {
      w.live = true
      // Demande annulée entre-temps : il attend en pause, comme les autres.
      w.timer = setTimeout(() => { if (sl.warm === w && w.state === 'ready' && sl !== A()) try { park() } catch {} }, 400)
    } else if (!direct && mixAhead(sl)) {
      // Laisser le mix se brancher en silence avant la pause : il ne peut le faire que pendant la lecture.
      // Pas de réponse : ne plus jamais l'attendre dans ce lecteur.
      const done = () => { clearTimeout(w.timer); w.mixed = null; sl.mixed = true; if (sl.warm === w && sl !== A()) try { park() } catch {} }
      w.mixed = done
      w.live = true
      w.timer = setTimeout(done, 700)
    } else park()
  } catch { if (!direct) { failWarm(sl, w); return } }
  w.state = 'ready'
  w.direct = direct
  lastWarmMs.value = Date.now() - w.since
  setWarmSig()
  logEvent('prêt ' + w.id + ' en ' + lastWarmMs.value + ' ms' + (w.hadAd ? ' (pub passée)' : ''))
}

export function releaseWarm(all = false) {
  for (const sl of relays()) {
    if (all && sl.previous) {
      sl.previous = null
      try { sl.player?.stopVideo() } catch {}
    }
    if (all || sl.warm?.state === 'loading') stopWarm(sl)
    // stopVideo laisse vivre le document et les minuteries du relais.
    if (all && energySaver.value && sl.readyP && sl.player !== fading?.oldP) resetPlayer(sl)
  }
}

// Attendre la lecture audio effective pour conserver le lecteur de secours
// si le téléphone refuse la piste. Ne jamais fermer une vidéo en cours.
export function releaseIdleVideo() {
  if (energySaver.value && !expected && !ytVisible.value && A().readyP) resetPlayer(A())
}

export function warmState(id) {
  return warmOf(id)?.warm?.state || null
}
// Pendant un choix explicite, suspendre uniquement les autres préparations.
// Conserver le lecteur, la position et les titres déjà prêts.
// share : sa pub est coupée et YouTube le retient. Les autres reprennent, il garde son lecteur.
export function prioritizeVideo(id, share = false) {
  wanted = id || null
  for (const sl of relays()) {
    const w = sl.warm
    if (!w || w.state !== 'loading') continue
    if (id && !share && w.id !== id) {
      if (w.held) continue
      w.held = Date.now()
      clearTimeout(w.timer)
      if (w.started) try { sl.player.pauseVideo() } catch {}
    } else if (w.held) {
      w.since += Date.now() - w.held
      w.held = 0
      w.lastMove = Date.now()
      w.prev = null
      w.ok = 0
      if (w.started) {
        try { silence(sl.player); sl.player.playVideo() } catch { failWarm(sl, w); continue }
        w.burst()
      } else w.begin?.()
    }
  }
}

export async function ytWarm(id, start = 0, dur = 0, role = 'next', requested = false, slot = null) {
  if (!id || id === expected || (mobile && document.hidden) || (directAudio(id) && (!ytShowVideo() || backgroundAudio.value))) return
  const has = warmOf(id)
  if (!requested && has?.warm.state === 'failed' && Date.now() - has.warm.failedAt < (role === 'hover' ? 2000 : 30000)) return
  if (has && has.warm.state !== 'failed') {
    if (requested) markSeen(id)
    // Survoler le suivant (ou une autre ligne de la même vidéo) le laisse
    // prioritaire. Si la file change, réutiliser le titre déjà chargé.
    if (role === 'next' && has.warm.role !== 'next') {
      const other = relays().find(s => s !== has && s.warm?.role === 'next')
      if (other) other.warm.role = 'hover'
      has.warm.role = 'next'
      setWarmSig()
    }
    return
  }
  const sl = has || relays().find(s => !s.warm && s.previous === id) || slot || relayFor(role, requested)
  if (!sl) return
  if (fading && sl.player === fading.oldP) finishFade()
  const reuse = sl.previous === id && !sl.extAd
  sl.previous = null
  stopWarm(sl)
  if (has && sl.frame) resetPlayer(sl)
  const w = sl.warm = { id, start, dur, role, state: 'loading', seen: requested || role === 'next', ok: 0, prev: null, since: Date.now(), lastMove: Date.now(), hadAd: false }
  logEvent('prépare ' + id + (role === 'hover' ? ' (survol)' : ''))
  setWarmSig()
  let p
  try { p = await ensurePlayer(sl, id) } catch { failWarm(sl, w); return }
  if (sl.warm !== w || sl === A() || w.state !== 'loading') return

  // Les deux premières mesures confirment la progression du bon titre.
  // Une fois la pub détectée, le script réveille directement ce contrôle.
  const alive = () => !w.held && sl.warm === w && sl !== A() && w.state === 'loading'
  const schedule = (ms) => {
    clearTimeout(w.timer)
    if (alive()) w.timer = setTimeout(read, ms)
  }
  const read = () => {
    if (!alive()) return
    const now = Date.now()
    // Figé par Chrome tant que Boum est caché : attendre, il repart tout seul. Le relancer ne sert à rien.
    if (document.hidden && !mobile && !sl.played) { w.frozen = true; schedule(1500); return }
    if (w.frozen) { w.frozen = false; w.since = w.lastMove = now; w.began = now }
    if (now - w.since > WARM_MAX || (!held(sl) && now - w.lastMove > STALL_MAX)) { w.slow = true; failWarm(sl, w); return }
    let x
    try { x = sample(p, id, dur, w.prev) } catch { schedule(400); return }
    const changed = w.prev?.vid !== x.vid
    w.prev = x
    if (x.moved) w.lastMove = now
    logDiag(x, w.role === 'hover' ? 'H' : 'R')
    // Téléphone sans passe-pubs : même règle que pour le lecteur principal, une longue pub ouvre un lecteur neuf.
    if (mobile && privateHost && !sl.extOrigin && !sl.extAd && x.adLen > 10 && (x.raw ?? x.t) < x.adLen - 6 && (w.reopen || 0) < 3) {
      w.adAt ||= now
      if (now - w.adAt > (scriptless ? 400 : 2000)) {
        scriptless = true
        logEvent('pub de ' + Math.round(x.adLen) + ' s : lecteur neuf pour ' + id)
        clearTimeout(w.timer)
        sl.warm = null
        resetPlayer(sl)
        ytWarm(id, start, dur, w.role, true)
        if (sl.warm) sl.warm.reopen = (w.reopen || 0) + 1
        return
      }
    }
    if (!sl.extAd) checkLength(id, dur, x)
    if (x.sig.length || sl.extAd) { w.ok = 0; w.hadAd = true }
    else if (x.st === 1 && x.vid === id && x.d && x.moved) {
      // Après la fin signalée par le script, deux mesures du bon morceau
      // suffisent. Sans signal, conserver la double vérification.
      const ended = w.hadAd && sl.extEndAt >= w.since
      if (++w.ok >= (ended ? 1 : 2)) { finishWarm(sl, w); return }
    }
    if ([2, 5, -1].includes(x.st) && now - (w.nudge || w.since) > 900) {
      w.nudge = now
      try { p.playVideo() } catch {}
    }
    // Après une coupure longue sans signal de fin, confirmer rapidement
    // le retour du morceau sans accélérer les contrôles pendant la pub.
    const verifying = !x.sig.length && x.st === 1 && x.vid === id && x.d && (x.moved || changed)
    schedule(sl.extAd ? 600 : verifying || now - w.began < 300 ? 75 : now - w.began < 900 ? 115 : 360)
  }
  // Ordinateur : même règle que le lecteur principal (quickConfirm). YouTube n'annonce « lecture » que pour le
  // morceau : avec la bonne vidéo et la bonne durée, il est prêt tout de suite, sans deux mesures de plus.
  const quick = () => {
    if (mobile || sl.extAd || !w.started || !alive() || (import.meta.env.DEV && window.__boumAdHold)) return false
    try {
      const x = sample(p, id, dur, w.prev)
      if (x.st !== 1 || x.vid !== id || !x.d || !x.sameBar) return false
      logDiag(x, w.role === 'hover' ? 'H' : 'R')
      // Titre attendu, lecteur jamais mixé : un court instant muet pour brancher le mix, puis il part de zéro.
      if (wanted === id && mixAhead(sl)) {
        // Sans toucher à w.timer : la surveillance habituelle continue, quoi qu'il arrive.
        const go = () => { if (w.mixed !== go) return; w.mixed = null; sl.mixed = true; if (alive()) finishWarm(sl, w) }
        w.mixed = go
        setTimeout(go, 250)
      } else finishWarm(sl, w)
      return true
    } catch { return false }
  }
  w.burst = () => { if (quick()) return; w.began = Date.now(); schedule(0) }
  w.begin = () => {
    if (!alive() || w.started) return
    w.started = true
    // Le chargement de l’iframe ne compte pas comme un blocage de la lecture.
    w.lastMove = Date.now()
    try {
      // Un retour au morceau précédent ne nécessite pas une nouvelle
      // vidéo si le lecteur contient toujours le bon titre en pause.
      if (reuse && !sl.extAd && p.getPlayerState() === 2 && p.getVideoData?.()?.video_id === id) {
        silence(p)
        p.seekTo(start, true)
        p.playVideo()
      } else startMutedVideo(p, id, start)
    } catch { failWarm(sl, w); return }
    askForAudio(sl)
    w.burst()
  }
  w.begin()
}
function stopWarm(sl) {
  const w = sl.warm
  if (!w) return
  clearTimeout(w.timer)
  sl.warm = null
  sl.extAd = false
  sl.extEndAt = 0
  setWarmSig()
  try { sl.player?.mute?.(); sl.player?.stopVideo?.() } catch {}
}
// Fondu enchaîné : l'ancien baisse pendant que le nouveau monte.
let fading = null
// Un saut rapide peut réutiliser l'ancien lecteur avant la fin du fondu.
function finishFade() {
  if (!fading) return
  const { timer, oldP, newP } = fading
  fading = null
  clearInterval(timer)
  try { oldP.mute(); oldP.pauseVideo(); oldP.setVolume(vol) } catch {}
  try { newP.setVolume(vol) } catch {}
}
const FADE_MS = 150
function crossfade(oldP, newP, ms = FADE_MS) {
  const steps = 6
  let i = 0
  try { newP.setVolume(0); newP.unMute(); newP.playVideo() } catch {}
  const timer = setInterval(() => {
    i++
    const k = i / steps
    try { oldP?.setVolume(Math.round(vol * (1 - k))) } catch {}
    // Le nouveau est à plein volume en 50 ms : sa première note reste nette.
    try { newP.setVolume(Math.round(vol * Math.min(1, mobile ? k : k * 3))) } catch {}
    if (i >= steps) finishFade()
  }, ms / steps)
  fading = { timer, oldP, newP }
}

let loadedAt = 0
function ensureMonitor() {
  if (!monitorTimer) monitorTimer = setInterval(monitor, energySaver.value && ytContent.value ? (document.hidden ? 1500 : 1000) : 400)
}
function startMonitor() {
  stuck = okTicks = adTicks = newsAt = 0
  prevA = seenState = null
  lastMove = loadedAt = Date.now()
  ensureMonitor()
}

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

let loadId = 0
export async function ytLoad(videoId, start = 0, trackDuration = 0, opts = {}) {
  finishFade()
  const rl = warmOf(videoId) || relayFor('next')
  if (rl.warm?.id === videoId && !canPromote(videoId)) stopWarm(rl)
  ytContent.value = false
  ytManual.value = false
  ytUnlock.value = false
  ytRetryTap.value = false
  if (rl.warm?.id === videoId && rl.warm.state === 'ready' && rl.player) {
    // Le relais est prêt (pub passée) : il prend la main tout de suite, en fondu.
    logEvent('bascule ' + videoId)
    ++loadId
    const old = A()
    const oldP = old.player
    old.previous = confirmed && !ytAd.value && !old.extAd ? expected : null
    const fade = !mobile && !!opts.fade && old.previous && !userPaused
    clearTimeout(rl.warm.timer)
    const w = rl.warm
    rl.warm = null
    clearProbe()
    cur = rl.i
    markFrames()
    checkExtension()
    setWarmSig()
    mediaTrack = opts.track
    expected = videoId
    expectedDur = trackDuration || 0
    startAt = w.start || 0
    userPaused = false
    rerolls = 0
    ytAd.value = false
    adSince = 0
    ytNeedsTap.value = false
    ytManual.value = false
    ytVisible.value = true
    confirmed = true
    sendSession(old)
    sendSession(A())
    startMonitor()
    const p = A().player
    // Titre resté en lecture muette (finishWarm) : le ramener au début avant de rendre le son, sinon l'attaque est mangée.
    // À peine parti (0,12 s), il continue : ce retour coûte 0,1 à 0,25 s (mesuré le 24/12/2026).
    try { if (Math.abs(start - startAt) > 0.5 || (w.live && p.getCurrentTime() - start > 0.12)) p.seekTo(start, true) } catch {}
    if (fade && oldP) crossfade(oldP, p)
    else {
      try { oldP?.mute(); old.previous ? oldP?.pauseVideo() : oldP?.stopVideo() } catch {}
      try { p.setVolume(vol); p.unMute(); p.playVideo() } catch {}
    }
    // Pendant le fondu le volume part de 0 : on vérifie le son une fois le fondu fini.
    const request = loadId
    setTimeout(() => { if (request === loadId) checkSound() }, fade ? FADE_MS + 40 : 0)
    return
  }
  if (rl.warm?.id === videoId && rl.warm.state === 'loading' && rl.player) {
    // Le relais est encore dans la pub de ce titre : on le reprend tel quel, sans recommencer la pub.
    logEvent('reprise ' + videoId + ' (pas encore prêt)')
    ++loadId
    const old = A()
    const oldP = old.player
    const w = rl.warm
    clearTimeout(w.timer)
    rl.warm = null
    clearProbe()
    cur = rl.i
    markFrames()
    checkExtension()
    setWarmSig()
    try { oldP?.mute(); oldP?.stopVideo() } catch {}
    mediaTrack = opts.track
    expected = videoId
    expectedDur = trackDuration || 0
    startAt = w.start || 0
    confirmed = false
    userPaused = false
    rerolls = 0
    ytContent.value = false
    ytManual.value = false
    ytNeedsTap.value = false
    ytVisible.value = true
    adSince = 0
    ytAd.value = false
    if (A().extAd) setAd(true)
    sendSession(old)
    sendSession(A())
    askForAudio(A())
    startMonitor()
    try { silence(A().player); A().player.playVideo() } catch {}
    checkTap(A().player, videoId)
    return
  }
  logEvent('charge ' + videoId + (rl.warm ? ' (relais : ' + rl.warm.id + ' ' + rl.warm.state + ')' : ' (rien de préparé)'))
  const request = ++loadId
  mediaTrack = opts.track
  ytContent.value = false
  ytManual.value = false
  let p
  try { p = await ensurePlayer(A(), videoId) } catch (e) {
    if (request === loadId) handlers.error?.(Number(e.message) || (e.message === 'api' ? 'api' : 'timeout'))
    return
  }
  if (request !== loadId) return
  expected = videoId
  if (mobile) checkExtension()
  sendSession(A())
  expectedDur = trackDuration || 0
  startAt = start
  confirmed = false
  userPaused = false
  rerolls = 0
  ytAd.value = false
  adSince = 0
  ytNeedsTap.value = false
  ytVisible.value = true
  // Muet au départ : si une pub passe avant qu'on la repère, on ne l'entend pas.
  startMonitor()
  try { startMutedVideo(p, videoId, start) }
  catch { if (request === loadId) handlers.error?.(5); return }
  askForAudio(A())
  checkTap(p, videoId)
}

// Après suspension, Safari peut rendre la page sans le cadre du lecteur.
// Ne jamais relancer un titre mis volontairement en pause.
export function recoverPlayer(manual = false) {
  if (!expected || document.hidden || (!manual && userPaused)) return false
  let lost = false
  try { lost = P()?.getIframe?.()?.isConnected === false } catch { lost = true }
  if (lost) {
    handlers.error?.('timeout')
    return true
  }
  if (!manual && !ytAd.value) {
    lastMove = Date.now()
    stuck = 0
    ensureMonitor()
  }
  return false
}
export function ytPlay() {
  if (recoverPlayer(true)) return
  if (!ytAd.value) enableSound()
  else { userPaused = false; ensureMonitor(); P()?.playVideo?.() }
}
export const ytPause = () => { finishFade(); userPaused = true; ytNeedsTap.value = false; P()?.pauseVideo?.() }
// Avancer dans le titre : YouTube recharge un instant. Ce n'est pas une pub : on ne coupe pas le son.
let seekAt = 0
export const ytSeek = (s) => { seekAt = Date.now(); prevA = null; stuck = 0; adTicks = 0; P()?.seekTo?.(s, true) }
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
export function ytStop(rebuild = false) {
  clearPip()
  finishFade()
  ++loadId
  clearTimeout(soundTimer)
  clearInterval(monitorTimer)
  monitorTimer = null
  expected = null
  confirmed = false
  mediaTrack = null
  userPaused = true
  ytVisible.value = false
  ytContent.value = false
  ytManual.value = false
  ytNeedsTap.value = false
  ytAd.value = false
  A().extAd = false
  A().extEndAt = 0
  sendSession(A())
  try { P()?.mute?.(); P()?.stopVideo?.() } catch {}
  if (rebuild && A().frame) resetPlayer(A())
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
    const show = live && !pipPrompt.value && !ytAd.value && (ytManual.value || (ytContent.value && ytShowVideo()))
    const docked = show && el?.isConnected
    const unlock = live && ((ytNeedsTap.value && ytUnlock.value) || pipPrompt.value) && !ytAd.value && !ytManual.value
    const card = show && !docked && ytManual.value
    host.classList.toggle('unlock', unlock)
    const needed = live || warmSig.value.some(w => w.state === 'loading')
    host.classList.toggle('on', needed)
    host.classList.toggle('docked', !!docked)
    host.classList.toggle('tap', !!card)
    host.classList.toggle('ghost', needed && !docked && !card && !unlock)
    if (docked) {
      const r = el.getBoundingClientRect()
      Object.assign(host.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
    } else host.style.left = host.style.top = host.style.width = host.style.height = ''
    // Seule la vidéo calée sur la pochette suit les animations de l'interface.
    if (docked && !document.hidden) raf = requestAnimationFrame(tick)
  }
  tick()
}
warmSig.subscribe(() => host && follow())
ytSlot.subscribe(() => host && follow())
ytUnlock.subscribe(() => host && follow())
pipPrompt.subscribe(() => host && follow())
ytNeedsTap.subscribe((v) => {
  if (!v) { ytUnlock.value = false; ytRetryTap.value = false }
  if (host) { follow(); sendSession(A()) }
})
ytAd.subscribe(() => host && follow())
settings.subscribe(() => { if (host) { follow(); sendSession(A()) } })
ytVisible.subscribe((v) => { if (v) ensureHost(); if (host) follow() })
function refreshMonitor() {
  if (!monitorTimer) return
  clearInterval(monitorTimer)
  monitorTimer = null
  ensureMonitor()
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && mobile) {
    readSoundChoice()
    if (expected && confirmed && canRestoreSound() && (!ytContent.value || P()?.isMuted?.())) checkSound()
  }
  if (host && ytSlot.value) follow()
  if (energySaver.value && ytContent.value) refreshMonitor()
})
energySaver.subscribe(() => {
  refreshMonitor()
  if (host) { follow(); sendSession(A()) }
})
for (const setting of [boost, boostDb, profile, customMix, backgroundAudio, ytMix]) {
  setting.subscribe(() => { if (host) sendGain(A()) })
}
ytContent.subscribe(ready => {
  if (ready && mobile) sendSession(A())
  else if (host) sendGain(A())
  if (energySaver.value) refreshMonitor()
  if (host) follow()
})
ytManual.subscribe(() => host && follow())

// ---- Recherche du clip correspondant à un titre ----
// Version de la façon de choisir un résultat de recherche.
const MATCH_V = 2
// Ce qui trahit une autre version que l'originale : live, reprise, remix, accéléré… et les fausses
// « exclus » ou versions IA que des fans publient au nom de l'artiste.
const BAD = /\b(live|cover|reprise|karaok\w*|remix|sped ?up|slowed|reverb|nightcore|reaction|tutorial|instrumental|8d|lyrics? video|fan ?made|type beat|exclu\w*|in[eé]dits?|unreleased|leak\w*|snippet|mashup|ai|ia)\b/i
// Sur la chaîne de l'artiste, « Lyrics Video », « Exclu » ou « Inédit » annoncent la vraie version, pas une copie de fan :
// « Le Crime - Corsaire (Lyrics Video) » était écarté, et le titre restait en extrait (27/12/2026).
const OK_OFFICIAL = /\b(lyrics? video|exclu\w*|in[eé]dits?)\b/gi
const TWISTED = /\b(edits?|parod\w*|speed|ralenti|accéléré)\b/i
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

async function api(path, params, timeout = 10000) {
  if (path === 'search' && searchesOut()) throw new Error('Plus de recherches YouTube aujourd’hui (retour à 9 h)')
  const key = ytKey()
  const u = new URL('https://www.googleapis.com/youtube/v3/' + path)
  Object.entries({ ...params, key }).forEach(([k, v]) => u.searchParams.set(k, v))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  let err
  try {
    const r = await fetch(u, { signal: controller.signal })
    if (r.ok) {
      if (key === ytKey()) spend(path)
      return await r.json()
    }
    err = await r.json().catch(() => ({}))
  } catch (e) {
    if (controller.signal.aborted) throw Object.assign(new Error('YouTube ne répond pas à la recherche'), { again: true })
    if (e instanceof TypeError) e.again = true
    throw e
  } finally { clearTimeout(timer) }
  // Limite « par minute » : elle passe toute seule. La prendre pour celle du jour coupait les recherches jusqu'au lendemain.
  const text = JSON.stringify(err?.error || '')
  if (/per ?minute/i.test(text) && !/per ?day/i.test(text)) throw new Error('YouTube demande une petite pause : réessaie dans une minute')
  const quota = err?.error?.errors?.[0]?.reason === 'quotaExceeded' || /quota exceeded/i.test(err?.error?.message || '')
  if (quota) { if (key === ytKey()) markOut(); throw new Error('Plus de recherches YouTube aujourd’hui (retour à 9 h)') }
  // Clé refusée : on dit pourquoi, pour pouvoir la réparer.
  const reason = err?.error?.errors?.[0]?.reason || ''
  const msg = err?.error?.message || ''
  if (/referer|referrer/i.test(reason + msg)) throw new Error('Clé YouTube refusée pour ' + location.origin + '/* dans Google Cloud')
  if (/accessNotConfigured|has not been used|disabled/i.test(reason + msg)) throw new Error('Clé YouTube refusée : active « YouTube Data API v3 » dans Google Cloud (Bibliothèque)')
  if (/keyInvalid|API key not valid/i.test(reason + msg)) throw new Error('Clé YouTube invalide : vérifie qu’elle est bien copiée en entier dans Réglages')
  if (/ACCESS_DENIED/.test(JSON.stringify(err || {}))) throw new Error('Google n’a pas reçu la clé YouTube. Ce navigateur la bloque peut-être : essaie Boum dans Chrome ou Safari')
  throw Object.assign(new Error('Recherche YouTube impossible'), { again: true })
}

// Durée, contenu sous licence et pays bloqués de quelques vidéos (1 unité de quota).
async function details(ids, timeout) {
  const params = { part: 'snippet,contentDetails,status', id: ids.join(',') }
  if (mobile) params.fields = 'items(id,snippet(title,channelTitle),contentDetails(duration,licensedContent,regionRestriction),status(embeddable,privacyStatus))'
  const r = await api('videos', params, timeout)
  const out = {}
  for (const v of r.items || []) {
    const rr = v.contentDetails?.regionRestriction
    out[v.id] = {
      id: v.id, title: v.snippet?.title || '', channel: v.snippet?.channelTitle || '',
      dur: isoSec(v.contentDetails?.duration), licensed: !!v.contentDetails?.licensedContent,
      blocked: v.status?.embeddable === false || v.status?.privacyStatus === 'private' || !!(rr && (rr.blocked?.includes('FR') || (rr.allowed && !rr.allowed.includes('FR'))))
    }
  }
  return out
}

const channelName = (c) => norm(c.replace(/ - Topic$/, '').replace(/\s*vevo$/i, ''))
const isOfficial = (channel, artist) => { const ch = channelName(channel); return !!artist && (ch === artist || ch.replace(/ /g, '') === artist.replace(/ /g, '') || ch === artist + ' officiel' || ch === artist + ' official') }
// Note d'une vidéo pour un titre : la version studio officielle gagne, les fausses versions perdent.
function rate(c, t, i = 0) {
  const want = norm(t.title), artist = norm(String(t.artist || '').split(',')[0])
  const vt = norm(c.title)
  const topic = / - Topic$/.test(c.channel)
  const ch = channelName(c.channel)
  const official = isOfficial(c.channel, artist)
  const bad = (title) => !BAD.test(`${t.title} ${t.version || ''}`) && BAD.test(title), plain = String(c.title).replace(OK_OFFICIAL, ' ')
  const fake = bad(official ? plain : c.title) || (!official && FAN_CH.test(c.channel))
  const exp = t.duration || 0
  const gap = exp && c.dur ? Math.abs(c.dur - exp) : null
  let s = -i * 2
  // Le titre doit s'y retrouver (tous ses mots, ou presque) : sinon c'est un autre morceau.
  // norm() coupe tout après « feat » : « Artiste ft. X - Titre » perdait son titre, on le relit en entier.
  // « TopBoy » vaut « Top Boy » : le clip officiel était refusé, et le titre restait en extrait.
  const whole = norm(String(c.title).replace(/\b(feat|ft|featuring)\b\.?/gi, ' '))
  const words = want.split(' ').filter(Boolean), have = new Set((vt + ' ' + whole).split(' '))
  // « Noooo » vaut « Nooo ».
  const calm = (x) => x.replace(/([a-z])\1{2,}/g, '$1$1')
  const joined = want.replace(/ /g, '')
  const titleOk = !!want && (vt.includes(want) || whole.includes(want) || (joined.length >= 5 && whole.replace(/ /g, '').includes(joined)) || words.filter((w) => have.has(w)).length >= Math.max(1, Math.ceil(words.length * 0.8)) ||
    (calm(want) !== want && calm(whole).includes(calm(want))))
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
  // Un autre artiste a le même titre (« Corsaire » de Kevni) : ni son nom ni la durée ne correspondent.
  const tight = artist.replace(/ /g, ''), byArtist = !tight || (whole + ' ' + ch).replace(/ /g, '').includes(tight)
  const other = !byArtist && gap != null && gap > 15
  // Paroles mises en ligne par quelqu'un : le bon titre, le bon artiste et la même durée.
  const lyrics = fake && byArtist && gap != null && gap <= 3 && !bad(plain) && !TWISTED.test(c.title + ' ' + c.channel)
  return { ...c, s, fake, official, titleOk, durOk: gap != null && gap <= 3, gap, short: tooShort(c.dur, exp), other, lyrics }
}
const usable = (c) => !c.fake && !c.blocked && c.titleOk && !c.short && !c.other
// Aucune vraie version : une vidéo de paroles vaut mieux qu'un extrait de 30 s.
const spare = (c) => c.lyrics && !c.blocked && c.titleOk && !c.short

// Vidéo bien plus courte que le titre : un extrait mis en ligne par quelqu'un. Boum la prenait pour une pub : 37 s
// sans son, et le prochain titre jamais préparé (« Cœur brisé », 44 s au lieu de 168, journal réel du 24/12/2026).
function tooShort(dur, exp) { return dur > 0 && exp > 90 && dur < Math.max(75, exp * 0.55) }
// Une vidéo déjà choisie semble trop courte : demander sa vraie durée (1 unité, une seule fois), car une pub courte
// donne la même mesure. player.js écarte alors la vidéo et en cherche une autre.
const lengths = new Map()
export const wrongVideo = signal(null)
function checkLength(id, want, x) {
  if (x.sig.length !== 1 || x.sig[0] !== 'dur' || x.vid !== id || !want || lengths.has(id) || !ytKey()) return
  lengths.set(id, 0)
  details([id], 4000).then((r) => {
    const dur = r[id]?.dur || 0
    lengths.set(id, dur)
    if (!tooShort(dur, want)) return
    logEvent('vidéo trop courte ' + id + ' (' + dur + ' s au lieu de ' + Math.round(want) + ')')
    wrongVideo.value = { id }
  }, () => setTimeout(() => lengths.delete(id), 30000)) // réseau coupé : pas un nouvel essai à chaque mesure
}
// Écarter cette vidéo pour ce titre. Un choix fait à la main n'est jamais remis en cause.
export function dropShort(t, id) {
  const s = tracks.value[t.id] || t
  if (t.src !== 'deezer' || knownVideo(t) !== id || pickedVideo(t) || s.ytPick || t.ytPick || !tooShort(lengths.get(id), t.duration)) return false
  reportBadVersion(t)
  quickFinds.delete(t.id)
  return true
}
export function forgetWarm(id) { const sl = warmOf(id); if (sl) stopWarm(sl) }

// Les vidéos candidates pour un titre, de la meilleure à la moins bonne (recherche : 100 unités).
export async function searchVideos(t, fast = false) {
  if (!ytKey()) throw new Error('Ajoute ta clé YouTube dans Réglages')
  const artist = String(t.artist || '').split(',')[0]
  const list = await searchWith(t, `${artist} ${t.title}`, fast)
  if (list.some(usable) || searchesOut()) return list
  // YouTube répond parfois « aucun résultat » à « artiste titre » alors que la vidéo existe : « Ninho Putana » en
  // donne 0, « Ninho Putana clip officiel » 10 (vu le 24/12/2026). D'abord la chaîne de l'artiste, qui ne coûte
  // presque rien, puis deux autres formulations, uniquement si YouTube n'a rien répondu du tout.
  const own = await channelVideos(t).catch(() => [])
  // Seulement des extraits trop courts : les autres formulations trouvent souvent le vrai titre.
  if (own.length || (list.length && !list.some((c) => c.short && c.titleOk && !c.fake))) return [...own, ...list.filter((c) => !own.some((o) => o.id === c.id))]
  for (const q of [`${artist} ${t.title} clip officiel`, `${t.title} - ${artist} audio`]) {
    const more = searchesOut() ? [] : await searchWith(t, q, fast)
    if (more.length) return more
  }
  return list
}

// Le titre cherché sur la chaîne officielle de l'artiste, repérée grâce à ses vidéos déjà connues de Boum.
// 1 unité de quota par page de 50 vidéos, au lieu de 100 par recherche. Les pages lues sont gardées jusqu'à la fermeture.
const uploads = new Map()
const artistChannels = new Map()
const leadOf = (x) => norm(String(x.artist || '').split(',')[0])
function channelsOf(t) {
  const artist = leadOf(t)
  if (artistChannels.has(artist)) return artistChannels.get(artist) // demande en cours ou finie, partagée
  const ids = [...new Set(Object.values(tracks.value).filter((x) => x.src === 'deezer' && x.id !== t.id && leadOf(x) === artist).map(knownVideo).filter(Boolean))].slice(0, 25)
  if (!artist || !ids.length) return []
  const found = api('videos', { part: 'snippet', id: ids.join(','), fields: 'items(snippet(channelId,channelTitle))' }, 4000)
    .then((r) => [...new Set((r.items || []).filter((v) => isOfficial(v.snippet?.channelTitle || '', artist)).map((v) => v.snippet.channelId))].slice(0, 2))
  artistChannels.set(artist, found)
  // Rien trouvé ou réseau coupé : on redemandera, avec les vidéos connues entre-temps.
  found.then((l) => { if (!l.length) artistChannels.delete(artist) }, () => artistChannels.delete(artist))
  return found
}
function nextUploads(id, c) {
  return c.busy ||= api('playlistItems', { part: 'snippet', maxResults: '50', playlistId: 'UU' + id.slice(2), ...(c.page && { pageToken: c.page }), fields: 'nextPageToken,items(snippet(title,videoOwnerChannelTitle,resourceId/videoId))' }, 4000)
    .then((r) => {
      c.pages++
      c.page = r.nextPageToken || null
      c.items.push(...(r.items || []).map((v) => ({ id: v.snippet?.resourceId?.videoId, title: v.snippet?.title || '', channel: v.snippet?.videoOwnerChannelTitle || '' })).filter((v) => v.id))
    }).catch((e) => { c.page = null; throw e }).finally(() => { c.busy = null })
}
async function channelVideos(t) {
  const artist = leadOf(t), want = norm(t.title)
  if (!artist || !want) return []
  for (const id of await channelsOf(t)) {
    const c = uploads.get(id) || { items: [], page: '', pages: 0 }
    uploads.set(id, c)
    for (;;) {
      const hits = c.items.map((v) => rate(v, t)).filter(usable).slice(0, 10)
      if (hits.length) {
        const det = await details(hits.map((v) => v.id), 4000)
        // Ici, pas d'autres résultats à comparer : le nom doit être exactement celui du titre, ou la durée correspondre.
        const good = hits.map((v) => det[v.id] && rate(det[v.id], t)).filter((v) => v && usable(v) &&
          ([want, artist + ' ' + want].includes(norm(v.title)) || (v.gap != null && v.gap <= 6)))
        if (good.length) return good.sort((a, b) => b.s - a.s)
      }
      if (c.page == null || c.pages >= 6) break
      try { await nextUploads(id, c) } catch { break } // une chaîne sans liste : essayer l'autre
    }
  }
  return []
}

// Ordinateur : trouver un titre jamais lancé dès le survol, sans dépenser de recherche. Au clic, la recherche coûtait
// 0,5 à 0,8 s de plus (journal réel du 24/12/2026). Seulement la version officielle de la même durée que le titre :
// un clip avec une longue intro laisse la place à la recherche normale.
const quickFinds = new Map()
// Téléphone : seulement pour le prochain titre (phone), afin de garder les 100 recherches du jour pour les titres touchés.
export function quickFind(t, phone = false) {
  if ((mobile && !phone) || t?.src !== 'deezer' || !t.duration || !ytKey() || searchesOut() || !navigator.onLine) return Promise.resolve(null)
  const known = knownVideo(t)
  if (known) return Promise.resolve(known)
  if (!quickFinds.has(t.id)) {
    // Trouvée par la famille, ou sur la chaîne de l'artiste. Les deux en même temps.
    const family = Promise.race([sharedFind(t), new Promise((resolve) => setTimeout(() => resolve(null), 1500))])
    quickFinds.set(t.id, Promise.all([channelVideos(t).catch(() => []), family]).then(([l]) => {
      const bad = new Set(String((tracks.value[t.id] || t).ytBad || '').split(','))
      const best = l.find((v) => v.durOk && !bad.has(v.id)), now = knownVideo(t)
      if (now || !best) return now
      remember(t, { yt: best.id, ytv: MATCH_V })
      shareVideo(t.id, { yt: best.id, ytAlt: '' })
      return best.id
    }).catch(() => null))
  }
  return quickFinds.get(t.id)
}
async function searchWith(t, q, fast) {
  const params = { part: 'snippet', type: 'video', maxResults: '10', q, videoEmbeddable: 'true', regionCode: 'FR' }
  if (mobile) params.fields = 'items(id/videoId,snippet(title,channelTitle,liveBroadcastContent))'
  const r = await api('search', params, mobile ? 6000 : undefined)
  const items = (r.items || []).filter((it) => it.id?.videoId)
  if (!items.length) return []
  // Une seule version studio au nom exact sur la chaîne Topic de
  // l’artiste, déjà filtrée par pays et intégrable. En cas d’ambiguïté
  // garder la comparaison des durées et des licences.
  if (fast && !t.version && t.artist && t.title) {
    const candidates = items.map((it, i) => rate({ id: it.id.videoId, title: unesc(it.snippet.title), channel: unesc(it.snippet.channelTitle) }, t, i))
    const exact = candidates.filter((c, i) => usable(c) && items[i].snippet.liveBroadcastContent === 'none' &&
      norm(c.channel) === norm(t.artist + ' - Topic') && norm(c.title) === norm(t.title))
    if (exact.length === 1 && candidates[0] === exact[0]) return candidates
  }
  let det = {}
  try { det = await details(items.map((it) => it.id.videoId), mobile ? 1500 : undefined) } catch {}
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
  const replacement = replacements.get(t.id)
  if (replacement && replacement.old === (valid(fam) ? fam : own) && valid(replacement.id)) return replacement.id
  if (valid(fam)) return fam
  // Les anciens liens et ceux des playlists partagées sont utilisables
  // même sans clé. Une entrée négative locale ne doit jamais les masquer.
  return own
}

// Un refus d’intégration peut dépendre de l’appareil. Ne pas supprimer
// un choix manuel ou un lien familial à cause d’une erreur de lecture.
const replacements = new Map()
const failedLookups = new Map()
export async function replacementVideo(t, failedId, search = true) {
  const saved = tracks.value[t.id] || t
  if (t.src !== 'deezer' || pickedVideo(t) || saved.ytPick || t.ytPick) return null
  const exclude = new Set([failedId, ...String(saved.ytBad || '').split(',')])
  const choices = [saved.yt, t.yt, famVideos.value[t.id], ...String(saved.ytAlt || t.ytAlt || '').split(',')]
  const cached = choices.find((v) => v && v !== '-' && !exclude.has(v))
  if (cached) return cached
  const key = missKey(t)
  if (!search || !ytKey() || searchesOut() || failedLookups.get(key) > Date.now()) return null
  failedLookups.set(key, Date.now() + 30 * 60e3)
  const list = await searchVideos(t)
  return list.find((v) => usable(v) && !exclude.has(v.id))?.id || null
}

export function rememberReplacement(t, old, id) {
  replacements.set(t.id, { old, id })
}

// Choix fait à la main (menu « Changer de version ») : on ne le remet plus jamais en cause.
export function pickVideo(t, id) {
  remember(t, { yt: id, ytPick: 1, ytv: MATCH_V })
  setSetting('ytPicks', { ...(settings.value.ytPicks || {}), [t.id]: id })
  shareVideo(t.id, { yt: id, ytAlt: '' })
}

// Les anciens « - » synchronisés n'ont pas de date et ne prouvent rien
// sur la disponibilité actuelle. Limiter seulement les échecs récents.
const misses = new Map()
const missKey = (t) => quotaKey() + ':' + t.id
export const recentMiss = (t) => (misses.get(missKey(t)) || 0) > Date.now()
export const forgetMiss = (t) => { misses.delete(missKey(t)); failedLookups.delete(missKey(t)) }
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
  if (!ytKey()) await waitFamily(6000)
  const saved = tracks.value[t.id] || {}
  // Vérifier le document commun même si le premier instantané n'est pas
  // encore arrivé, si une recherche a échoué hier ou si le quota est épuisé.
  // Sur téléphone, ne pas bloquer toute la lecture sur une reconnexion
  // Firestore. Une réponse familiale tardive reste prioritaire.
  // Ordinateur : le survol a déjà pu la demander (quickFind), avec la chaîne de l'artiste.
  const begun = !mobile && quickFinds.get(t.id)
  const shared = begun || sharedFind(t)
  let timer
  const canSearch = ytKey() && !searchesOut() && !recentMiss(t)
  // Le catalogue familial est suivi en direct (famVideos) : cette relecture n'apporte presque jamais rien.
  const sh = await (canSearch ? Promise.race([shared, new Promise(resolve => {
    timer = setTimeout(() => resolve(null), mobile ? (catalogLive() ? 300 : 1500) : begun ? 400 : 200)
  })]).finally(() => clearTimeout(timer)) : shared)
  if (sh || knownVideo(t)) return sh || knownVideo(t)
  if (!ytKey() || searchesOut() || recentMiss(t)) return null
  // On garde aussi les bonnes versions suivantes : « Mauvaise version » passe à la suivante sans
  // nouvelle recherche. Les versions signalées ne sont plus jamais reprises.
  const bad = new Set(String(saved.ytBad || t.ytBad || '').split(',').filter(Boolean))
  // Réseau faible ou YouTube muet : un second essai avant l'extrait. Une clé refusée ou un quota épuisé ne se réessaie pas.
  const found = (await searchVideos(t, true).catch(async (e) => {
    if (!e?.again || !navigator.onLine) throw e
    logEvent('recherche ratée, second essai')
    await new Promise((resolve) => setTimeout(resolve, 700))
    return searchVideos(t, true)
  })).filter((c) => !bad.has(c.id))
  const list = found.some(usable) ? found.filter(usable) : found.filter(spare)
  const fresh = knownVideo(t)
  if (fresh) return fresh
  const best = list[0]
  const alt = list.slice(1, 5).map((c) => c.id).join(',') || undefined
  if (!best) {
    misses.set(missKey(t), Date.now() + 30 * 60e3)
    logEvent('introuvable ' + t.artist + ' - ' + t.title)
    return null
  }
  remember(t, { yt: best.id, ytv: MATCH_V, ytAlt: alt })
  shareVideo(t.id, { yt: best.id, ytAlt: alt || '' })
  return best.id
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

// Annule le dernier « Mauvaise version » : la vidéo écartée redevient celle du titre (pour la famille aussi).
export function undoBadVersion(t) {
  const s = tracks.value[t.id] || t
  const bad = String(s.ytBad || '').split(',').filter(Boolean)
  const back = bad.pop()
  if (!back) return null
  const alts = [...new Set([knownVideo(t), ...String(s.ytAlt || '').split(',')].filter((x) => x && x !== '-' && x !== back))].join(',')
  remember(t, { yt: back, ytv: MATCH_V, ytPick: undefined, ytBad: bad.join(',') || undefined, ytAlt: alts || undefined })
  shareVideo(t.id, { yt: back, ytAlt: alts })
  return back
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
