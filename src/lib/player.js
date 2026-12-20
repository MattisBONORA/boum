import { signal, computed } from '@preact/signals'
import { offline, localIndex, getBlob, logPlay, upsertTrack, settings, tracks, setSetting } from './store.js'
import { famVideos } from './sync.js'
import { makeTone } from './audio-check.js'
import { db } from './db.js'
import { keyOf, shuffleArr, debounce, isIOS, isHandheld } from './util.js'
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
export const audioNeedsTap = signal(false)
export const audioOnly = signal(false)
export const mode = signal(null) // 'file' | 'stream' | 'yt' | 'preview'
export const shuffleOn = signal(false)
export const repeat = signal('off') // off | all | one
export const volume = signal(1)
export const nowOpen = signal(false)
export const upNext = computed(() => queue.value.slice(qi.value + 1))

const mobile = isHandheld()
const audio = new Audio()
audio.preload = 'auto'
audio.hidden = true
document.body.appendChild(audio)
audio.setAttribute('playsinline', '')
audio.setAttribute('webkit-playsinline', '')
let engine = 'audio'
let objectUrl = null
let loadToken = 0
let listened = 0
let lastT = 0
let origOrder = null
// Safari expose Audio Session en plus de Media Session. Demander la catégorie
// musique ne débloque ni la lecture automatique ni un onglet suspendu par iOS.
function requestPlayback() {
  try {
    if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'
  } catch {}
}

let primer, testPlayer
const isPrimer = () => !!primer && audio.getAttribute('src') === primer

function primeAudio() {
  if (!isIOS() || navigator.userActivation?.isActive === false) return
  // Safari peut perdre l'autorisation pendant une lecture IndexedDB ou réseau.
  // Une seule impulsion locale, sans boucle ni minuteur en arrière-plan.
  primer ||= URL.createObjectURL(makeTone(false))
  audio.src = primer
  audio.play().catch(() => {})
}

export function testSound() {
  requestPlayback()
  if (playing.value || loading.value) handoff()
  if (!testPlayer) testPlayer = new Audio(URL.createObjectURL(makeTone(true)))
  testPlayer.currentTime = 0
  testPlayer.play().catch(() => toast('Safari ou le navigateur a refusé la lecture audio.'))
}

// Durées de la dernière lecture complète, uniquement en mémoire dans cet onglet.
export const lastStart = signal(null)
let timing = null
const bridging = signal(false)
const MODE_LABEL = { file: 'Sur l’appareil', yt: 'Lecture intégrale', preview: 'Extrait 30 s' }
const SRC_NAME = { audius: 'Audius', jamendo: 'Jamendo', archive: 'Internet Archive' }
export const modeLabel = computed(() => {
  if (bridging.value) return 'Extrait…'
  if (mode.value === 'stream') return (audioMatch(current.value) ? 'Audius' : SRC_NAME[current.value?.src] || 'Streaming') + ' · complet'
  return MODE_LABEL[mode.value] || ''
})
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

let coverId = 0
async function coverStart() {
  const t = current.value
  if (!t || cover) return
  const id = ++coverId
  cover = true
  const valid = () => id === coverId && cover && engine === 'yt' && current.value?.id === t.id
  // L'URL du résultat de recherche est immédiatement utilisable, celle d'une
  // ancienne file peut avoir expiré. Dans ce cas on la redemande une fois.
  for (const fresh of [false, true]) {
    if (fresh && t.src !== 'deezer') break
    const url = fresh ? await deezer.freshPreview(t.id).catch(() => null) : t.preview
    if (!valid()) return
    if (!url || (fresh && url === t.preview)) continue
    audio.loop = false
    // Ne jamais dépendre d'un minuteur pour rendre le son sur téléphone.
    audio.volume = mobile ? volume.value : 0
    audio.src = url
    try {
      await audio.play()
      if (!valid()) return
      bridging.value = true
      if (timing) timing.preview = performance.now() - timing.at
      if (!mobile) fadeAudio(volume.value, 180)
      return url
    } catch (e) {
      if (!valid() || e.name === 'AbortError') return
      if (e.name === 'NotAllowedError') { audioNeedsTap.value = true; break }
    }
  }
  if (valid()) startAmbient(volume.value)
}

