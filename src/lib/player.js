import { signal, computed } from '@preact/signals'
import { offline, localIndex, getBlob, logPlay, upsertTrack, settings, tracks, setSetting } from './store.js'
import { db } from './db.js'
import { keyOf, shuffleArr, debounce, isIOS } from './util.js'
import * as deezer from './sources/deezer.js'
import * as audius from './sources/audius.js'
import * as jamendo from './sources/jamendo.js'
import * as archive from './sources/archive.js'
import * as yt from './youtube.js'
import { startAmbient, stopAmbient, ambientState } from './ambient.js'
import { gaps, knownGaps, introEnd } from './sources/segments.js'
import { toast } from '../components/toast.js'

/*
  Moteur de lecture. Pour chaque titre, on choisit la meilleure source :
    1. fichier sur l'appareil (importé ou téléchargé) → complet, hors connexion, écran verrouillé
    2. même titre présent dans tes fichiers → idem
    3. Audius, Jamendo, Internet Archive → complet en streaming (musique libre)
    4. YouTube intégré → complet (lecteur invisible, pubs masquées, app au premier plan)
    5. extrait de 30 s
*/

export const queue = signal([])
export const qi = signal(-1)
export const current = computed(() => queue.value[qi.value] || null)
export const playing = signal(false)
export const pos = signal(0)
export const dur = signal(0)
export const loading = signal(false)
export const mode = signal(null) // 'file' | 'stream' | 'yt' | 'preview'
export const shuffleOn = signal(false)
export const repeat = signal('off') // off | all | one
export const volume = signal(1)
export const nowOpen = signal(false)
export const upNext = computed(() => queue.value.slice(qi.value + 1))

const audio = new Audio()
audio.preload = 'auto'
audio.setAttribute('playsinline', '')
audio.setAttribute('webkit-playsinline', '')
let engine = 'audio'
let objectUrl = null
let loadToken = 0
let listened = 0
let lastT = 0
let origOrder = null
let posTimer = null

const MODE_LABEL = { file: 'Sur l’appareil', yt: 'Lecture intégrale', preview: 'Extrait 30 s' }
const SRC_NAME = { audius: 'Audius', jamendo: 'Jamendo', archive: 'Internet Archive' }
export const modeLabel = computed(() => (mode.value === 'stream' ? (SRC_NAME[current.value?.src] || 'Streaming') + ' · complet' : MODE_LABEL[mode.value] || ''))
// Sources qui donnent directement le fichier audio complet (pas de YouTube, donc pas de pub).
const DIRECT = ['local', 'audius', 'jamendo', 'archive']

// ---------- Masquage des pubs YouTube ----------
// Pendant une pub (son coupé et vidéo cachée par youtube.js), on joue l'extrait du
// morceau sur notre propre lecteur audio, avec un fondu, puis on rend la main au
// morceau complet. Sans extrait : une nappe d'ambiance générée.
let cover = false
let fadeTimer = null

function fadeAudio(to, ms) {
  clearInterval(fadeTimer)
  return new Promise((done) => {
    const from = audio.volume
    const steps = Math.max(1, Math.round(ms / 50))
    let i = 0
    fadeTimer = setInterval(() => {
      i++
      audio.volume = Math.max(0, Math.min(1, from + (to - from) * (i / steps)))
      if (i >= steps) { clearInterval(fadeTimer); done() }
    }, 50)
  })
}

async function coverStart() {
  const t = current.value
  if (!t || cover) return
  cover = true
  let url = null
  try { url = t.src === 'deezer' ? await deezer.freshPreview(t.id) : t.preview } catch {}
  if (!cover || engine !== 'yt') return
  if (url) {
    audio.loop = false // une seule fois : ensuite la nappe d'ambiance (pas le refrain en boucle)
    audio.volume = 0
    audio.src = url
    try {
      await audio.play()
      fadeAudio(volume.value, 700)
      return
    } catch {}
  }
  startAmbient(volume.value)
}

function coverStop(hard = false) {
  if (!cover && !hard) return
  cover = false
  stopAmbient()
  const end = () => {
    if (cover) return
    audio.pause()
    audio.loop = false
    if (engine === 'yt') audio.removeAttribute('src')
    audio.volume = volume.value
  }
  if (hard || audio.paused) { clearInterval(fadeTimer); end() } else fadeAudio(0, 900).then(end)
}

// ---------- Historique ----------
function flushListen() {
  const t = current.value
  if (t && listened > 0) {
    const need = mode.value === 'preview' ? 10 : Math.min(30, (dur.value || 60) * 0.5)
    if (listened >= need) {
      logPlay(t, listened * 1000, mode.value)
      if (!t.genre && t.albumId?.startsWith('dz:')) deezer.albumGenre(t.albumId).then((g) => g && upsertTrack({ ...tracks.value[t.id], genre: g }))
    }
  }
  listened = 0
}

function tickListen(t) {
  const d = t - lastT
  if (playing.value && d > 0 && d < 2) listened += d
  lastT = t
}

