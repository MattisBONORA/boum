import { signal, computed } from '@preact/signals'
import { offline, localIndex, getBlob, logPlay, upsertTrack, settings, tracks } from './store.js'
import { db } from './db.js'
import { keyOf, shuffleArr, debounce } from './util.js'
import * as deezer from './sources/deezer.js'
import * as audius from './sources/audius.js'
import * as yt from './youtube.js'
import { startAmbient, stopAmbient, ambientState } from './ambient.js'
import { toast } from '../components/toast.js'

/*
  Moteur de lecture. Pour chaque titre, on choisit la meilleure source :
    1. fichier sur l'appareil (importé ou téléchargé) → complet, hors connexion, écran verrouillé
    2. même titre présent dans tes fichiers → idem
    3. Audius → complet en streaming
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

const MODE_LABEL = { file: 'Sur l’appareil', stream: 'Audius · complet', yt: 'Lecture intégrale', preview: 'Extrait 30 s' }
export const modeLabel = computed(() => MODE_LABEL[mode.value] || '')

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

async function load(autoplay = true, start = 0) {
  const t = current.value
  const token = ++loadToken
  flushListen()
  coverStop(true)
  if (!t) { stopAll(); return }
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
    loading.value = false
    toast(e.message)
    if (queue.value.length > 1 && qi.value < queue.value.length - 1) setTimeout(() => next(true), 600)
    else playing.value = false
    return
  }
  if (token !== loadToken) { if (src.blob) URL.revokeObjectURL(src.url); return }
  mode.value = src.mode
  lastT = start
  if (src.kind === 'yt') {
    audio.pause()
    audio.removeAttribute('src')
    engine = 'yt'
    yt.ytLoad(src.id, start, t.duration)
    if (!autoplay) setTimeout(() => yt.ytPause(), 400)
  } else {
    if (engine === 'yt') yt.ytStop()
    engine = 'audio'
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = src.blob ? src.url : null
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
}

function stopAll() {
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
  if (engine !== 'audio') return
  pos.value = audio.currentTime
  tickListen(audio.currentTime)
  positionState()
})
audio.addEventListener('durationchange', () => { if (engine === 'audio' && isFinite(audio.duration)) dur.value = audio.duration })
audio.addEventListener('ended', () => { if (engine === 'audio') next(true) })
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
    else if (s === 0 && yt.ytTime() > 1) next(true)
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
  if (engine === 'yt' && yt.ytVisible.value && !yt.ytAd.value) {
    const t = yt.ytTime()
    pos.value = t
    tickListen(t)
    const d = yt.ytDuration()
    if (d) dur.value = d
  } else if (engine === 'yt' && yt.ytAd.value && !dur.value) {
    dur.value = yt.ytDuration()
  }
  if (playing.value && pos.value >= PREP_AFTER) prepareNext()
}, 300)

// ---------- Titre suivant préparé en coulisses ----------
// Après quelques secondes d'écoute, le lecteur YouTube de relais charge le titre suivant
// sans le son : sa pub passe pendant que tu écoutes celui-ci. Au changement de titre,
// le morceau démarre directement, sans pub. (Pas tout de suite : si tu zappes vite,
// on n'use pas le quota de recherches YouTube pour rien.)
const PREP_AFTER = 6
let prepFor = null

const nextTrack = computed(() => {
  if (repeat.value === 'one') return null // la boucle relance le même lecteur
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
  if (!goesToYt(n)) return yt.ytEnabled() ? 'ok' : null
  const id = n.src === 'youtube' ? n.yt : yt.pickedVideo(n) || tracks.value[n.id]?.yt || n.yt
  if (id === '-') return 'ok' // pas de bonne vidéo : ce sera l'extrait, sans pub
  const w = yt.ytNext.value
  if (!id || !w || w.id !== id) return 'risk'
  return w.state === 'ready' ? 'ok' : w.state === 'failed' ? 'risk' : 'prep'
})

// Ce titre passera-t-il par YouTube ? (même ordre de choix que resolve)
function goesToYt(t) {
  if (!t || t.src === 'local' || t.src === 'audius' || !navigator.onLine) return false
  if (offline.value.has(t.id)) return false
  const loc = localIndex.value.get(keyOf(t))
  if (loc && offline.value.has(loc.id)) return false
  return t.src === 'youtube' ? !!t.yt : yt.ytEnabled()
}

async function prepareNext(n = upcoming()) {
  const key = (current.value?.id || '') + '>' + (n?.id || '')
  if (prepFor === key) return
  prepFor = key
  // Fin de la file avec la lecture automatique : on ajoute dès maintenant les titres similaires
  // (au lieu d'attendre la fin), pour que le suivant soit préparé et sa pub passée en coulisses.
  if (!n && repeat.value !== 'one' && settings.value.autoplay && current.value && qi.value === queue.value.length - 1) {
    const cur = current.value
    try {
      const more = await similarTo(cur)
      if (more.length && current.value === cur && qi.value === queue.value.length - 1) {
        queue.value = [...queue.value, ...more]
        persist()
        n = more[0]
        prepFor = (cur.id || '') + '>' + (n.id || '')
      }
    } catch {}
  }
  if (!goesToYt(n)) return
  try {
    const id = n.src === 'youtube' ? n.yt : await yt.findVideo(n)
    if (id && prepFor === key) yt.ytPrepare(id, n.duration)
  } catch {}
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
  queue.value = l
  qi.value = i
  load(true)
}

export const playTrack = (t) => playList([t], 0)

export function toggle() {
  if (!current.value) return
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
  if (qi.value < queue.value.length - 1) { qi.value++; load(true); return }
  if (repeat.value === 'all' && queue.value.length) { qi.value = 0; load(true); return }
  if (settings.value.autoplay && current.value) {
    const more = await similarTo(current.value)
    if (more.length) { queue.value = [...queue.value, ...more]; qi.value++; load(true); return }
  }
  if (auto) { flushListen(); pause(); seek(0) }
}

// Relance le titre en cours depuis le début (après un changement de version).
export function replay() { if (current.value) load(true, 0) }

export function prev() {
  if (pos.value > 4 || qi.value <= 0) { seek(0); return }
  qi.value--
  load(true)
}

export function seek(s) {
  s = Math.max(0, Math.min(s, dur.value || s))
  lastT = s
  pos.value = s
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
}
export function addToQueue(list) {
  const items = [].concat(list)
  if (!current.value) { playList(items, 0); return }
  queue.value = [...queue.value, ...items]
  persist()
}
export function removeFromQueue(index) {
  if (index === qi.value) return
  const q = queue.value.slice()
  q.splice(index, 1)
  if (index < qi.value) qi.value--
  queue.value = q
  persist()
}
export function moveInQueue(from, to) {
  const q = queue.value.slice()
  const [x] = q.splice(from, 1)
  q.splice(to, 0, x)
  const cur = queue.value[qi.value]
  queue.value = q
  qi.value = q.indexOf(cur)
  persist()
}
export function jumpTo(index) { qi.value = index; load(true) }
export function clearUpNext() { queue.value = queue.value.slice(0, qi.value + 1); persist() }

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
    // Sa vidéo est déjà connue : on la prépare tout de suite, pub comprise, pour que
    // « Lecture » démarre le morceau directement.
    const t = current.value
    const id = t && yt.knownVideo(t)
    if (id && goesToYt(t)) setTimeout(() => { if (!playing.value && current.value === t) { prepFor = 'start>' + t.id; yt.ytPrepare(id, t.duration) } }, 2500)
  }
  addEventListener('pagehide', () => flushListen())
}

// En développement seulement : état lisible depuis la console pour les tests.
if (import.meta.env.DEV) window.__boum = { pos, dur, playing, mode, current, ytAd: yt.ytAd, audio, cover: () => cover }