// YouTube indisponible : garder l'extrait déjà audible à sa position actuelle.
function keepPreview() {
  if (!cover || !bridging.value || audio.paused || audio.ended) return false
  ++coverId
  audioNeedsTap.value = false
  cover = false
  bridging.value = false
  stopAmbient()
  clearInterval(fadeTimer)
  audio.volume = volume.value
  engine = 'audio'
  mode.value = 'preview'
  pos.value = lastT = audio.currentTime
  dur.value = Number.isFinite(audio.duration) ? audio.duration : 30
  loading.value = false
  playing.value = true
  yt.ytStop()
  return true
}

function coverStop(hard = false) {
  if (!cover && !hard) return
  ++coverId
  audioNeedsTap.value = false
  cover = false
  bridging.value = false
  stopAmbient()
  const end = () => {
    if (cover) return
    audio.pause()
    audio.loop = false
    if (engine === 'yt') audio.removeAttribute('src')
    audio.volume = volume.value
  }
  if (hard || mobile || isIOS() || audio.paused) { clearInterval(fadeTimer); end() } else fadeAudio(0, 150).then(end)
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
export function localId(t) {
  if (!t || !offline.value.size) return null
  if (offline.value.has(t.id)) return t.id
  return t.src === 'local' ? null : localIndex.value.get(keyOf(t))?.id || null
}

// Association choisie explicitement dans le panneau Arrière-plan.
export function audioMatch(t) {
  const id = t && settings.value.audioMatches?.[t.id]
  return typeof id === 'string' && /^au:[a-zA-Z0-9_-]+$/.test(id) ? id : null
}
export function selectAudioMatch(t, id) {
  const matches = { ...settings.value.audioMatches }
  if (id) matches[t.id] = id
  else delete matches[t.id]
  setSetting('audioMatches', matches)
  if (current.value?.id === t.id) {
    if (!hasDirectAudio(t)) audioOnly.value = false
    load(true)
  }
  schedulePrep()
}
export const hasDirectAudio = (t) => !!localId(t) || (navigator.onLine && t?.src !== 'local' && (DIRECT.includes(t?.src) || !!audioMatch(t)))
function streamSource(t) {
  if (!navigator.onLine) return null
  const match = audioMatch(t)
  const source = (match || t.src === 'audius') ? audius : t.src === 'jamendo' ? jamendo : t.src === 'archive' ? archive : null
  return source ? { kind: 'audio', url: source.streamUrl(match || t.id), mode: 'stream' } : null
}
const fileSource = (blob) => ({ kind: 'audio', url: URL.createObjectURL(blob), mode: 'file', blob: true })
let prefetched = null

async function resolve(t, early) {
  const id = localId(t)
  if (id) {
    const b = await getBlob(id)
    if (b) return fileSource(b)
  }
  if (t.src === 'local') throw new Error('Ce fichier est sur un autre appareil')
  if (!navigator.onLine) throw new Error('Hors connexion : ce titre n’est pas téléchargé')
  const stream = streamSource(t)
  if (stream) return stream
  if (t.src === 'youtube') return { kind: 'yt', id: t.yt, mode: 'yt' }
  if (yt.fullPlayback()) {
    try {
      const id = yt.knownVideo(t) || await yt.findVideo(t)
      if (id) return { kind: 'yt', id, mode: 'yt' }
    } catch (e) { toast(e.message + ' · extrait à la place') }
  }
  const started = early && await early
  if (started) return { kind: 'audio', url: started, mode: 'preview' }
  let url = t.preview
  if (t.src === 'deezer' && !url) url = await deezer.freshPreview(t.id).catch(() => null)
  if (!url) throw new Error('Aucune source disponible pour ce titre')
  return { kind: 'audio', url, mode: 'preview' }
}

async function load(autoplay = true, start = 0, opts = {}) {
  const t = current.value
  const token = ++loadToken
  ++prepRevision
  timing = { at: performance.now(), preview: null }
  endPending()
  stale = true // le temps de trouver la source, l'ancien titre peut encore jouer : on ne le compte plus
  flushListen()
  coverStop(true)
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null }
  curGaps.value = []
  curVideo.value = null
  if (!t) { stale = false; stopAll(); return }
  upsertTrack(t)
  loading.value = true
  pos.value = start
  dur.value = t.duration || 0
  requestPlayback()
  testPlayer?.pause()
  audio.muted = false
  const local = localId(t)
  if (autoplay && ((local && prefetched?.id !== local) ||
    (t.src === 'deezer' && !local && !audioMatch(t) && !t.preview && yt.ytReady.value[videoOf(t)] !== 'ready'))) primeAudio()
  updateMediaSession(t)
  let early
  // Lancer l'extrait dès le geste de lecture, en parallèle de
  // la recherche YouTube. Pas de second flux si le relais est déjà prêt.
  if (autoplay && t.src === 'deezer' && goesToYt(t) && yt.ytReady.value[videoOf(t)] !== 'ready') {
    if (engine === 'yt') yt.ytStop()
    engine = 'yt'
    mode.value = 'yt'
    early = coverStart()
  }
  let src
  try {
    // Garder le geste de lecture pour un relais prêt ou le fichier suivant.
    const known = !local && goesToYt(t) && yt.knownVideo(t)
    if (local && prefetched?.id === local) {
      src = fileSource(prefetched.blob)
      prefetched = null
    } else if (known) src = { kind: 'yt', id: known, mode: 'yt' }
    else src = (!local && streamSource(t)) || await resolve(t, early)
  } catch (e) {
    if (token !== loadToken) return
    stale = false
    stopAll()
    loading.value = false
    toast(e.message)
    if (queue.value.length > 1 && qi.value < queue.value.length - 1) setTimeout(() => { if (token === loadToken) next(true) }, 600)
    else playing.value = false
    return
  }
  if (token !== loadToken) { if (src.blob) URL.revokeObjectURL(src.url); return }
  stale = false
  if (src.mode === 'preview' && keepPreview()) { persist(); schedulePrep(); return }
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
    } else if (!cover) {
      audio.pause()
      audio.removeAttribute('src')
    }
    engine = 'yt'
    yt.ytLoad(src.id, start, t.duration, { fade: !!opts.fade, track: t })
    if (!autoplay) setTimeout(() => yt.ytPause(), 400)
  } else {
    if (cover) coverStop(true)
    if (engine === 'yt') yt.ytStop()
    engine = 'audio'
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = src.blob ? src.url : null
    audio.volume = volume.value
    audio.src = src.url
    if (start) audio.currentTime = start
    if (autoplay) {
      try { await audio.play() } catch (e) {
        if (token !== loadToken) return
        if (e.name === 'NotAllowedError') { playing.value = false; loading.value = false; audioNeedsTap.value = true }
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
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null }
  yt.ytStop(true)
  playing.value = false
  mode.value = null
}

// ---------- Événements audio ----------
audio.addEventListener('playing', () => {
  if (isPrimer()) return
  audioNeedsTap.value = false
  playing.value = true
  loading.value = false
  if (engine === 'audio') { updateMediaSession(current.value); positionState() }
})
audio.addEventListener('pause', () => { if (engine === 'audio' && audio.paused && !audio.ended) playing.value = false })
audio.addEventListener('waiting', () => { if (engine === 'audio') loading.value = true })
audio.addEventListener('canplay', () => { loading.value = false })
audio.addEventListener('timeupdate', () => {
  if (pending) { checkPending(); return }
  if (isPrimer() || engine !== 'audio' || stale) return
  pos.value = audio.currentTime
  tickListen(audio.currentTime)
  positionState()
  onProgress()
})
audio.addEventListener('durationchange', () => { if (!isPrimer() && engine === 'audio' && isFinite(audio.duration)) dur.value = audio.duration })
audio.addEventListener('ended', () => { if (!isPrimer() && audio.ended && engine === 'audio' && !cover) trackEnded() })
// Pub plus longue que l'extrait : fondu de l'extrait vers la nappe d'ambiance.
audio.addEventListener('timeupdate', () => {
  if (isPrimer() || !cover || engine !== 'yt' || ambientState() || !isFinite(audio.duration)) return
  if (audio.currentTime > audio.duration - 2) { bridging.value = false; startAmbient(volume.value); fadeAudio(0, 1600) }
})
audio.addEventListener('ended', () => { if (!isPrimer() && audio.ended && cover && engine === 'yt' && !ambientState()) startAmbient(volume.value) })
audio.addEventListener('error', () => {
  if (isPrimer() || engine !== 'audio' || !audio.getAttribute('src')) return
  loading.value = false
  if (audioMatch(current.value) && mode.value === 'stream') {
    playing.value = false
    toast('Flux Audius indisponible. Retire cette version dans « Arrière-plan ».')
    return
  }
  toast('Impossible de lire ce titre')
  const token = loadToken
  if (qi.value < queue.value.length - 1) setTimeout(() => { if (token === loadToken) next(true) }, 800)
})

yt.on({
  started(id) {
    if (!timing || stale || !id || curVideo.value !== id) return
    lastStart.value = { preview: timing.preview, full: performance.now() - timing.at }
    timing = null
  },
  tick() {
    if (pending) { checkPending(); return }
    if (stale || engine !== 'yt') return
    if (yt.ytVisible.value && !yt.ytAd.value) {
      const t = yt.ytTime()
      pos.value = t
      tickListen(t)
      const d = yt.ytDuration()
      if (d) dur.value = d
      if (playing.value) { skipGaps(); positionState() }
    } else if (!dur.value) dur.value = yt.ytDuration()
    onProgress()
  },
  media(action, time) {
    if (engine !== 'yt') return
    if (action === 'play') play()
    if (action === 'pause') pause()
    if (action === 'nexttrack') next()
    if (action === 'previoustrack') prev()
    if (action === 'seekto' && Number.isFinite(time)) seek(time)
  },
  pipError() { toast('Mini-lecteur indisponible dans ce navigateur') },
  state(s) {
    if (engine !== 'yt' || stale) return
    if (s === 1) { playing.value = true; loading.value = false; dur.value = yt.ytDuration() || dur.value }
    else if (s === 2 && (!cover || audio.paused)) playing.value = false
    else if (s === 3) { if (!cover) loading.value = true }
    // Fin du morceau (et pas la fin d'une pub : là, la position du morceau est à 0).
    else if (s === 0 && yt.ytTime() > 1) trackEnded()
  },
  ad(on) {
    if (engine !== 'yt') return
    if (on) { loading.value = false; playing.value = true; coverStart() }
    else coverStop()
  },
  async error() {
    if (engine !== 'yt' || stale) return
    const token = loadToken
    const t = current.value
    curGaps.value = []
    curVideo.value = null
    if (keepPreview()) return
    coverStop(true)
    engine = 'audio'
    yt.ytStop()
    const url = t?.src === 'deezer' ? await deezer.freshPreview(t.id).catch(() => t.preview) : t?.preview
    if (token !== loadToken) return
    loading.value = false
    if (!url) { playing.value = false; toast('Vidéo indisponible'); next(true); return }
    toast('Vidéo indisponible · extrait à la place')
    mode.value = 'preview'
    audio.src = url
    audio.play().catch((e) => {
      if (token !== loadToken) return
      playing.value = false
      audioNeedsTap.value = e.name === 'NotAllowedError'
    })
  }
})

// Journal de diagnostic : x = extrait qui joue, a = nappe d'ambiance (running/suspended), ! = rien.
yt.setDiagExtra(() => (!cover ? '' : audio.getAttribute('src') && !audio.paused ? 'x' + audio.volume.toFixed(1) : ambientState() ? 'a:' + ambientState() : '!'))

// Piloté par timeupdate en audio et par l'unique moniteur YouTube en vidéo.
function onProgress() {
  const cur = current.value
  // Fondu enchaîné vers le titre suivant s'il est prêt (au lieu d'un silence à la fin).
  if (settings.value.autoplay && cur && playing.value && !cover && dur.value > 40 && pos.value >= dur.value - 1.2 && endingFor !== cur.id && repeat.value !== 'one' && sleepAt.value !== -1) {
    const n = nextTrack.value
    if (n && goesToYt(n) && isReady(n)) { endingFor = cur.id; next() }
  }
}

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
// Sur téléphone on prépare au maximum les cinq prochains titres, au premier plan.
// Sur ordinateur on peut aussi conserver les titres précédents et le survol.
const PREP_N = yt.NEXT_N
let endingFor = null
let hint = null // titre survolé à la souris ou regardé dans Swipe : { t, at }
export const curVideo = signal(null) // vidéo YouTube du titre en cours
export const curGaps = signal([]) // ses passages sans musique : [[début, fin], …]

// Le titre où mène « Suivant » (même en « Répéter 1 » : la boucle ne vaut qu'à la fin du titre).
function following(n) {
  const q = queue.value
  const indices = []
  for (let k = 1; k < q.length && indices.length < n; k++) {
    const i = qi.value + k
    if (i >= q.length && repeat.value !== 'all') break
    if (!audioOnly.value || hasDirectAudio(q[i % q.length])) indices.push(i % q.length)
  }
  return indices
}
const nextTrack = computed(() => queue.value[following(1)[0]] || null)

// Un seul Blob d'avance, sans second lecteur. Quand iOS suspend les accès
// IndexedDB en arrière-plan, le passage au fichier suivant reste synchrone.
const nextFile = computed(() => playing.value ? localId(nextTrack.value) : null)
nextFile.subscribe(async (id) => {
  if (prefetched && prefetched.id !== localId(current.value)) prefetched = null
  if (!id) return
  const blob = await getBlob(id).catch(() => null)
  if (blob && nextFile.value === id) prefetched = { id, blob }
})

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
export const videoOf = (t) => yt.knownVideo(t) || ((tracks.value[t.id]?.yt || t.yt) === '-' ? '-' : null)
// 'ok' : démarre sans pub ; 'prep' : en préparation ; 'risk' : pas préparé ; null : rien à dire.
export function readiness(t) {
  if (!goesToYt(t)) return hasDirectAudio(t) ? 'ok' : null
  const id = videoOf(t)
  if (id === '-') return 'ok' // pas de bonne vidéo : ce sera l'extrait, sans pub
  if (!id && (!yt.ytKey() || yt.quotaOutNow())) return 'noquota' // vidéo jamais cherchée, recherches du jour épuisées
  const st = id && yt.ytReady.value[id]
  return st === 'ready' ? 'ok' : !st || st === 'failed' ? 'risk' : 'prep'
}
// Prêt = démarre tout de suite (y compris un extrait faute de recherche possible : inutile d'attendre).
// Ce titre jouera-t-il en extrait de 30 s ? (pas de bonne vidéo, ou plus de recherche aujourd'hui)
export function excerptOnly(t) {
  if (!t || !navigator.onLine || DIRECT.includes(t.src) || localId(t) || audioMatch(t)) return false
  if (t.src === 'youtube') return false
  if (!yt.fullPlayback()) return true
  const id = videoOf(t)
  return id === '-' || (!id && (!yt.ytKey() || yt.quotaOutNow()))
}
const isReady = (t) => { const r = readiness(t); return r === 'ok' || r === 'noquota' }

// Combien de titres d'affilée, à partir du suivant, démarreront sans pub (badge « +3 » sur Suivant).
export const readyAhead = computed(() => {
  if (!current.value) return 0
  let n = 0
  for (const t of upcomingList(prepSplit(prepCount()).fwd)) {
    if (excerptOnly(t) || readiness(t) !== 'ok') break
    n++
  }
  return n
})

// Ce titre passera-t-il par YouTube ? (même ordre de choix que resolve)
function goesToYt(t) {
  if (!t || DIRECT.includes(t.src) || !navigator.onLine) return false
  if (localId(t) || audioMatch(t)) return false
  return t.src === 'youtube' ? !!t.yt : yt.fullPlayback()
}

const upcomingList = (n) => following(n).map((i) => queue.value[i])

// Les cinq premières places sont réservées aux suivants. Les réglages 6 et
// 7 sur ordinateur ajoutent un ou deux titres précédents.
export const PREP_CHOICES = mobile ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6, 7]
const PREP_DEFAULT = 5
const saveData = navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType)
export function prepSplit(n) {
  return { back: Math.max(0, n - PREP_N), fwd: Math.min(n, PREP_N) }
}
export const prepLabel = (n) => { const { back, fwd } = prepSplit(n); return !n ? 'Coupée : seul le titre en cours' : (back ? back + ' avant, ' : '') + fwd + ' après' }
export const prepSaved = () => { const n = settings.value.prepCount; return PREP_CHOICES.includes(n) && n > 0 ? n : PREP_DEFAULT }
export const prepCount = () => {
  const s = settings.value
  if (mobile) return PREP_CHOICES.includes(s.mobilePrep) ? s.mobilePrep : (saveData || s.prepAds === false ? 0 : PREP_DEFAULT)
  return s.prepAds === false ? 0 : prepSaved()
}
export const prepOn = () => prepCount() > 0
export function setPrepCount(n) {
  if (!PREP_CHOICES.includes(n)) return
  if (mobile) setSetting('mobilePrep', n)
  else if (n > 0) { setSetting('prepCount', n); setSetting('prepAds', true) } else setSetting('prepAds', false)
  schedulePrep()
}
export function setPrepAds(on) { setPrepCount(on ? prepSaved() : 0) }
function wanted() {
  const list = []
  const cur = current.value
  const up = upcomingList(PREP_N)
  if (pending) list.push({ t: cur, search: true, fast: true, now: true }) // le titre que tu viens de demander
  else if (!mobile && prepOn() && cur && !yt.ytVisible.value && !playing.value) list.push({ t: cur, search: false, fast: true, now: true }) // reprise : là où tu t'étais arrêté
  // Préparation coupée : seulement le titre en cours (moins de données, de batterie et de recherches).
  const { back, fwd } = prepSplit(prepCount())
  yt.prep.back = back
  if (!fwd && !back) return list
  // Par défaut, un défilement ou un saut ne dépense pas cinq recherches.
  const search = settings.value.prepSearch && yt.searchesLeft() > 5
  up.slice(0, fwd).forEach((t, i) => list.push({ t, search, fast: i === 0 }))
  // Les 2 titres d'avant restent prêts pour « Précédent » (leur vidéo est déjà connue).
  for (let k = 1; k <= back && qi.value - k >= 0; k++) list.push({ t: queue.value[qi.value - k], search: false, fast: true })
  // Le titre survolé passe en dernier : il ne chasse aucun des titres de la file.
  if (!mobile && hint && Date.now() - hint.at < 90000) list.push({ t: hint.t, search: false })
  return list
}