// ---------- Résolution de la source ----------
async function resolve(t) {
  if (offline.value.has(t.id)) {
    const b = await getBlob(t.id)
    if (b) return { kind: 'audio', url: URL.createObjectURL(b), mode: 'file', blob: true }
  }
  if (t.src !== 'local') {
    const loc = localIndex.value.get(keyOf(t))
    if (loc && offline.value.has(loc.id)) {
      const b = await getBlob(loc.id)
      if (b) return { kind: 'audio', url: URL.createObjectURL(b), mode: 'file', blob: true }
    }
  }
  if (t.src === 'local') throw new Error('Ce fichier est sur un autre appareil')
  if (!navigator.onLine) throw new Error('Hors connexion : ce titre n’est pas téléchargé')
  if (t.src === 'audius') return { kind: 'audio', url: audius.streamUrl(t.id), mode: 'stream' }
  if (t.src === 'jamendo') return { kind: 'audio', url: jamendo.streamUrl(t.id), mode: 'stream' }
  if (t.src === 'archive') return { kind: 'audio', url: archive.streamUrl(t.id), mode: 'stream' }
  if (t.src === 'youtube') return { kind: 'yt', id: t.yt, mode: 'yt' }
  if (yt.ytEnabled()) {
    try {
      const id = await yt.findVideo(t)
      if (id) return { kind: 'yt', id, mode: 'yt' }
    } catch (e) { toast(e.message + ' · extrait à la place') }
  }
  let url = t.preview
  if (t.src === 'deezer') url = await deezer.freshPreview(t.id).catch(() => t.preview)
  if (!url) throw new Error('Aucune source disponible pour ce titre')
  return { kind: 'audio', url, mode: 'preview' }
}

async function load(autoplay = true, start = 0, opts = {}) {
  const t = current.value
  const token = ++loadToken
  endPending()
  stale = true // le temps de trouver la source, l'ancien titre peut encore jouer : on ne le compte plus
  flushListen()
  coverStop(true)
  curGaps.value = []
  curVideo.value = null
  if (!t) { stale = false; stopAll(); return }
  upsertTrack(t)
  loading.value = true
  pos.value = start
  dur.value = t.duration || 0
  updateMediaSession(t)
  let src
  try {
    src = await resolve(t)
  } catch (e) {
    if (token !== loadToken) return
    stale = false
    loading.value = false
    toast(e.message)
    if (queue.value.length > 1 && qi.value < queue.value.length - 1) setTimeout(() => next(true), 600)
    else playing.value = false
    return
  }
  if (token !== loadToken) { if (src.blob) URL.revokeObjectURL(src.url); return }
  stale = false
  mode.value = src.mode
  lastT = start
  if (src.kind === 'yt') {
    curVideo.value = src.id
    const g = knownGaps(src.id)
    if (g) curGaps.value = g
    else gaps(src.id).then((x) => { if (curVideo.value === src.id) curGaps.value = x })
    // Intro parlée du clip : on démarre directement sur la musique.
    if (!start && g && skipIntros()) start = introEnd(g)
    if (engine === 'audio' && opts.fade && !audio.paused && audio.getAttribute('src')) {
      const old = audio
      fadeAudio(0, 600).then(() => { if (engine === 'yt' && !cover) { old.pause(); old.removeAttribute('src'); old.volume = volume.value } })
    } else {
      audio.pause()
      audio.removeAttribute('src')
    }
    engine = 'yt'
    yt.ytLoad(src.id, start, t.duration, { fade: !!opts.fade })
    if (!autoplay) setTimeout(() => yt.ytPause(), 400)
  } else {
    if (engine === 'yt') yt.ytStop()
    engine = 'audio'
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = src.blob ? src.url : null
    audio.volume = volume.value
    audio.src = src.url
    if (start) audio.currentTime = start
    if (autoplay) {
      try { await audio.play() } catch (e) {
        if (e.name === 'NotAllowedError') { playing.value = false; loading.value = false }
        else if (e.name !== 'AbortError') { loading.value = false; toast('Lecture impossible'); }
      }
    } else loading.value = false
  }
  persist()
  schedulePrep()
}

function stopAll() {
  endPending()
  coverStop(true)
  audio.pause()
  audio.removeAttribute('src')
  yt.ytStop(true)
  playing.value = false
  mode.value = null
}

// ---------- Événements audio ----------
audio.addEventListener('playing', () => { playing.value = true; loading.value = false })
audio.addEventListener('pause', () => { if (engine === 'audio') playing.value = false })
audio.addEventListener('waiting', () => { if (engine === 'audio') loading.value = true })
audio.addEventListener('canplay', () => { loading.value = false })
audio.addEventListener('timeupdate', () => {
  if (engine !== 'audio' || pending || stale) return
  pos.value = audio.currentTime
  tickListen(audio.currentTime)
  positionState()
})
audio.addEventListener('durationchange', () => { if (engine === 'audio' && isFinite(audio.duration)) dur.value = audio.duration })
audio.addEventListener('ended', () => { if (engine === 'audio' && !cover) trackEnded() })
// Pub plus longue que l'extrait : fondu de l'extrait vers la nappe d'ambiance.
audio.addEventListener('timeupdate', () => {
  if (!cover || engine !== 'yt' || ambientState() || !isFinite(audio.duration)) return
  if (audio.currentTime > audio.duration - 2) { startAmbient(volume.value); fadeAudio(0, 1600) }
})
audio.addEventListener('ended', () => { if (cover && engine === 'yt' && !ambientState()) startAmbient(volume.value) })
audio.addEventListener('error', () => {
  if (engine !== 'audio' || !audio.getAttribute('src')) return
  loading.value = false
  toast('Impossible de lire ce titre')
  if (qi.value < queue.value.length - 1) setTimeout(() => next(true), 800)
})

yt.on({
  state(s) {
    if (engine !== 'yt') return
    if (s === 1) { playing.value = true; loading.value = false; dur.value = yt.ytDuration() || dur.value }
    else if (s === 2) { playing.value = false; if (cover) audio.pause() }
    else if (s === 3) { if (!cover) loading.value = true }
    // Fin du morceau (et pas la fin d'une pub : là, la position du morceau est à 0).
    else if (s === 0 && yt.ytTime() > 1) trackEnded()
  },
  ad(on) {
    if (engine !== 'yt') return
    if (on) { loading.value = false; playing.value = true; coverStart() }
    else coverStop()
  },
  error() {
    if (engine !== 'yt') return
    coverStop(true)
    const t = current.value
    if (t) { toast('Vidéo indisponible · extrait à la place'); upsertTrack({ ...t, yt: undefined }) }
    // on retombe sur l'extrait
    engine = 'audio'
    yt.ytStop()
    if (t?.preview || t?.src === 'deezer') {
      deezer.freshPreview(t.id).then((url) => { mode.value = 'preview'; audio.src = url; audio.play().catch(() => {}) }).catch(() => next(true))
    } else next(true)
  }
})

// Journal de diagnostic : x = extrait qui joue, a = nappe d'ambiance (running/suspended), ! = rien.
yt.setDiagExtra(() => (!cover ? '' : audio.getAttribute('src') && !audio.paused ? 'x' + audio.volume.toFixed(1) : ambientState() ? 'a:' + ambientState() : '!'))

posTimer = setInterval(() => {
  if (pending || stale) { checkPending(); return }
  if (engine === 'yt' && yt.ytVisible.value && !yt.ytAd.value) {
    const t = yt.ytTime()
    pos.value = t
    tickListen(t)
    const d = yt.ytDuration()
    if (d) dur.value = d
    if (playing.value) skipGaps()
  } else if (engine === 'yt' && yt.ytAd.value && !dur.value) {
    dur.value = yt.ytDuration()
  }
  // Après quelques secondes d'écoute, on prépare aussi les titres d'après.
  const cur = current.value
  if (cur && playing.value && pos.value >= PREP_AFTER && prepStage !== cur.id) { prepStage = cur.id; schedulePrep() }
  // Fondu enchaîné vers le titre suivant s'il est prêt (au lieu d'un silence à la fin).
  if (cur && playing.value && !cover && dur.value > 40 && pos.value >= dur.value - 1.2 && endingFor !== cur.id && repeat.value !== 'one' && sleepAt.value !== -1) {
    const n = nextTrack.value
    if (n && goesToYt(n) && isReady(n)) { endingFor = cur.id; next() }
  }
}, 300)

// Passages sans musique du clip (d'après SponsorBlock) : on les saute. Fin sans musique : titre suivant.
const skipIntros = () => settings.value.skipIntros !== false
function skipGaps() {
  const g = curGaps.value
  if (!g.length || !skipIntros()) return
  const p = pos.value, d = dur.value
  for (const [a, b] of g) {
    if (p >= a && p < b - 0.4) {
      if (d && b >= d - 2) {
        if (endingFor === current.value?.id) return
        endingFor = current.value?.id
        const n = nextTrack.value
        if (repeat.value === 'one') { endingFor = null; seek(0); return } // « Répéter 1 » : on reboucle
        if (sleepAt.value === -1) { trackEnded(); return } // minuteur « fin du titre »
        n && goesToYt(n) && isReady(n) ? next() : next(true)
      }
      else seek(b)
      return
    }
  }
}