let prepRevision = 0
let moreFor = null
function refreshPrep() {
  const revision = prepRevision
  if (mobile && (document.hidden || !playing.value || stale)) { yt.suspendPrep(); return }

  // Les suggestions ne doivent jamais retarder la file déjà connue.
  const cur = current.value
  if (cur && !audioOnly.value && settings.value.autoplay && repeat.value === 'off' && moreFor !== cur.id && upcomingList(PREP_N).length < PREP_N) {
    moreFor = cur.id
    similarTo(cur).then((more) => {
      if (!more.length || audioOnly.value || current.value !== cur || !settings.value.autoplay) return
      queue.value = [...queue.value, ...more]
      persist()
      schedulePrep()
    })
  }
  if (audioOnly.value) { yt.ytWant([]); return }

  const plans = wanted().filter(({ t }) => goesToYt(t))
  const targets = plans.map(({ t, fast, now }) => ({ id: yt.knownVideo(t), dur: t.duration, fast, now }))
  const publish = () => {
    if (revision !== prepRevision) return
    yt.ytWant(targets.filter((x) => x.id && x.id !== '-').map((x) => ({
      ...x, start: skipIntros() ? introEnd(knownGaps(x.id)) : 0
    })))
  }
  publish()
  // Mettre chaque résultat à disposition dès son arrivée. Deux recherches
  // simultanées au plus, et aucune nouvelle si l'utilisateur a changé de file.
  let index = 0
  async function prepare() {
    while (revision === prepRevision && index < plans.length) {
      const i = index++
      const { t, search } = plans[i]
      const target = targets[i]
      if (t.src === 'deezer' && !t.preview && !saveData && (i === 0 || target.id)) deezer.freshPreview(t.id).catch(() => {})
      if (!target.id) {
        try { target.id = search ? await yt.findVideo(t) : yt.knownVideo(t) } catch {}
        if (revision !== prepRevision) return
        if (!target.id || target.id === '-') continue
        publish()
      }
      if (skipIntros() && !knownGaps(target.id)) gaps(target.id).catch(() => {})
    }
  }
  prepare()
  prepare()
}
const refreshSoon = debounce(refreshPrep, 150)
function schedulePrep() {
  ++prepRevision
  if (!prepOn()) yt.ytWant([])
  else if (mobile && (!playing.value || document.hidden)) yt.suspendPrep()
  refreshSoon()
}
playing.subscribe((p) => { if (current.value && (!p || mobile)) schedulePrep() })
if (mobile) document.addEventListener('visibilitychange', schedulePrep)
// Une autre personne vient de trouver un titre de la file.
famVideos.subscribe(() => { if (playing.value && prepOn()) schedulePrep() })