// ---------- Titres préparés en coulisses ----------
// Les lecteurs YouTube de relais chargent à l'avance les prochains titres de la file
// (5 sur ordinateur, 3 sur iPhone), sans le son : leur pub passe pendant que tu écoutes.
// Au changement de titre, le morceau démarre directement, sans pub. Le suivant est préparé
// tout de suite ; ceux d'après au bout de quelques secondes d'écoute (si tu zappes vite,
// on n'use pas les recherches YouTube du jour pour rien).
// Ordinateur : 5 titres suivants, les 2 précédents, et 1 relais pour le titre survolé (ou regardé
// dans Swipe). iPhone : 3 suivants.
const PREP_N = yt.NEXT_N
const PREP_AFTER = 6
let prepStage = null
let endingFor = null
let hint = null // titre survolé à la souris ou regardé dans Swipe : { t, at }
export const curVideo = signal(null) // vidéo YouTube du titre en cours
export const curGaps = signal([]) // ses passages sans musique : [[début, fin], …]

// Le titre où mène « Suivant » (même en « Répéter 1 » : la boucle ne vaut qu'à la fin du titre).
const nextTrack = computed(() => {
  if (qi.value < queue.value.length - 1) return queue.value[qi.value + 1]
  if (repeat.value === 'all') return queue.value[0] || null
  return null
})
const upcoming = () => nextTrack.value

// Indicateur « suivant sans pub » : si tu passes au titre suivant maintenant…
// 'ok' : il démarre tout de suite, sans pub (préparé en coulisses, ou pas sur YouTube) ;
// 'prep' : il est en préparation (sa pub éventuelle passe en coulisses) ;
// 'risk' : pas encore préparé, une pub peut tomber (cachée par l'extrait).
export const nextAd = computed(() => {
  const n = nextTrack.value
  if (!n || !current.value) return null
  const r = readiness(n)
  return r === 'noquota' ? 'ok' : r
})

// Vidéo YouTube connue pour ce titre (sans réseau).
export const videoOf = (t) => (t.src === 'youtube' ? t.yt : yt.pickedVideo(t) || yt.knownVideo(t) || tracks.value[t.id]?.yt || t.yt)
// 'ok' : démarre sans pub ; 'prep' : en préparation ; 'risk' : pas préparé ; null : rien à dire.
export function readiness(t) {
  if (!goesToYt(t)) return yt.ytEnabled() ? 'ok' : null
  const id = videoOf(t)
  if (id === '-') return 'ok' // pas de bonne vidéo : ce sera l'extrait, sans pub
  if (!id && yt.quotaOutNow()) return 'noquota' // vidéo jamais cherchée, recherches du jour épuisées
  const st = id && yt.ytReady.value[id]
  return st === 'ready' ? 'ok' : !st || st === 'failed' ? 'risk' : 'prep'
}
// Prêt = démarre tout de suite (y compris un extrait faute de recherche possible : inutile d'attendre).
// Ce titre jouera-t-il en extrait de 30 s ? (pas de bonne vidéo, ou plus de recherche aujourd'hui)
export function excerptOnly(t) {
  if (!t || !navigator.onLine || DIRECT.includes(t.src) || offline.value.has(t.id)) return false
  if (t.src === 'youtube') return false
  if (!yt.ytEnabled()) return true
  const id = videoOf(t)
  return id === '-' || (!id && yt.quotaOutNow())
}
const isReady = (t) => { const r = readiness(t); return r === 'ok' || r === 'noquota' }

// Combien de titres d'affilée, à partir du suivant, démarreront sans pub (badge « +3 » sur Suivant).
export const readyAhead = computed(() => {
  if (!current.value || !yt.ytEnabled()) return 0
  let n = 0
  for (const t of upcomingList(prepSplit(prepCount()).fwd)) {
    if (readiness(t) !== 'ok') break
    n++
  }
  return n
})

// Ce titre passera-t-il par YouTube ? (même ordre de choix que resolve)
function goesToYt(t) {
  if (!t || DIRECT.includes(t.src) || !navigator.onLine) return false
  if (offline.value.has(t.id)) return false
  const loc = localIndex.value.get(keyOf(t))
  if (loc && offline.value.has(loc.id)) return false
  return t.src === 'youtube' ? !!t.yt : yt.ytEnabled()
}

// Les prochains titres de la file (en tenant compte de « répéter tout »).
function upcomingList(n) {
  const out = []
  const q = queue.value
  if (!q.length) return out
  for (let k = 1; k <= n; k++) {
    let i = qi.value + k
    if (i >= q.length) { if (repeat.value !== 'all') break; i %= q.length }
    if (i === qi.value) break
    out.push(q[i])
  }
  return out
}

// À préparer, du plus urgent au moins urgent. search : a-t-on le droit de lancer une recherche
// YouTube (100 unités) si on ne connaît pas encore sa vidéo ?
// Nombre de titres préparés à l'avance (avec leur pub passée en coulisses), répartis avant / après.
// 1 à 7 sur ordinateur, 1 à 3 sur iPhone (moins de lecteurs possibles). Répartition :
// 1-2 = que des suivants, 3-5 = 1 précédent, 6-7 = 2 précédents ; le reste en suivants.
export const PREP_CHOICES = isIOS() ? [0, 1, 2, 3] : [0, 1, 2, 3, 4, 5, 6, 7]
const PREP_DEFAULT = isIOS() ? 3 : 7
export function prepSplit(n) {
  const back = n >= 6 ? 2 : n >= 3 ? 1 : 0
  return { back, fwd: Math.max(0, n - back) }
}
export const prepLabel = (n) => { const { back, fwd } = prepSplit(n); return !n ? 'Coupée : seul le titre en cours' : (back ? back + ' avant, ' : '') + fwd + ' après' }
export const prepSaved = () => { const n = settings.value.prepCount; return PREP_CHOICES.includes(n) && n > 0 ? n : PREP_DEFAULT }
export const prepCount = () => (settings.value.prepAds === false ? 0 : prepSaved())
export const prepOn = () => prepCount() > 0
export function setPrepCount(n) {
  if (n > 0) { setSetting('prepCount', n); setSetting('prepAds', true) } else setSetting('prepAds', false)
  schedulePrep()
}
export function setPrepAds(on) { setPrepCount(on ? prepSaved() : 0) }
function wanted() {
  const list = []
  const cur = current.value
  const up = upcomingList(PREP_N)
  if (pending) list.push({ t: cur, search: true, fast: true, now: true }) // le titre que tu viens de demander
  else if (cur && !yt.ytVisible.value && !playing.value) list.push({ t: cur, search: false, fast: true, now: true }) // reprise : là où tu t'étais arrêté
  // Préparation coupée : seulement le titre en cours (moins de données, de batterie et de recherches).
  const { back, fwd } = prepSplit(prepCount())
  yt.prep.back = back
  if (!fwd && !back) return list
  if (fwd && up[0]) list.push({ t: up[0], search: true, fast: true })
  // Toute la suite tout de suite (le quota de recherches du jour reste surveillé).
  // Économie : une recherche YouTube coûte cher (environ 100 par jour). On ne cherche que pour le
  // titre attendu, le suivant et celui d'après ; plus loin, seulement les titres déjà trouvés.
  up.slice(1, fwd).forEach((t, k) => list.push({ t, search: k === 0 && yt.searchesLeft() > 50 }))
  // Les 2 titres d'avant restent prêts pour « Précédent » (leur vidéo est déjà connue).
  for (let k = 1; k <= back && qi.value - k >= 0; k++) list.push({ t: queue.value[qi.value - k], search: false, fast: true })
  // Le titre survolé passe en dernier : il ne chasse aucun des titres de la file.
  if (hint && Date.now() - hint.at < 90000) list.push({ t: hint.t, search: yt.searchesLeft() > 70 })
  return list
}

let prepBusy = false
let prepAgain = false
let moreFor = null
async function refreshPrep() {
  if (prepBusy) { prepAgain = true; return }
  prepBusy = true
  try {
    if (yt.ytEnabled()) {
      // 1) Sans attendre le réseau : les titres dont la vidéo est déjà connue partent tout de suite.
      const now = wanted().map(({ t, fast, now: first }) => {
        if (!t || !goesToYt(t)) return null
        const id = t.src === 'youtube' ? t.yt : yt.knownVideo(t)
        if (!id || id === '-') return null
        const g = knownGaps(id)
        return { id, dur: t.duration, start: g && skipIntros() ? introEnd(g) : 0, fast, now: first }
      })
      yt.ytWant(now.filter(Boolean))
    }
    // Lecture automatique : la file ne se vide jamais, des titres similaires arrivent avant la fin.
    const cur = current.value
    if (cur && settings.value.autoplay && repeat.value === 'off' && moreFor !== cur.id && upcomingList(PREP_N).length < PREP_N) {
      moreFor = cur.id
      const more = await similarTo(cur)
      if (more.length && current.value === cur) { queue.value = [...queue.value, ...more]; persist() }
    }
    if (!yt.ytEnabled()) return
    // 2) Les autres, tous en même temps (vidéo à trouver, intro à sauter), pas l'un après l'autre.
    const found = await Promise.all(wanted().map(async ({ t, search, fast, now: first }) => {
      if (!t || !goesToYt(t)) return null
      let id = t.src === 'youtube' ? t.yt : yt.knownVideo(t)
      if (!id) { try { id = await yt.sharedFind(t) } catch {} } // trouvée par la famille : gratuit
      if (!id && search) { try { id = await yt.findVideo(t) } catch {} }
      if (!id || id === '-') return null
      let start = 0
      if (skipIntros()) { try { start = introEnd(await gaps(id)) } catch {} }
      return { id, dur: t.duration, start, fast, now: first }
    }))
    yt.ytWant(found.filter(Boolean))
  } finally {
    prepBusy = false
    if (prepAgain) { prepAgain = false; refreshPrep() }
  }
}
const schedulePrep = debounce(refreshPrep, 150)
// Mise en pause : on en profite pour préparer la suite.
playing.subscribe((p) => { if (!p && current.value) schedulePrep() })

// Ordinateur : la souris reste sur un titre → on commence à le préparer (pareil dans Swipe).
export function prepareHint(t) {
  if (!t || !goesToYt(t) || (hint && hint.t.id === t.id)) return
  hint = { t, at: Date.now() }
  schedulePrep()
}