// Ordinateur : la souris reste sur un titre → on commence à le préparer (pareil dans Swipe).
export function prepareHint(t) {
  if (mobile || !t || !goesToYt(t) || (hint && hint.t.id === t.id)) return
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
  clearTimeout(pending.timer)
  pending = null
  waiting.value = false
}

// Démarre le titre n° i de la file. auto : le précédent vient de finir (rien à prolonger).
// from : le titre qu'on entend (à donner si la file vient d'être remplacée).
function startTrack(i, auto = false, from = null) {
  const playingNow = pending ? pending.from : from || current.value
  const keep = !auto && !!(pending || audible())
  qi.value = i
  const t = current.value
  if (!t) return
  if (!hasDirectAudio(t)) audioOnly.value = false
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
  if (mobile || t.src === 'deezer' || !prepOn() || !keep || !goesToYt(t) || isReady(t)) { load(true, 0, { fade: keep }); return }
  if (!pending) { flushListen(); duck(true) }
  endPending()
  pending = { t, since: Date.now(), from: playingNow, timer: setTimeout(checkPending, WAIT_MAX + 1) }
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
  if (sleepAt.value === -1) { sleepAt.value = 0; rewindPaused(); toast('Minuteur : bonne nuit, la musique est en pause', { icon: 'moon' }); return }
  if (pending) { load(true); return }
  next(true)
}