// ---------- Changement de titre en douceur ----------
// Le titre demandé passe par YouTube et n'est pas encore prêt (sa pub passe en coulisses) :
// celui en cours continue, moins fort, et l'écran affiche déjà le nouveau. Dès qu'il est prêt,
// fondu enchaîné. Au-delà de 8 s, on y va quand même : la pub restante est cachée et coupée,
// l'extrait du morceau joue par-dessus.
const WAIT_MAX = 8000
export const waiting = signal(false)
let pending = null // { t, since, from }
let stale = false // le moteur contient encore l'ancien titre (mis en pause pendant l'attente)

function audible() {
  if (!playing.value || cover) return false
  return engine === 'yt' ? yt.ytVisible.value && !yt.ytAd.value : !!audio.getAttribute('src') && !audio.paused
}

function duck(on) {
  if (engine === 'yt') yt.ytDuck(on)
  else if (audio.getAttribute('src')) fadeAudio(on ? volume.value * 0.4 : volume.value, 400)
}

function endPending() {
  if (!pending) return
  pending = null
  waiting.value = false
}

// Démarre le titre n° i de la file. auto : le précédent vient de finir (rien à prolonger).
// from : le titre qu'on entend (à donner si la file vient d'être remplacée).
// Historique d'écoute de la session : « Précédent » ramène aux titres vraiment entendus, dans l'ordre,
// quelle que soit la façon dont le titre suivant a été lancé (file, recherche, album…).
let history = []
let backTo = null
let startedAt = 0 // le titre peut démarrer après son intro : on compte le temps écouté, pas la position
export const heardNow = signal([]) // titres lancés pendant cette session : { t, ts }
function noteHistory(t, heard) {
  heardNow.value = [...heardNow.value.filter((x) => x.t.id !== t.id), { t, ts: Date.now() }].slice(-200)
  startedAt = Date.now()
  const back = backTo === t.id
  backTo = null
  if (back || !heard || heard.id === t.id || history[history.length - 1]?.id === heard.id) return
  history.push(heard)
  if (history.length > 100) history = history.slice(-100)
}

function startTrack(i, auto = false, from = null) {
  const playingNow = pending ? pending.from : from || current.value
  const keep = !auto && !!(pending || audible())
  qi.value = i
  const t = current.value
  if (!t) return
  noteHistory(t, playingNow)
  // C'est le titre qu'on entend déjà : il continue, on annule simplement l'attente.
  if (keep && playingNow && t.id === playingNow.id) {
    endPending()
    duck(false)
    pos.value = engine === 'yt' ? yt.ytTime() : audio.currentTime
    dur.value = (engine === 'yt' ? yt.ytDuration() : isFinite(audio.duration) ? audio.duration : 0) || t.duration || 0
    updateMediaSession(t)
    persist()
    schedulePrep()
    return
  }
  if (!keep || !goesToYt(t) || isReady(t)) { load(true, 0, { fade: keep }); return }
  if (!pending) { flushListen(); duck(true) }
  pending = { t, since: Date.now(), from: playingNow }
  waiting.value = true
  pos.value = 0
  dur.value = t.duration || 0
  updateMediaSession(t)
  persist()
  schedulePrep()
}

function checkPending() {
  if (stale || !pending) return
  const t = current.value
  const ready = isReady(t)
  if (ready || Date.now() - pending.since > WAIT_MAX || !audible()) load(true, 0, { fade: ready && audible() })
}

// ---------- Minuteur de sommeil ----------
// sleepAt : heure d'arrêt (ms), -1 = à la fin du titre en cours, 0 = pas de minuteur.
export const sleepAt = signal(0)
let sleepTm = null
export function setSleep(min) {
  clearTimeout(sleepTm)
  if (!min) { sleepAt.value = 0; return }
  if (min === 'end') { sleepAt.value = -1; return }
  sleepAt.value = Date.now() + min * 60e3
  sleepTm = setTimeout(() => { sleepAt.value = 0; pause(); toast('Minuteur : bonne nuit, la musique est en pause', { icon: 'moon' }) }, min * 60e3)
}

// Le titre en cours est fini (ou on attendait le suivant et l'ancien s'est arrêté).
function trackEnded() {
  if (stale) return // l'ancien titre finit pendant qu'on charge le nouveau : rien à faire
  if (sleepAt.value === -1) { sleepAt.value = 0; flushListen(); pause(); toast('Minuteur : bonne nuit, la musique est en pause', { icon: 'moon' }); return }
  if (pending) { load(true); return }
  next(true)
}

// ---------- Commandes ----------
export function playList(list, start = 0, opts = {}) {
  if (!list?.length) return
  let l = list.slice()
  let i = start
  if (opts.shuffle) {
    const first = l[start] && !opts.random ? l[start] : null
    l = shuffleArr(l)
    if (first) { l = [first, ...l.filter((x) => x !== first)] }
    i = 0
    shuffleOn.value = true
    origOrder = list.slice()
  } else {
    shuffleOn.value = false
    origOrder = null
  }
  const from = pending ? pending.from : current.value
  queue.value = l
  startTrack(i, false, from)
}

export const playTrack = (t) => playList([t], 0)

// Clic sur un titre : il passe juste après celui en cours, et on y va dès qu'il est prêt
// (sans pub) ; en attendant, la musique en cours continue. Déjà dans la file : on y saute.
export function playNow(t) {
  if (!t) return
  if (!current.value) { playList([t], 0); return }
  if (current.value.id === t.id && !pending) { play(); return }
  const q = queue.value
  const at = q.findIndex((x, i) => i > qi.value && x.id === t.id)
  if (at > -1) { startTrack(at); return }
  const nq = q.slice()
  nq.splice(qi.value + 1, 0, t)
  queue.value = nq
  startTrack(qi.value + 1)
}

export function toggle() {
  if (!current.value) return
  // En attente du titre demandé : pause = on coupe tout ; lecture = on lance le nouveau titre.
  if (pending) {
    endPending()
    if (engine === 'yt') yt.ytPause(); else audio.pause()
    playing.value = false
    stale = true
    return
  }
  if (stale) { load(true, pos.value); return }
  if (engine === 'yt') {
    if (playing.value) { yt.ytPause(); if (cover) { audio.pause(); stopAmbient() } playing.value = false }
    else { yt.ytPlay(); if (cover) { audio.getAttribute('src') ? audio.play().catch(() => {}) : startAmbient(volume.value); playing.value = true } }
    return
  }
  if (!audio.getAttribute('src')) { load(true, pos.value); return }
  if (audio.paused) audio.play().catch(() => {})
  else audio.pause()
}
export const play = () => { if (!playing.value) toggle() }
export const pause = () => { if (playing.value) toggle() }

export async function next(auto = false) {
  if (auto && repeat.value === 'one') { seek(0); engine === 'yt' ? yt.ytPlay() : audio.play().catch(() => {}); return }
  // Lecture auto coupée : on ne passe pas au titre suivant tout seul. Le titre fini revient au début,
  // en pause ; avec « Répéter », il recommence.
  if (auto && !settings.value.autoplay) {
    if (repeat.value !== 'off') { seek(0); engine === 'yt' ? yt.ytPlay() : audio.play().catch(() => {}); return }
    flushListen(); pause(); seek(0); return
  }
  if (qi.value < queue.value.length - 1) { startTrack(qi.value + 1, auto); return }
  if (repeat.value === 'all' && queue.value.length) { startTrack(0, auto); return }
  if (settings.value.autoplay && current.value) {
    const more = await similarTo(current.value)
    if (more.length) { queue.value = [...queue.value, ...more]; startTrack(qi.value + 1, auto); return }
  }
  if (auto) { flushListen(); pause(); seek(0) }
}

// Relance le titre en cours depuis le début (après un changement de version).
export function replay() { if (current.value) load(true, 0) }

// Revenir au dernier titre entendu : il reprend sa place juste avant le titre en cours.
function goBack() {
  const h = history.pop()
  if (!h) return false
  backTo = h.id
  const q = queue.value
  const i = qi.value
  if (q[i - 1]?.id === h.id) { startTrack(i - 1); return true }
  const nq = q.slice()
  nq.splice(i, 0, h)
  queue.value = nq
  startTrack(i)
  return true
}

export function prev() {
  if (!pending && pos.value > 4 && Date.now() - startedAt > 5000) { seek(0); return }
  if (goBack()) return
  if (!pending && qi.value <= 0) { seek(0); return }
  if (qi.value <= 0) return
  startTrack(qi.value - 1)
}

export function seek(s) {
  if (pending) return
  s = Math.max(0, Math.min(s, dur.value || s))
  lastT = s
  pos.value = s
  if (stale) return
  if (engine === 'yt') yt.ytSeek(s)
  else if (audio.getAttribute('src')) audio.currentTime = s
}

export function setVolume(v) {
  volume.value = v
  audio.volume = v
  yt.ytVolume(v)
}

export function playNext(list) {
  const items = [].concat(list)
  if (!current.value) { playList(items, 0); return }
  const q = queue.value.slice()
  q.splice(qi.value + 1, 0, ...items)
  queue.value = q
  persist()
  schedulePrep()
}
export function addToQueue(list) {
  const items = [].concat(list)
  if (!current.value) { playList(items, 0); return }
  queue.value = [...queue.value, ...items]
  persist()
  schedulePrep()
}
export function removeFromQueue(index) {
  if (index === qi.value) return
  const q = queue.value.slice()
  q.splice(index, 1)
  if (index < qi.value) qi.value--
  queue.value = q
  persist()
  schedulePrep()
}
export function moveInQueue(from, to) {
  const q = queue.value.slice()
  const [x] = q.splice(from, 1)
  q.splice(to, 0, x)
  const cur = queue.value[qi.value]
  queue.value = q
  qi.value = q.indexOf(cur)
  persist()
  schedulePrep()
}
// Un titre plus loin dans « À suivre » : il passe juste après le titre en cours, les autres restent
// à suivre. Ainsi « Précédent » ramène au titre qu'on écoutait, et rien n'est sauté.
export function jumpTo(index) {
  const q = queue.value
  const i = qi.value
  if (index > i + 1 && q[index]) {
    const nq = q.slice()
    const [t] = nq.splice(index, 1)
    nq.splice(i + 1, 0, t)
    queue.value = nq
    startTrack(i + 1)
    return
  }
  startTrack(index)
}
export function clearUpNext() { queue.value = queue.value.slice(0, qi.value + 1); persist(); schedulePrep() }