// ---------- Commandes ----------
export function playList(list, start = 0, opts = {}) {
  if (!list?.length) return
  audioOnly.value = !!opts.audioOnly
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

export function handoff() {
  // Un chargement asynchrone ne doit pas reprendre le son après le passage
  // à une autre application.
  ++loadToken
  flushListen()
  stale = true
  stopAll()
  loading.value = false
  persist()
}

export function toggleAudioOnly() {
  if (audioOnly.value) { audioOnly.value = false; schedulePrep(); persist(); return }
  const i = queue.value.findIndex((t, i) => i >= qi.value && hasDirectAudio(t))
  if (i < 0) { toast('Importe un fichier ou ajoute un flux audio complet à ta file.'); return }
  audioOnly.value = true
  if (i !== qi.value) startTrack(i)
  else if (!['file', 'stream'].includes(mode.value)) load(true)
  else if (!playing.value) play()
  schedulePrep()
  persist()
  toast('Audio seul · les vidéos et les extraits seront sautés.')
}

export function resumeSound() {
  requestPlayback()
  if (!volume.value) setVolume(1)
  if (engine === 'yt' && yt.ytNeedsTap.value && !yt.ytAd.value) yt.enableSound()
  else if (!isPrimer() && audio.getAttribute('src')) {
    audio.muted = false
    audio.volume = volume.value
    audio.play().then(() => {
      if (cover) { bridging.value = true; stopAmbient() }
    }).catch(() => toast('Lecture bloquée. Ouvre Boum directement dans ton navigateur.'))
  }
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
  if (stale || (cover && !yt.ytVisible.value)) {
    if (cover) {
      ++loadToken
      stopAll()
      stale = true
      loading.value = false
    } else load(true, pos.value)
    return
  }
  requestPlayback()
  if (engine === 'yt') {
    if (playing.value) {
      timing = null
      yt.ytPause()
      if (cover) { ++coverId; audio.pause(); stopAmbient() }
      playing.value = false
    } else {
      yt.ytPlay()
      if (cover) {
        if (!isPrimer() && audio.getAttribute('src') && !audio.ended) audio.play().catch(() => {})
        else startAmbient(volume.value)
        playing.value = true
      }
    }
    return
  }
  if (!audio.getAttribute('src')) { load(true, pos.value); return }
  if (audio.paused) audio.play().catch((e) => { audioNeedsTap.value = e.name === 'NotAllowedError' })
  else audio.pause()
}
export const play = () => { if (!playing.value) toggle() }
export const pause = () => { if (playing.value) toggle() }

function rewindPaused() {
  flushListen()
  if (engine === 'yt') yt.ytPause()
  else audio.pause()
  playing.value = false
  seek(0)
}

export async function next(auto = false) {
  if (auto && repeat.value === 'one') { seek(0); engine === 'yt' ? yt.ytPlay() : audio.play().catch(() => {}); return }
  // Lecture auto coupée : on ne passe pas au titre suivant tout seul. Le titre fini revient au début,
  // en pause ; avec « Répéter », il recommence.
  if (auto && !settings.value.autoplay) {
    if (repeat.value !== 'off') { seek(0); engine === 'yt' ? yt.ytPlay() : audio.play().catch(() => {}); return }
    rewindPaused(); return
  }
  const [followingIndex] = following(1)
  if (followingIndex != null) { startTrack(followingIndex, auto); return }
  if (repeat.value === 'all' && current.value) { startTrack(qi.value, auto); return }
  if (!audioOnly.value && settings.value.autoplay && current.value) {
    const token = loadToken
    const more = await similarTo(current.value)
    if (loadToken !== token) return
    if (!audioOnly.value && more.length) { queue.value = [...queue.value, ...more]; startTrack(qi.value + 1, auto); return }
  }
  if (auto) rewindPaused()
}

// Relance le titre en cours depuis le début (après un changement de version).
export function replay() { if (current.value) load(true, 0) }

export function prev() {
  if (!pending && (pos.value > 4 || qi.value <= 0)) { seek(0); return }
  if (qi.value <= 0) return
  let i = qi.value - 1
  while (audioOnly.value && i >= 0 && !hasDirectAudio(queue.value[i])) i--
  if (i >= 0) startTrack(i)
}

export function seek(s) {
  if (pending) return
  s = Math.max(0, Math.min(s, dur.value || s))
  lastT = s
  pos.value = s
  if (stale) return
  lastPS = 0
  positionState()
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
export function jumpTo(index) { startTrack(index) }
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
  if (!t || !('mediaSession' in navigator)) return
  lastPS = 0
  try { navigator.mediaSession.setPositionState?.() } catch {}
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
function savePosition() {
  db.kvSet('player', { queue: queue.value.slice(0, 300), qi: qi.value, pos: pos.value, shuffle: shuffleOn.value, repeat: repeat.value, audioOnly: audioOnly.value })
}
const persist = debounce(savePosition, 800)
document.addEventListener('visibilitychange', () => {
  if (!current.value) return
  if (document.hidden) savePosition()
  lastPS = 0
  positionState()
})
pos.subscribe(() => persist())

export async function initPlayer() {
  const s = await db.kvGet('player')
  if (s?.queue?.length) {
    queue.value = s.queue
    qi.value = Math.min(s.qi, s.queue.length - 1)
    pos.value = s.pos || 0
    shuffleOn.value = !!s.shuffle
    audioOnly.value = !!s.audioOnly
    repeat.value = s.repeat || 'off'
    dur.value = current.value?.duration || 0
    if (current.value) updateMediaSession(current.value)
    stale = true // rien n'est chargé : « Lecture » chargera le titre
  }
  // Sur mobile, une file restaurée ne doit déclencher aucun lecteur vidéo.
  if (!mobile) setTimeout(schedulePrep, 300)
  addEventListener('pagehide', () => flushListen())
}

// En développement seulement : état lisible depuis la console pour les tests.
if (import.meta.env.DEV) window.__boum = { pos, dur, playing, mode, current, ytAd: yt.ytAd, audio, cover: () => cover }