export function toggleShuffle() {
  const cur = current.value
  if (!cur) { shuffleOn.value = !shuffleOn.value; return }
  if (!shuffleOn.value) {
    origOrder = queue.value.slice()
    const rest = shuffleArr(queue.value.filter((_, i) => i !== qi.value))
    queue.value = [cur, ...rest]
    qi.value = 0
    shuffleOn.value = true
  } else {
    const base = origOrder || queue.value
    queue.value = base
    qi.value = Math.max(0, base.indexOf(cur))
    shuffleOn.value = false
  }
  persist()
  schedulePrep()
}
export function cycleRepeat() {
  repeat.value = repeat.value === 'off' ? 'all' : repeat.value === 'all' ? 'one' : 'off'
}

async function similarTo(t) {
  try {
    if (t.src === 'deezer' && t.artistId) {
      const r = await deezer.radioFor(t.artistId)
      const ids = new Set(queue.value.map((x) => x.id))
      return r.filter((x) => !ids.has(x.id)).slice(0, 20)
    }
    if (t.src === 'audius') {
      const r = await audius.trending(t.genre)
      const ids = new Set(queue.value.map((x) => x.id))
      return r.filter((x) => !ids.has(x.id)).slice(0, 20)
    }
    if (t.src === 'jamendo' && jamendo.jamendoKey()) {
      const r = await jamendo.similar(t.id).catch(() => jamendo.popular())
      const ids = new Set(queue.value.map((x) => x.id))
      return r.filter((x) => !ids.has(x.id)).slice(0, 20)
    }
  } catch {}
  return []
}

// ---------- Écran verrouillé / centre de contrôle ----------
function updateMediaSession(t) {
  if (!('mediaSession' in navigator)) return
  try {
    const art = t.artwork ? [{ src: t.artwork, sizes: '600x600', type: t.artwork.startsWith('data:') ? 'image/jpeg' : 'image/jpeg' }] : []
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album || '', artwork: art })
  } catch {}
}
let lastPS = 0
function positionState() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return
  const now = Date.now()
  if (now - lastPS < 1000) return
  lastPS = now
  try {
    if (dur.value > 0 && pos.value <= dur.value) navigator.mediaSession.setPositionState({ duration: dur.value, position: pos.value, playbackRate: 1 })
  } catch {}
}
if ('mediaSession' in navigator) {
  const set = (a, fn) => { try { navigator.mediaSession.setActionHandler(a, fn) } catch {} }
  set('play', () => play())
  set('pause', () => pause())
  set('previoustrack', () => prev())
  set('nexttrack', () => next())
  set('seekto', (e) => seek(e.seekTime))
  set('seekbackward', (e) => seek(pos.value - (e.seekOffset || 10)))
  set('seekforward', (e) => seek(pos.value + (e.seekOffset || 10)))
}
playing.subscribe((p) => { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = p ? 'playing' : 'paused' })

// ---------- Reprise après fermeture ----------
const persist = debounce(() => {
  db.kvSet('player', { queue: queue.value.slice(0, 300), qi: qi.value, pos: pos.value, shuffle: shuffleOn.value, repeat: repeat.value })
}, 800)
pos.subscribe(() => persist())

export async function initPlayer() {
  const s = await db.kvGet('player')
  if (s?.queue?.length) {
    queue.value = s.queue
    qi.value = Math.min(s.qi, s.queue.length - 1)
    pos.value = s.pos || 0
    shuffleOn.value = !!s.shuffle
    repeat.value = s.repeat || 'off'
    dur.value = current.value?.duration || 0
    if (current.value) updateMediaSession(current.value)
    stale = true // rien n'est chargé : « Lecture » chargera le titre
  }
  // Dès l'ouverture : le titre où tu t'étais arrêté et les suivants se préparent, pub comprise,
  // pour que la première écoute du jour démarre sans pub.
  setTimeout(schedulePrep, 300)
  addEventListener('pagehide', () => flushListen())
}

// En développement seulement : état lisible depuis la console pour les tests.
if (import.meta.env.DEV) window.__boum = { pos, dur, playing, mode, current, ytAd: yt.ytAd, audio, cover: () => cover }
