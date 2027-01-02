import { signal, computed, effect } from '@preact/signals'
import { offline, localIndex, getBlob, logPlay, upsertTrack, settings, tracks, setSetting } from './store.js'
import { prepareMix, restMix, checkMix, profile, mixActive } from './equalizer.js'
import { makeTone } from './audio-check.js'
import { db } from './db.js'
import { keyOf, debounce, isIOS, isHandheld } from './util.js'
import { moreLike, smartShuffle, separate } from './smart.js'
import { noteSkip } from './taste.js'
import * as deezer from './sources/deezer.js'
import * as audius from './sources/audius.js'
import * as jamendo from './sources/jamendo.js'
import * as archive from './sources/archive.js'
import { startSoundCloud, stopSoundCloud, scCommand } from './sources/soundcloud.js'
import * as yt from './youtube.js'
import { backgroundAudio, directAudio, forgetAudio } from './mobile-audio.js'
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
// La pochette suit la demande. L’historique, les paroles et le son restent
// associés à la piste réellement lue jusqu’au passage de relais.
export const pendingTrack = signal(null)
export const displayedTrack = computed(() => pendingTrack.value || current.value)
export const playing = signal(false)
export const pos = signal(0)
export const dur = signal(0)
export const loading = signal(false)
export const audioNeedsTap = signal(false)
export const audioOnly = signal(false)
export const mode = signal(null) // 'file' | 'stream' | 'native' | 'yt' | 'preview'
export const shuffleOn = signal(false)
export const repeat = signal('off') // off | all | one
export const volume = signal(1)
export const nowOpen = signal(false)
export const upNext = computed(() => queue.value.slice(qi.value + 1))
// Où en est la préparation d'un titre : 'ready' (démarrera sans pub), 'loading' (sa pub passe), sinon null.
// direct : fichier complet sans YouTube (Audius, Jamendo, fichier), il démarre tout de suite sans pub.
const hoverSearch = signal(null)
const nextSearch = signal(null)
// Titres survolés pendant qu'un autre charge : [{ t, keep }]. Le titre demandé passe toujours en premier,
// ceux-ci partent dès qu'il joue. keep : la souris est restée assez longtemps, on s'en souvient.
const hoverWait = signal([])
// Le titre qui suivra celui qu'on vient de demander.
function nextAfter() {
  const i = pendingTrack.value ? queue.value.indexOf(pendingTrack.value) : -1
  const [ni] = following(1, i > -1 ? i : qi.value)
  return ni != null ? queue.value[ni] : null
}
export function prepState(t) {
  if (t && hasDirectAudio(t)) return 'direct'
  if (!t || t.src === 'soundcloud') return null
  const id = t.src === 'youtube' ? t.yt : yt.knownVideo(t)
  const w = id && yt.warmSig.value.find((x) => x.id === id && x.state !== 'failed')
  if (w) return w.state
  if (hoverSearch.value === t.id || nextSearch.value === t.id || pendingTrack.value?.id === t.id || hoverWait.value.some(x => x.t.id === t.id)) return 'loading'
  // Changement de titre : le prochain est annoncé tout de suite, il part dès que la place est libre.
  if (!isHandheld() && id && id !== '-' && (pendingTrack.value || (loading.value && playing.value)) && nextAfter()?.id === t.id && goesToYt(t)) return 'loading'
  return null
}
// Titre à peine survolé : sa pub passe déjà, mais on ne l'affiche qu'au bout d'une seconde, avec l'anneau.
export function prepQuiet(t) {
  if (nextAfter()?.id === t.id) return false
  const id = t.src === 'youtube' ? t.yt : yt.knownVideo(t)
  const w = id && yt.warmSig.value.find((x) => x.id === id)
  return w ? !w.seen : hoverWait.value.some(x => x.t.id === t.id && !x.keep && !x.seen)
}
export function hoverSeen(t) {
  yt.markSeen(t.src === 'youtube' ? t.yt : yt.knownVideo(t))
  if (hoverWait.peek().some(x => x.t.id === t.id && !x.seen)) hoverWait.value = hoverWait.peek().map(x => x.t.id === t.id ? { ...x, seen: true } : x)
}
export const nextReady = computed(() => {
  const [ni] = following(1)
  const st = ni != null && prepState(queue.value[ni])
  return st === 'ready' || st === 'direct'
})

function newPlayer() {
  const el = new Audio()
  el.preload = 'auto'
  el.hidden = true
  el.setAttribute('playsinline', '')
  el.setAttribute('webkit-playsinline', '')
  document.body.appendChild(el)
  return el
}
const original = newPlayer()
const mixed = newPlayer()
mixed.crossOrigin = 'anonymous'
let audio = original

function selectPlayer(el) {
  if (audio !== el) {
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    audio = el
  }
  mixActive.value = el === mixed
  if (el === original) restMix()
}

// Un lecteur relié à Web Audio peut être suspendu par iOS. Conserver
// alors la même balise native pour toute la file, sans filtrer les titres.
export { backgroundAudio }
export function setBackgroundAudio(on) {
  if (!isHandheld()) return
  backgroundAudio.value = !!on
  try { localStorage.setItem('boum-background-audio', on ? '1' : '0') } catch {}
  if (on) yt.requestPhoneAudio()
  if (!on || !playing.value || stale) return
  if (engine === 'audio' && audio === mixed && !audio.paused) retryOriginal()
  else if (engine === 'yt' && !deferId) usePhoneAudio()
}
function useMix() {
  if (isHandheld() && (backgroundAudio.value || document.hidden)) return false
  return !yt.energySaver.value && profile.value !== 'original' && prepareMix(mixed, retryOriginal)
}

// Un serveur peut autoriser la lecture simple mais refuser Web Audio.
// Réessayer la même adresse sans CORS avant toute recherche ou autre source.
function retryOriginal() {
  if (audio !== mixed || stale || engine !== 'audio' || isPrimer() || !audio.getAttribute('src')) return
  const url = audio.src
  const time = audio.currentTime || pos.value
  playAudio(url, time, true)
}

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
requestPlayback()
window.addEventListener('pageshow', requestPlayback)
document.addEventListener('visibilitychange', requestPlayback)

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
const MODE_LABEL = { soundcloud: 'SoundCloud', file: 'Sur l’appareil', yt: 'Lecture intégrale', preview: 'Extrait 30 s' }
const SRC_NAME = { audius: 'Audius', jamendo: 'Jamendo', archive: 'Internet Archive' }
export const modeLabel = computed(() => {
  if (mode.value === 'native') return 'Audio intégral'
  if (mode.value === 'stream') return (audioMatch(current.value) ? 'Audius' : SRC_NAME[current.value?.src] || 'Streaming') + ' · complet'
  return MODE_LABEL[mode.value] || ''
})
// Sources qui donnent directement le fichier audio complet (pas de YouTube, donc pas de pub).
const DIRECT = ['local', 'audius', 'jamendo', 'archive']

let stale = false
let listenedTrack = null
function stopAudio(replacing = false) {
  mixActive.value = false
  restMix()
  clearTimeout(nativeTimer)
  audioNeedsTap.value = false
  audio.pause()
  if (!replacing && audio.hasAttribute('src')) {
    audio.removeAttribute('src')
    audio.load()
  }
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null }
}

// ---------- Historique ----------
function flushListen() {
  const t = listenedTrack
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
    load()
  }
}
const nativeFor = (t) => t && t.src !== 'soundcloud' && isHandheld() && directAudio(yt.knownVideo(t))
export const hasDirectAudio = (t) => !!localId(t) || (navigator.onLine && t?.src !== 'local' && (DIRECT.includes(t?.src) || !!audioMatch(t) || !!nativeFor(t)))
function streamSource(t) {
  if (!navigator.onLine) return null
  const match = audioMatch(t)
  const source = (match || t.src === 'audius') ? audius : t.src === 'jamendo' ? jamendo : t.src === 'archive' ? archive : null
  return source ? { kind: 'audio', url: source.streamUrl(match || t.id), mode: 'stream' } : null
}
const fileSource = (blob) => ({ kind: 'audio', url: URL.createObjectURL(blob), mode: 'file', blob: true })

async function resolve(t, token, bypassAudio) {
  const id = !bypassAudio && localId(t)
  if (id) {
    const b = await getBlob(id)
    if (b) return fileSource(b)
  }
  if (t.src === 'local') throw new Error('Ce fichier est sur un autre appareil')
  if (!navigator.onLine) throw new Error('Hors connexion : ce titre n’est pas téléchargé')
  const stream = !bypassAudio && streamSource(t)
  if (stream) return stream
  if (t.src === 'soundcloud') return { kind: 'soundcloud', mode: 'soundcloud' }
  if (t.src === 'youtube') return { kind: 'yt', id: t.yt, mode: 'yt' }
  if (yt.fullPlayback()) {
    if (isHandheld()) { yt.prepareApi(true); yt.openMeanwhile() }
    try {
      const id = yt.knownVideo(t) || await yt.findVideo(t)
      if (id) return { kind: 'yt', id, mode: 'yt' }
      if (token !== loadToken) return null
      yt.ytFailure.value = !yt.ytKey() ? 'Aucune clé YouTube pour ce nouveau titre' :
        yt.searchesOut() ? 'Recherches YouTube épuisées' : 'Aucune version complète trouvée'
    } catch (e) {
      if (token !== loadToken) return null
      yt.ytFailure.value = e instanceof TypeError ? 'Recherche YouTube inaccessible sur ce réseau' : e.message
      toast(yt.ytFailure.value + ' · essai de l’extrait')
    }
  }
  let url = t.preview
  if (t.src === 'deezer' && !url) url = await deezer.freshPreview(t.id).catch(() => null)
  if (!url) throw new Error(yt.ytFailure.value || 'Aucune source disponible pour ce titre')
  return { kind: 'audio', url, mode: 'preview' }
}

// « Réessayer » sur un extrait : nouvelle recherche de la version complète. Si elle manque encore, on dit pourquoi.
export async function retryFull() {
  const t = current.value
  if (!t || mode.value !== 'preview') return
  yt.forgetMiss(t)
  await load()
  if (current.value === t && mode.value === 'preview') toast(yt.ytFailure.value || 'Aucune version complète trouvée', { ms: 5000 })
}

// Reprendre uniquement une demande récente, encore active, au premier plan.
let networkWait = null
function waitForNetwork(token) {
  networkWait = { token, until: Date.now() + 30000 }
  loading.value = true
  toast('Hors connexion. Reprise si le réseau revient dans les 30 s.', {
    ms: 6000, action: { label: 'Annuler', run: () => { if (networkWait?.token === token) handoff() } }
  })
  setTimeout(() => {
    if (networkWait?.token !== token) return
    networkWait = null
    loading.value = false
  }, 30000)
}
function resumeNetwork() {
  if (!networkWait || document.hidden || !navigator.onLine) return
  const { token, until } = networkWait
  networkWait = null
  if (token !== loadToken) return
  loading.value = false
  if (Date.now() <= until) load(pos.value)
}
addEventListener('online', resumeNetwork)

let retriedVideo = 0
let playedTicks = 0
let replacedVideo = null
let retriedPreview = false
let audioAttempt = 0
let nativeTimer
let nativeBackup = false
let nextFile = null
let nextFileId = null

// Un seul fichier local en mémoire. Le passage au suivant se fait dans
// l’événement « ended », sans réveiller IndexedDB lorsque l’écran est éteint.
function prepareFile(id) {
  if (id === nextFileId) return
  nextFileId = id
  nextFile = null
  if (id) getBlob(id).then(blob => { if (id === nextFileId) nextFile = blob }).catch(() => {})
}
async function load(start = 0, bypassAudio = false, requestedAt = performance.now()) {
  const t = current.value
  const token = ++loadToken
  networkWait = null
  retriedVideo = 0
  retriedPreview = false
  replacedVideo = null
  yt.ytFailure.value = ''
  timing = { at: requestedAt }
  endingFor = null
  stale = true
  flushListen()
  listenedTrack = t
  // Titre suivant déjà prêt dans le lecteur relais : on ne coupe pas l'ancien, le relais prend la main en fondu.
  const pre = t && !bypassAudio && !localId(t) && goesToYt(t) && yt.knownVideo(t)
  if (pre) yt.prioritizeVideo(pre)
  nativeBackup = false
  clearTimeout(nativeTimer)
  const local = t && !bypassAudio && localId(t)
  const prepared = local && nextFileId === local && nextFile
  // Lors d'un enchaînement direct, remplacer src dans la même action sans
  // décharger le lecteur audio entre les deux pistes sur l'écran verrouillé.
  const stream = t && !local && !bypassAudio && streamSource(t)
  const replace = !!prepared || !!stream || (!!pre && !!directAudio(pre) && preferPhoneAudio())
  stopAll(!!pre && yt.canPromote(pre) && (!directAudio(pre) || !preferPhoneAudio()), replace)
  curGaps.value = []
  curVideo.value = null
  if (!t) { stale = false; return }
  // Une ancienne file restaurée ne doit pas écraser une vidéo entre-temps trouvée.
  const saved = tracks.value[t.id]
  if (t.src === 'deezer' && saved && (saved.ytBad || (saved.yt && saved.yt !== '-'))) {
    const { yt, ytv, ytPick, ytBad, ytAlt, ytTitle } = saved
    upsertTrack(t, { yt, ytv, ytPick, ytBad, ytAlt, ytTitle })
  } else upsertTrack(t)
  loading.value = true
  pos.value = start
  dur.value = t.duration || 0
  requestPlayback()
  testPlayer?.pause()
  // Déverrouiller le bon lecteur pendant le geste, avant IndexedDB.
  if (local || (!bypassAudio && (DIRECT.includes(t.src) || audioMatch(t) || nativeFor(t)))) selectPlayer(useMix() ? mixed : original)
  audio.muted = false
  const known = !local && (bypassAudio || goesToYt(t)) && yt.knownVideo(t)
  if (!prepared && (local || (known && !directAudio(known)) ||
      (!known && t.src === 'deezer' && !audioMatch(t)))) primeAudio()
  updateMediaSession(t)
  persist()
  let src
  try {
    if (prepared) src = fileSource(prepared)
    else if (known) src = { kind: 'yt', id: known, mode: 'yt' }
    else src = stream || await resolve(t, token, bypassAudio)
  } catch (e) {
    if (token !== loadToken) return
    stopAll()
    if (!navigator.onLine && t.src !== 'local') {
      waitForNetwork(token)
      return
    }
    toast(e.message, { ms: 5000 })
    return
  }
  if (token !== loadToken) { if (src?.blob) URL.revokeObjectURL(src.url); return }
  stale = false
  mode.value = src.mode
  lastT = start
  if (src.kind === 'soundcloud') {
    engine = 'soundcloud'
    startSoundCloud(t, start, {
      volume: () => volume.value,
      ready: () => { loading.value = false },
      play: () => { playing.value = true; loading.value = false; updateMediaSession(t) },
      pause: () => { playing.value = false },
      duration: seconds => { dur.value = seconds; positionState() },
      time: seconds => {
        if (!Number.isFinite(seconds)) return
        tickListen(seconds)
        if (Math.abs(seconds - pos.value) < (yt.energySaver.value ? 1 : 0.3)) return
        pos.value = seconds
        positionState()
      },
      end: trackEnded,
      error: () => {
        playing.value = loading.value = false
        stale = true
        toast('SoundCloud ne peut pas lire ce titre ici.')
      }
    })
  } else if (src.kind === 'yt') {
    startVideo(t, src.id, start)
  } else {
    engine = 'audio'
    objectUrl = src.blob ? src.url : null
    playAudio(src.url, start)
  }
}

function startVideo(t, id, start = 0) {
  if (timing && timing.beforePlayer == null) timing.beforePlayer = performance.now() - timing.at
  curVideo.value = id
  const g = knownGaps(id)
  curGaps.value = g || []
  if (!g) gaps(id).then((x) => { if (curVideo.value === id) curGaps.value = x })
  if (!start && g && skipIntros()) start = introEnd(g)
  if (startNative(id, start)) return
  if (isPrimer()) stopAudio()
  engine = 'yt'
  const swap = !isHandheld() && yt.warmState(id) === 'ready'
  yt.ytLoad(id, start, t.duration, { track: t, fade: true })
  // Juste après la première note : au même instant, le nouveau lecteur retardait le son de 0,1 s (mesuré).
  const token = loadToken
  if (swap) setTimeout(() => { if (token === loadToken) nextNow() }, 200)
}
// Ordinateur : le titre prêt vient de prendre la main, le prochain se prépare dans la foulée. Attendre la
// confirmation du son coûtait 0,5 à 1,1 s à chaque passage (journal réel du 24/12/2026).
function nextNow() {
  if (stale || deferId || audioOnly.value || yt.energySaver.value || navigator.connection?.saveData || !navigator.onLine) return
  const n = queue.value[following(1)[0]]
  if (!n || !goesToYt(n) || localId(n)) return
  const id = n.src === 'youtube' ? n.yt : yt.knownVideo(n)
  if (!id) return findNext(n)
  if (id === '-') return
  yt.setWarmRoles(id)
  warmTrack(n, 'next')
}

// Garder le lecteur intégré en pause pendant le démarrage du flux.
// Si le serveur refuse le lien ou tarde à répondre, reprendre la même vidéo.
function preferPhoneAudio() {
  return !yt.ytShowVideo() || audioOnly.value || backgroundAudio.value || document.hidden
}
function startNative(id, start, backup = false) {
  const url = directAudio(id)
  if (!url || (!backup && !preferPhoneAudio())) return false
  nativeBackup = backup
  loading.value = true
  if (backup) yt.ytPause()
  else yt.ytStop()
  if (!backup || !playing.value) yt.releaseWarm(true)
  engine = 'audio'
  mode.value = 'native'
  playing.value = false
  const token = loadToken
  playAudio(url, start, isHandheld() && (document.hidden || backgroundAudio.value))
  clearTimeout(nativeTimer)
  nativeTimer = setTimeout(() => {
    if (token === loadToken && mode.value === 'native' && loading.value && !audioNeedsTap.value) audioFailed()
  }, 2400)
  return true
}

export function usePhoneAudio() {
  const id = curVideo.value
  if (!id || engine !== 'yt' || !directAudio(id)) return
  cancelDefer()
  startNative(id, yt.ytContent.value ? yt.ytTime() : pos.value, true)
}

function playAudio(url, start = 0, plain = false) {
  // Un extrait démarre sans geste : sur téléphone, garder la balise déjà déverrouillée.
  const locked = mode.value === 'preview' && isHandheld() && audio !== mixed
  selectPlayer(!plain && !locked && useMix() ? mixed : original)
  audio.muted = false
  const attempt = ++audioAttempt
  const token = loadToken
  loading.value = true
  audio.volume = volume.value
  audio.src = url
  if (start) audio.currentTime = start
  audio.play().catch((e) => {
    if (token !== loadToken || attempt !== audioAttempt || e.name === 'AbortError') return
    if (e.name === 'NotAllowedError') {
      if (mode.value === 'native' && nativeBackup && document.hidden && yt.ytVisible.value) {
        stopAudio()
        nativeBackup = false
        engine = mode.value = 'yt'
        yt.ytPlay()
        return
      }
      playing.value = loading.value = false
      audioNeedsTap.value = true
    } else audioFailed()
  })
}

function stopAll(keepYt = false, replacing = false) {
  stopSoundCloud()
  stopAudio(replacing)
  if (!keepYt) yt.ytStop()
  loading.value = false
  playing.value = false
  mode.value = null
}

// ---------- Événements audio ----------
function listen(event, handler) {
  for (const el of [original, mixed]) el.addEventListener(event, () => {
    if (audio === el) handler()
  })
}
listen('playing', () => {
  if (isPrimer() || stale || engine !== 'audio' || audio.paused) return
  requestPlayback()
  if (audio === mixed) {
    if (!prepareMix(mixed, retryOriginal)) return retryOriginal()
    checkMix(mixed, retryOriginal)
  }
  audioNeedsTap.value = false
  playing.value = true
  loading.value = false
  if (mode.value === 'native') {
    clearTimeout(nativeTimer)
    if (nativeBackup) yt.ytStop()
    nativeBackup = false
    completeStart(curVideo.value)
  }
  yt.releaseIdleVideo()
  updateMediaSession(current.value)
  positionState()
})
listen('pause', () => {
  if (engine === 'audio' && audio.paused) {
    if (audio === mixed) restMix()
    if (!audio.ended) playing.value = false
  }
})
listen('waiting', () => { if (!stale && !isPrimer() && engine === 'audio' && !audio.paused) loading.value = true })
listen('timeupdate', () => {
  if (isPrimer() || engine !== 'audio' || stale) return
  const t = audio.currentTime
  tickListen(t)
  // Les statistiques suivent chaque événement, l’interface seulement
  // quand la seconde change (encore moins souvent écran éteint).
  if (yt.energySaver.value && playing.value && !audio.paused && !audio.seeking &&
      Math.abs(t - pos.value) < (document.hidden ? 5 : 0.95)) return
  pos.value = t
  positionState()
})
listen('durationchange', () => { if (!isPrimer() && engine === 'audio' && isFinite(audio.duration)) dur.value = audio.duration })
listen('ended', () => { if (!isPrimer() && audio.ended && engine === 'audio') trackEnded() })
listen('error', () => {
  // Safari peut livrer l’erreur de la source retirée après le changement.
  if (!audio.error || audio.error.code === 1) return
  audioFailed()
})

async function audioFailed() {
  if (stale || isPrimer() || engine !== 'audio' || !audio.getAttribute('src')) return
  if (audio === mixed) return retryOriginal()
  const token = loadToken
  const t = current.value
  const src = audio.src
  const code = audio.error?.code
  ++audioAttempt
  stopAudio()
  playing.value = false
  if (mode.value === 'native' && curVideo.value) {
    const id = curVideo.value
    forgetAudio(id)
    yt.logEvent('flux audio indisponible, reprise du lecteur')
    if (audioOnly.value) {
      loading.value = false
      if (following(1).length) next(true)
      else { stale = true; toast('Aucun autre titre audio disponible') }
      return
    }
    engine = 'yt'
    mode.value = 'yt'
    loading.value = true
    if (nativeBackup && yt.ytVisible.value) { nativeBackup = false; yt.ytPlay() }
    else startVideo(t, id, pos.value)
    return
  }
  if (t?.src === 'deezer' && mode.value === 'preview' && !retriedPreview && navigator.onLine) {
    retriedPreview = true
    loading.value = true
    const fresh = await deezer.freshPreview(t.id, true).catch(() => null)
    if (token !== loadToken) return
    if (fresh && fresh !== src) {
      t.preview = fresh
      playAudio(fresh)
      return
    }
  }
  if (mode.value !== 'preview' && t?.src === 'deezer' && !audioOnly.value && navigator.onLine && yt.fullPlayback()) {
    load(0, true)
    return
  }
  loading.value = false
  stale = true
  const reason = mode.value === 'preview' ? [yt.ytFailure.value, 'Extrait Deezer indisponible'].filter(Boolean).join(' · ')
    : mode.value === 'file' ? 'Fichier illisible sur cet appareil' : 'Flux audio inaccessible'
  const failure = reason + (code ? ' (audio ' + code + ')' : '')
  yt.ytFailure.value = failure
  toast(failure, { ms: 5500 })
}

function videoFailure(code) {
  if (code === 'api') return 'Chargement du lecteur YouTube bloqué'
  if (code === 'timeout') return 'Le lecteur YouTube ne répond pas'
  if (code === 153) return 'YouTube ne reconnaît pas le site (153)'
  if (code === 101 || code === 150) return 'Lecture intégrée interdite par la chaîne (' + code + ')'
  if (code === 100) return 'Vidéo privée ou supprimée (100)'
  return 'Erreur du lecteur YouTube (' + code + ')'
}

function completeStart(id) {
  if (replacedVideo) {
    yt.rememberReplacement(current.value, replacedVideo, id)
    replacedVideo = null
  }
  yt.ytFailure.value = ''
  if (timing) lastStart.value = { full: performance.now() - timing.at, beforePlayer: timing.beforePlayer }
  timing = null
  // Éviter un état transitoire « en pause » qui détruirait les relais suspendus.
  playing.value = true
  loading.value = false
}

yt.on({
  pipError() { toast('Mini-fenêtre refusée par le navigateur. Essaie une piste audio dans Arrière-plan.') },
  audio(id, start) {
    if (stale || engine !== 'yt' || curVideo.value !== id || !preferPhoneAudio() || deferId || yt.pipActive.value) return
    // Le flux peut arriver après le début du morceau. Ne pas revenir au
    // début, réveiller un morceau en pause ou interrompre un choix en attente.
    if (playing.value && yt.ytContent.value) startNative(id, yt.ytTime(), true)
    else if (!yt.ytContent.value && loading.value) startNative(id, start, true)
  },
  started(id) {
    if (stale || engine !== 'yt' || !id || curVideo.value !== id) return
    requestPlayback()
    completeStart(id)
  },
  tick() {
    if (stale || engine !== 'yt') return
    if (yt.ytContent.value) {
      const t = yt.ytTime()
      // Téléphone : le titre joue vraiment. Une coupure plus tard ne compte pas comme un second échec du départ.
      if (retriedVideo && isHandheld() && t - pos.value > 0 && ++playedTicks > 20) retriedVideo = 0
      pos.value = t
      tickListen(t)
      const d = yt.ytDuration()
      if (d) dur.value = d
      if (playing.value) { skipGaps(); positionState() }
    } else if (!dur.value) dur.value = yt.ytDuration()
  },
  media(action, time) {
    if (engine !== 'yt') return
    if (action === 'play') systemPlay()
    if (action === 'pause') pause()
    if (action === 'nexttrack') next()
    if (action === 'previoustrack') prev()
    if (action === 'seekto' && Number.isFinite(time)) seek(time)
  },
  state(s) {
    if (engine !== 'yt' || stale) return
    if (s === 1 && yt.ytContent.value) { playing.value = true; loading.value = false; dur.value = yt.ytDuration() || dur.value }
    else if (s === 2 && yt.ytContent.value) playing.value = false
    else if (s === 3 && !yt.ytContent.value) loading.value = true
    // Fin du morceau (et pas la fin d'une pub : là, la position du morceau est à 0).
    else if (s === 0 && yt.ytContent.value && yt.ytTime() > 1) trackEnded()
  },
  ad(on) {
    if (engine === 'yt' && on) { loading.value = true; playing.value = false }
  },
  async error(code) {
    if (engine !== 'yt' || stale) return
    // Le titre en cours lâche alors qu'un autre est demandé : passer à celui-là, sans relancer l'ancien.
    if (deferId) { deferId.finish(); return }
    const token = loadToken
    const t = current.value
    const id = curVideo.value
    const transient = [5, 153, 'api', 'timeout'].includes(code)
    // Téléphone : un second échec essaie une autre vidéo déjà connue du titre, sans recherche, avant l'extrait.
    const again = isHandheld() && retriedVideo === 1
    const retry = (!retriedVideo || again) && (transient || [2, 100, 101, 150].includes(code))
    retriedVideo++
    playedTicks = 0
    engine = 'audio'
    playing.value = false
    loading.value = true
    yt.ytStop(transient)
    if (transient && !navigator.onLine) {
      stale = true
      waitForNetwork(token)
      return
    }
    yt.ytFailure.value = videoFailure(code)
    if (retry) {
      if (code === 'timeout' && isHandheld()) toast('Chargement bloqué. Nouvelle tentative…')
      let alternative
      if (transient && !again) alternative = id
      else {
        try { alternative = await yt.replacementVideo(t, id, !again) }
        catch (e) { if (token === loadToken) yt.ytFailure.value += ' · ' + e.message }
      }
      if (token !== loadToken) return
      if (alternative) {
        if (alternative !== id) replacedVideo = id
        startVideo(t, alternative, alternative === id ? pos.value : 0)
        return
      }
    }
    curGaps.value = []
    curVideo.value = null
    const url = t?.preview || (t?.src === 'deezer' && await deezer.freshPreview(t.id).catch(() => null))
    if (token !== loadToken) return
    toast(yt.ytFailure.value + (url ? ' · extrait à la place' : ''), { ms: 5000 })
    if (!url) { loading.value = false; stale = true; mode.value = null; return }
    mode.value = 'preview'
    playAudio(url)
  }
})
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
        if (repeat.value === 'one') { endingFor = null; seek(0); return } // « Répéter 1 » : on reboucle
        if (sleepAt.value === -1) { trackEnded(); return } // minuteur « fin du titre »
        if (!deferId) next(true)
      }
      else seek(b)
      return
    }
  }
}

let endingFor = null
export const curVideo = signal(null) // vidéo YouTube du titre en cours
export const curGaps = signal([]) // ses passages sans musique : [[début, fin], …]

// Le titre où mène « Suivant » (même en « Répéter 1 » : la boucle ne vaut qu'à la fin du titre).
function following(n, base = qi.value) {
  const q = queue.value
  const pick = (ok) => {
    const indices = []
    for (let k = 1; k < q.length && indices.length < n; k++) {
      const i = base + k
      if (i >= q.length && repeat.value !== 'all') break
      if (!ok || ok(q[i % q.length])) indices.push(i % q.length)
    }
    return indices
  }
  if (audioOnly.value) return pick(hasDirectAudio)
  // Sans réseau : les titres présents sur l'appareil passent devant ceux qui ne peuvent pas jouer.
  const here = navigator.onLine ? [] : pick(localId)
  return here.length ? here : pick()
}
// Après un titre téléchargé, sans titre similaire à proposer (pas de réseau, ou Internet qui ne répond pas) :
// les autres titres de l'appareil, au lieu du silence.
function fromDevice(c) {
  if (!localId(c)) return []
  const have = new Set(queue.value.map(localId))
  const all = Object.values(tracks.value).filter((t) => offline.value.has(t.id) && t.id !== localId(c))
  const list = all.filter((t) => !have.has(t.id))
  return smartShuffle(list.length ? list : all, { before: c, session: heardNow.value })
}
// Réseau coupé : ajoutés d'avance, pour que le fichier soit prêt même écran verrouillé.
function fillFromDevice() {
  if (navigator.onLine || !playing.value || audioOnly.value || !settings.value.autoplay || repeat.value !== 'off') return
  if (following(1).some((i) => localId(queue.value[i]))) return
  const more = fromDevice(current.value)
  if (more.length) { queue.value = [...queue.value, ...more]; persist() }
}
effect(() => { if (playing.value && current.value) queueMicrotask(fillFromDevice) })
addEventListener('offline', () => {
  fillFromDevice()
  const [i] = following(1)
  if (playing.value && i != null) prepareFile(localId(queue.value[i]))
})
export const videoOf = (t) => yt.knownVideo(t) || (yt.recentMiss(t) ? '-' : null)
// Ce titre jouera-t-il en extrait de 30 s ? (pas de bonne vidéo, ou plus de recherche aujourd'hui)
export function excerptOnly(t) {
  if (!t || !navigator.onLine || DIRECT.includes(t.src) || localId(t) || audioMatch(t)) return false
  if (t.src === 'youtube' || t.src === 'soundcloud') return false
  if (!yt.fullPlayback()) return true
  const id = videoOf(t)
  return id === '-' || (!id && (!yt.ytKey() || yt.quotaOutNow()))
}
function goesToYt(t) {
  if (!t || t.src === 'soundcloud' || DIRECT.includes(t.src) || !navigator.onLine) return false
  if (localId(t) || audioMatch(t)) return false
  return t.src === 'youtube' ? !!t.yt : yt.fullPlayback()
}

// Changer de titre pendant qu'un autre joue (Suivant, un titre de la file, une recherche…) :
// le titre en cours continue pendant que la pub du nouveau passe en coulisses, sans le son,
// puis le nouveau prend la main en fondu. Si le titre en cours se termine avant, le relais est
// repris tel quel (sa pub continue sans recommencer).
let deferId = null
function cancelDefer() {
  deferId?.unsubscribe?.()
  deferId = null
  pendingTrack.value = null
}
// Téléphone en veille ou dans une autre app : ne rien charger. Sur ordinateur, Boum passe sa vie derrière
// d'autres fenêtres : sans préparation, chaque titre y repartait avec sa pub entière (5 à 15 s).
const asleep = () => document.hidden && isHandheld()
function deferUntilReady(t, run) {
  cancelDefer()
  if (!t || asleep() || !playing.value || loading.value || !navigator.onLine || !yt.fullPlayback()) return false
  if (!goesToYt(t) || localId(t)) return false
  const known = t.src === 'youtube' ? t.yt : yt.knownVideo(t)
  if (known === '-' || (known && ((directAudio(known) && preferPhoneAudio()) || yt.warmState(known) === 'ready'))) return false
  cancelHoverRequest()
  const token = { t, at: performance.now() }
  deferId = token
  yt.logEvent('clic ' + (known || t.title)) // le journal donne ainsi l'attente réelle, du clic au son
  pendingTrack.value = t
  const finish = token.finish = () => {
    if (deferId !== token) return
    cancelDefer()
    run(token.at)
  }
  // Un délai écoulé ne prouve pas que le titre est prêt. Le relais
  // signale lui-même la fin de la préparation ou un échec de lecture.
  const go = (id) => {
    if (deferId !== token) return
    if (!id || id === '-') { finish(); return }
    yt.prioritizeVideo(id)
    const g = knownGaps(id)
    const prepare = () => yt.ytWarm(id, g && skipIntros() ? introEnd(g) : 0, t.duration, 'hover', true)
    let retried = false
    prepare()
    if (yt.adWaiting(id)) shareWait()
    const transfer = () => {
      if (deferId !== token || yt.warmState(id) === 'loading') return
      if (yt.warmAdFailed(id) && playing.value) {
        // Une seule reprise sur un lecteur neuf, sans nouvelle recherche.
        if (!retried && !asleep()) {
          retried = true
          prepare()
          if (yt.warmState(id) === 'loading') return
        }
        cancelDefer()
        const generation = loadToken
        toast('Préparation interrompue. Le morceau actuel continue.', {
          ms: 6000, action: { label: 'Réessayer', run: () => {
            if (generation === loadToken && !deferId) playNow(t)
          } }
        })
        return
      }
      finish()
    }
    if (yt.warmState(id) !== 'loading') { transfer(); return }
    token.unsubscribe = yt.warmSig.subscribe(() => {
      if (yt.warmState(id) !== 'loading') queueMicrotask(transfer)
    })
  }
  // Vidéo pas encore en mémoire : on la cherche pendant que le titre en cours continue.
  if (known) go(known)
  else {
    if (isHandheld()) yt.prepareApi(true)
    yt.findVideo(t).then(go, finish)
  }
  return true
}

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

function startTrack(i, auto = false, from = current.value, force = false, requestedAt) {
  const t = queue.value[i]
  if (!t) return
  if (!force && !auto && t.id !== current.value?.id && deferUntilReady(t, at => {
    const j = queue.value.indexOf(t)
    if (j > -1) startTrack(j, false, current.value, true, at)
  })) return
  cancelDefer()
  cancelHoverRequest()
  noteHistory(t, from)
  if (!hasDirectAudio(t)) audioOnly.value = false
  qi.value = i
  if (!auto && playing.value && from?.id === t.id) { persist(); return }
  load(0, false, requestedAt)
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

function trackEnded() {
  if (stale) return // l'ancien titre finit pendant qu'on charge le nouveau : rien à faire
  if (sleepAt.value === -1) { sleepAt.value = 0; rewindPaused(); toast('Minuteur : bonne nuit, la musique est en pause', { icon: 'moon' }); return }
  if (deferId) { deferId.finish(); return }
  next(true)
}

// ---------- Commandes ----------
// « Aléatoire » : le tirage se fait dès le survol du bouton, pour préparer son premier titre. Le clic garde ce tirage.
let draw = null
export function drawFirst(list) {
  if (!list?.length) return null
  const same = draw && Date.now() - draw.at < 600000 && draw.from.length === list.length && draw.from.every((t, i) => t.id === list[i].id)
  if (!same) draw = { from: list, order: smartShuffle(list, { session: heardNow.value }), at: Date.now() }
  return draw.order[0]
}

export function playList(list, start = 0, opts = {}) {
  if (!list?.length) return
  let order = opts.shuffle && opts.random ? opts.order : null
  if (opts.shuffle && opts.random && !order) { drawFirst(list); order = draw.order }
  // Téléphone : « Aléatoire » part tout de suite, comme avant.
  const target = !order ? list[start] : isHandheld() ? null : order[0]
  if (!opts.now && target && target.id !== current.value?.id && deferUntilReady(target, requestedAt => playList(list, start, { ...opts, order, now: true, requestedAt }))) return
  cancelDefer()
  audioOnly.value = !!opts.audioOnly
  let l = list.slice()
  let i = start
  if (opts.shuffle) {
    const first = l[start] && !opts.random ? l[start] : null
    l = first ? [first, ...smartShuffle(l.filter((x) => x !== first), { before: first, session: heardNow.value })] : order ? order.slice() : smartShuffle(l, { session: heardNow.value })
    if (draw?.order === order) draw = null // le prochain « Aléatoire » refait un tirage
    i = 0
    shuffleOn.value = true
    origOrder = list.slice()
  } else {
    shuffleOn.value = false
    origOrder = null
  }
  const from = current.value
  queue.value = l
  startTrack(i, false, from, !!opts.now, opts.requestedAt)
}

export const playTrack = (t) => playList([t], 0)

export function playNow(t) {
  if (!t) return
  if (!current.value) { playList([t], 0); return }
  if (current.value.id === t.id) { cancelDefer(); play(); return }
  const q = queue.value
  const at = q.findIndex((x, i) => i > qi.value && x.id === t.id)
  if (at > -1) { jumpTo(at); return }
  if (deferUntilReady(t, requestedAt => {
    const nq = queue.value.slice()
    nq.splice(qi.value + 1, 0, t)
    queue.value = nq
    startTrack(qi.value + 1, false, current.value, true, requestedAt)
  })) return
  const nq = q.slice()
  nq.splice(qi.value + 1, 0, t)
  queue.value = nq
  startTrack(qi.value + 1)
}

export function handoff() {
  networkWait = null
  cancelHoverRequest()
  cancelDefer()
  yt.releaseWarm(true)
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
  cancelDefer()
  if (audioOnly.value) { audioOnly.value = false; persist(); return }
  const i = queue.value.findIndex((t, i) => i >= qi.value && hasDirectAudio(t))
  if (i < 0) { toast('Importe un fichier ou ajoute un flux audio complet à ta file.'); return }
  audioOnly.value = true
  yt.releaseWarm(true)
  if (i !== qi.value) startTrack(i, false, current.value, true)
  else if (mode.value === 'yt' && nativeFor(current.value)) usePhoneAudio()
  else if (!['file', 'stream', 'native'].includes(mode.value)) load()
  else if (!playing.value) play()
  persist()
  toast('Audio seul · les vidéos et les extraits seront sautés.')
}

export function resumeSound() {
  if (audioNeedsTap.value) yt.rememberSoundChoice()
  requestPlayback()
  if (!volume.value) setVolume(1)
  if (engine === 'yt') yt.enableSound(true)
  else if (!isPrimer() && audio.getAttribute('src')) {
    if (audio === mixed) prepareMix(mixed, retryOriginal)
    audio.muted = false
    audio.volume = volume.value
    audio.play().catch(() => { audioNeedsTap.value = true })
  }
}

export function toggle() {
  cancelDefer()
  if (!current.value) return
  if (yt.ytNeedsTap.value || audioNeedsTap.value) { resumeSound(); return }
  if (loading.value && !playing.value) { handoff(); return }
  if (stale) { load(pos.value); return }
  requestPlayback()
  if (engine === 'soundcloud') { scCommand(playing.value ? 'pause' : 'play'); return }
  if (engine === 'yt') {
    if (playing.value) { yt.ytPause(); playing.value = false; loading.value = false }
    else yt.ytPlay()
    return
  }
  if (!audio.getAttribute('src')) { load(pos.value); return }
  if (audio.paused && audio === mixed) prepareMix(mixed, retryOriginal)
  if (audio.paused) audio.play().catch((e) => { audioNeedsTap.value = e.name === 'NotAllowedError' })
  else audio.pause()
}
// L’écran verrouillé peut demander la reprise avant que le navigateur
// ait livré l’événement de pause. Une commande Lecture ne doit pas basculer en pause.
function systemPlay() {
  if (!current.value) return
  requestPlayback()
  if (stale) return play()
  if (engine === 'yt') return yt.ytPlay()
  if (engine === 'soundcloud') return scCommand('play')
  if (audio.paused && !isPrimer() && audio.getAttribute('src')) {
    if (audio === mixed) prepareMix(mixed, retryOriginal)
    audio.play().catch(e => { if (e.name === 'NotAllowedError') audioNeedsTap.value = true })
  }
}
export const play = () => { if (!playing.value && !loading.value) toggle() }
export const pause = () => {
  if (loading.value && !playing.value) handoff()
  else if (playing.value) toggle()
}

function rewindPaused() {
  flushListen()
  if (engine === 'yt') yt.ytPause()
  else if (engine === 'soundcloud') scCommand('pause')
  else audio.pause()
  playing.value = false
  seek(0)
}

function repeatCurrent() {
  seek(0)
  if (engine === 'soundcloud') scCommand('play')
  else if (engine === 'yt') yt.ytPlay()
  else audio.play().catch(() => {})
}

export async function next(auto = false) {
  if (auto && deferId) { deferId.finish(); return }
  if (auto && repeat.value === 'one') { repeatCurrent(); return }
  // Lecture auto coupée : on ne passe pas au titre suivant tout seul. Le titre fini revient au début,
  // en pause ; avec « Répéter », il recommence.
  if (auto && !settings.value.autoplay) {
    if (repeat.value !== 'off') { repeatCurrent(); return }
    rewindPaused(); return
  }
  // Passé dans les premières secondes : Boum le retient pour ses prochaines propositions.
  if (!auto && !deferId && playing.value && !loading.value && listened > 1 && listened < 20 && dur.value > 60) noteSkip(current.value, suggested.has(current.value?.id))
  const pendingIndex = deferId && !auto ? queue.value.indexOf(deferId.t) : -1
  const [followingIndex] = following(1, pendingIndex > qi.value ? pendingIndex : qi.value)
  if (followingIndex != null) { startTrack(followingIndex, auto); return }
  if (repeat.value === 'all' && current.value) { startTrack(qi.value, auto); return }
  if (!audioOnly.value && settings.value.autoplay && current.value) {
    const token = loadToken
    let more = await similarTo(current.value)
    if (loadToken !== token) return
    if (!more.length && auto) more = fromDevice(current.value)
    if (!audioOnly.value && more.length) { queue.value = [...queue.value, ...more]; startTrack(qi.value + 1, auto); return }
  }
  if (auto) rewindPaused()
}

// Relance le titre en cours depuis le début (après un changement de version).
export function replay() { if (current.value) load() }

// Revenir au dernier titre entendu : il reprend sa place juste avant le titre en cours.
function goBack() {
  let h = history.pop()
  while (audioOnly.value && h && !hasDirectAudio(h)) h = history.pop()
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
  if (deferId) { cancelDefer(); return }
  if (pos.value > 4 && Date.now() - startedAt > 5000) { seek(0); return }
  if (goBack()) return
  if (qi.value <= 0) { seek(0); return }
  if (qi.value <= 0) return
  let i = qi.value - 1
  while (audioOnly.value && i >= 0 && !hasDirectAudio(queue.value[i])) i--
  if (i >= 0) startTrack(i)
}

export function seek(s) {
  s = Math.max(0, Math.min(s, dur.value || s))
  lastT = s
  pos.value = s
  if (yt.energySaver.value) persist()
  if (stale) return
  lastPS = 0
  positionState()
  if (engine === 'soundcloud') scCommand('seekTo', Math.round(s * 1000))
  else if (engine === 'yt') yt.ytSeek(s)
  else if (audio.getAttribute('src')) audio.currentTime = s
}

export function setVolume(v) {
  volume.value = v
  audio.volume = v
  yt.ytVolume(v)
  if (engine === 'soundcloud') scCommand('setVolume', Math.round(v * 100))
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
  if (deferId?.t === queue.value[index]) cancelDefer()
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
export function clearUpNext() { cancelDefer(); queue.value = queue.value.slice(0, qi.value + 1); persist() }

export function toggleShuffle() {
  const cur = current.value
  if (!cur) { shuffleOn.value = !shuffleOn.value; return }
  if (!shuffleOn.value) {
    origOrder = queue.value.slice()
    const rest = smartShuffle(queue.value.filter((_, i) => i !== qi.value), { before: cur, session: heardNow.value })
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

// Titres ajoutés par la lecture automatique (pour savoir si un titre passé avait été choisi par Boum).
const suggested = new Set()
async function similarTo(t) {
  const list = await findSimilar(t)
  for (const x of list) suggested.add(x.id)
  return list
}
async function findSimilar(t) {
  try {
    if (!['audius', 'jamendo'].includes(t.src)) {
      const context = heardNow.value.slice(-8).map((x) => x.t).filter((x) => x.id !== t.id)
      return await moreLike(t, { queue: queue.value, context })
    }
    if (t.src === 'audius') {
      const r = await audius.trending(t.genre)
      const ids = new Set(queue.value.map((x) => x.id))
      return separate(r.filter((x) => !ids.has(x.id)).slice(0, 20), t)
    }
    if (t.src === 'jamendo' && jamendo.jamendoKey()) {
      const r = await jamendo.similar(t.id).catch(() => jamendo.popular())
      const ids = new Set(queue.value.map((x) => x.id))
      return separate(r.filter((x) => !ids.has(x.id)).slice(0, 20), t)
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
  if (now - lastPS < (yt.energySaver.value ? 10000 : 1000)) return
  lastPS = now
  try {
    if (dur.value > 0 && pos.value <= dur.value) navigator.mediaSession.setPositionState({ duration: dur.value, position: pos.value, playbackRate: 1 })
  } catch {}
}
if ('mediaSession' in navigator) {
  const set = (a, fn) => { try { navigator.mediaSession.setActionHandler(a, fn) } catch {} }
  set('play', () => systemPlay())
  set('pause', () => pause())
  set('previoustrack', () => prev())
  set('nexttrack', () => next())
  set('seekto', (e) => seek(e.seekTime))
  set('seekbackward', (e) => seek(pos.value - (e.seekOffset || 10)))
  set('seekforward', (e) => seek(pos.value + (e.seekOffset || 10)))
}
playing.subscribe((p) => { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = p ? 'playing' : 'paused' })

// ---------- Reprise après fermeture ----------
let lastSave = 0
function savePosition() {
  if (!current.value) return
  lastSave = Date.now()
  // Garder le titre actif dans la fenêtre sauvegardée, même après le 300e.
  const first = Math.max(0, Math.min(qi.value - 50, queue.value.length - 300))
  db.kvSet('player', {
    queue: queue.value.slice(first, first + 300), qi: qi.value - first, pos: pos.value,
    shuffle: shuffleOn.value, repeat: repeat.value, audioOnly: audioOnly.value
  }).catch(() => { /* Stockage temporairement indisponible. */ })
}
const persist = debounce(savePosition, 800)
function resumeSession() {
  if (document.hidden) return
  resumeNetwork()
  if (!stale && engine === 'yt' && (playing.value || loading.value)) yt.recoverPlayer()
}
addEventListener('pageshow', event => { if (event.persisted) resumeSession() })
document.addEventListener('visibilitychange', () => {
  if (!current.value) return
  if ((yt.energySaver.value || isHandheld()) && engine === 'audio' && !stale && !isPrimer() && audio.getAttribute('src')) pos.value = audio.currentTime
  if (document.hidden) {
    savePosition()
    cancelHoverRequest()
    const keepNext = playing.value && !navigator.connection?.saveData
    if (isHandheld() && playing.value && !deferId && !stale && engine === 'yt' && yt.ytContent.value && !yt.pipActive.value) {
      usePhoneAudio()
    }
    // Finir la préparation déjà engagée du prochain titre sur mobile.
    // Aucun nouveau lecteur masqué n’est créé à la mise en veille.
    if (!deferId && !keepNext) yt.releaseWarm()
  } else { resumeSession(); resumePreparations(); scheduleNext() }
  lastPS = 0
  positionState()
})
// En mode éco, un intervalle entre deux mesures supérieur au délai
// de persist() faisait réécrire toute la file à chaque mesure.
pos.subscribe(() => {
  if (!current.value) return
  if (!playing.value) persist()
  else if (Date.now() - lastSave >= (yt.energySaver.value ? 30000 : 15000)) savePosition()
})
function checkpoint() {
  if (!current.value) return
  if (engine === 'audio' && !stale && !isPrimer() && audio.getAttribute('src')) pos.value = audio.currentTime
  lastPS = 0
  positionState()
  savePosition()
}
playing.subscribe(on => { if (!on && !stale && !loading.value) checkpoint() })
addEventListener('pagehide', checkpoint)

export async function initPlayer() {
  // Une fois la page affichée, sans gêner son chargement.
  // Puis le titre laissé en attente se prépare, sans son : « Lecture » démarre tout de suite.
  if (!isHandheld()) setTimeout(() => yt.openPlayers().then(prepCurrent), 1200)
  else if (!navigator.connection?.saveData) setTimeout(() => prepCurrent(true), 1500)
  const s = await db.kvGet('player').catch(() => null)
  // Un choix effectué pendant la lecture IndexedDB reste prioritaire.
  if (!current.value && !loadToken && Array.isArray(s?.queue) && s.queue.length) {
    const index = Number.isInteger(s.qi) && s.qi >= 0 && s.qi < s.queue.length ? s.qi : 0
    const t = s.queue[index]
    if (!t?.id) return
    stale = true
    queue.value = s.queue
    qi.value = index
    pos.value = Number.isFinite(s.pos) && s.pos > 0 && (!t.duration || s.pos < t.duration) ? s.pos : 0
    shuffleOn.value = !!s.shuffle
    audioOnly.value = !!s.audioOnly
    repeat.value = s.repeat || 'off'
    dur.value = current.value?.duration || 0
    if (current.value) updateMediaSession(current.value)
    if (!audioOnly.value && yt.fullPlayback() && goesToYt(current.value) && yt.knownVideo(current.value)) yt.prepareApi()
    positionState()
  }
}
addEventListener('pagehide', () => flushListen())

// En développement seulement : état lisible depuis la console pour les tests.
if (import.meta.env.DEV) window.__boum = { pos, dur, playing, mode, current, ytAd: yt.ytAd, ytContent: yt.ytContent, ytNeedsTap: yt.ytNeedsTap, get audio() { return audio }, queue, qi, loading, setVolume, following, knownVideo: yt.knownVideo, goesToYt, playList, next, startTrack, seek, playNow, jumpTo, prev, hoverPrep, prepState }

// ---------- Préparation du titre suivant ----------
// Pendant qu'un titre joue, le suivant charge sa vidéo dans un lecteur caché : sa pub passe en
// coulisses et il démarrera tout de suite, en fondu. Pas d'extrait d'attente.
const searchedNext = new Set()
let moreFor = null
// Le survol prolongé est un choix explicite. findVideo consulte la famille
// avant la recherche et partage la même requête avec un éventuel clic.
let hoverRequest = null
function cancelHoverRequest() {
  hoverRequest = null
  hoverSearch.value = null
}
// La souris quitte le titre. Après une seconde dessus (seen), l'anneau l'a promis : on le garde.
export function hoverEnd(seen) {
  const list = hoverWait.peek()
  if (list.some(x => !x.keep)) hoverWait.value = list.flatMap(x => x.keep ? [x] : seen ? [{ ...x, keep: true }] : [])
}
const waitFor = (t, seen) => {
  hoverWait.value = [...hoverWait.peek().filter(x => (x.keep || x.seen) && x.t.id !== t.id), { t, keep: false, seen }].slice(-4)
}
effect(() => {
  yt.warmSig.value // un lecteur se libère : le survolé en attente prend sa place
  if (loading.value || pendingTrack.value || !hoverWait.value.length) return
  queueMicrotask(() => {
    if (loading.value || deferId) return
    // Une recherche YouTube (quota) seulement si la souris est encore dessus.
    const go = hoverWait.peek().find(x => { const id = yt.knownVideo(x.t); return id ? yt.canWarm(id) : !x.keep })
    if (!go) return
    hoverWait.value = hoverWait.peek().filter(x => x !== go)
    hoverPrep(go.t, go.keep || go.seen)
  })
})
// Ordinateur : la pub du titre demandé est coupée, YouTube le retient encore 4 à 5 s. Rien ne l'accélère :
// le prochain et les titres survolés se préparent pendant ce temps, au lieu d'attendre qu'il joue.
const spareTime = () => {
  const t = pendingTrack.peek() || (loading.peek() ? current.peek() : null)
  return !isHandheld() && !!t && yt.adWaiting(t.src === 'youtube' ? t.yt : yt.knownVideo(t))
}
function shareWait() {
  if (!spareTime()) return
  const t = pendingTrack.peek() || current.peek()
  yt.prioritizeVideo(t.src === 'youtube' ? t.yt : yt.knownVideo(t), true)
  const n = nextAfter()
  if (n && !audioOnly.value && !yt.energySaver.value && !navigator.connection?.saveData) {
    if (goesToYt(n) && !localId(n) && !yt.knownVideo(n)) findNext(n)
    else { warmTrack(n, 'hover'); hoverSeen(n) }
  }
  const list = hoverWait.peek()
  for (const x of list) {
    const id = yt.knownVideo(x.t)
    if (!id || !yt.canWarm(id)) continue
    hoverWait.value = hoverWait.peek().filter(y => y !== x)
    warmTrack(x.t, 'hover')
    if (x.keep || x.seen) yt.markSeen(id)
  }
}
yt.adCut.subscribe(x => { if (x?.id) queueMicrotask(shareWait) })
let quotaTold = false
export async function hoverPrep(t, seen = false) {
  cancelHoverRequest()
  if (t?.src && t.id !== current.value?.id && t.id !== pendingTrack.value?.id && yt.fullPlayback() && yt.knownVideo(t) && spareTime()) {
    if (!yt.canWarm(yt.knownVideo(t))) return waitFor(t, seen)
    warmTrack(t, 'hover')
    if (seen) hoverSeen(t)
    return
  }
  if ((loading.value || deferId) && !isHandheld() && t?.src && t.id !== current.value?.id && t.id !== pendingTrack.value?.id &&
      goesToYt(t) && yt.fullPlayback() && yt.warmState(yt.knownVideo(t)) !== 'ready') {
    waitFor(t, seen)
  }
  if (loading.value || isHandheld() || document.hidden || !t?.src || t.id === current.value?.id ||
      !goesToYt(t) || !yt.fullPlayback() || deferId) return
  let id = yt.knownVideo(t)
  if (!id) {
    const request = hoverRequest = { t }
    hoverSearch.value = t.id
    try {
      id = await yt.findVideo(t)
    } catch { /* expliqué juste après si le quota est épuisé */ }
    finally { if (hoverRequest === request) hoverSearch.value = null }
    // Sans vidéo connue ni recherche possible, rien ne peut se préparer : le dire une fois.
    if (!id && hoverRequest === request && yt.quotaOutNow() && !quotaTold) {
      quotaTold = true
      toast('Les recherches YouTube du jour sont épuisées. Les titres jamais lancés se prépareront à partir de ' + yt.resetHour() + '.', { icon: 'info', ms: 7000 })
    }
    // Une ancienne réponse peut compléter la bibliothèque sans remplacer
    // le nouveau survol, ni interrompre un titre demandé entre-temps.
    if (hoverRequest !== request || !id || deferId || document.hidden ||
        t.id === current.value?.id || !goesToYt(t) || !yt.fullPlayback()) return
  }
  const [ni] = following(1)
  const next = ni != null && queue.value[ni]
  const role = next && yt.knownVideo(next) === id ? 'next' : 'hover'
  if (role === 'hover' && !yt.canWarm(id)) return waitFor(t, seen)
  const g = knownGaps(id)
  yt.ytWarm(id, g && skipIntros() ? introEnd(g) : 0, t.duration, role)
  if (seen) yt.markSeen(id)
}

// Un seul changement à l’entrée ou à la sortie de la fenêtre, sans minuterie de plus.
const ecoWindow = computed(() => yt.energySaver.value && dur.value > 0 && dur.value - pos.value <= 30)

// Attendre la fin de la bascule avant de rendre la priorité aux relais.
function resumePreparations() {
  if (deferId || !playing.value || loading.value || asleep()) return
  if (yt.energySaver.value && !ecoWindow.value) yt.releaseWarm(true)
  else yt.prioritizeVideo(null)
}
let nextTimer
yt.energySaver.subscribe(on => {
  if (on && !deferId) {
    yt.releaseWarm(true)
    if (engine === 'audio' && playing.value) yt.releaseIdleVideo()
  }
  else if (!on) scheduleNext()
})
effect(() => {
  if (!pendingTrack.value && !loading.value && playing.value) queueMicrotask(resumePreparations)
})
effect(() => {
  if (!yt.energySaver.value) return
  if (ecoWindow.value) scheduleNext()
  else queueMicrotask(resumePreparations)
})

// Réagir à la file et au début de la lecture plutôt que réveiller le téléphone
// toutes les 700 ms. L’action de l’utilisateur prime sur la préparation automatique.
function scheduleNext(ms = 90) {
  clearTimeout(nextTimer)
  if (!playing.value || loading.value || asleep() || deferId) return
  nextTimer = setTimeout(prepareNext, ms)
}
// Suivant en échec : nouvel essai un peu plus tard, sinon il faudrait attendre sa pub au changement de titre.
let nextSeen = ''
yt.warmSig.subscribe((list) => {
  const w = list.find((x) => x.role === 'next')
  const seen = w ? w.id + w.state : ''
  if (seen === nextSeen) return
  nextSeen = seen
  if (w?.state === 'failed') queueMicrotask(() => scheduleNext(31000))
})

function warmTrack(t, role, start, requested) {
  if (!t || !goesToYt(t) || localId(t)) return
  const id = t.src === 'youtube' ? t.yt : yt.knownVideo(t)
  if (!id || id === '-') return
  const g = knownGaps(id)
  yt.ytWarm(id, start || (g && skipIntros() ? introEnd(g) : 0), t.duration, role, requested)
}

// Boum vient d'être rouvert, rien ne joue : passer la souris sur « Lecture » prépare le titre.
// Sur téléphone, seulement à l'ouverture (auto) et jamais en mode éco.
export function prepCurrent(auto) {
  if (!stale || playing.value || loading.value || (isHandheld() && (auto !== true || yt.energySaver.value)) || document.hidden || deferId || audioOnly.value ||
      !navigator.onLine || !yt.fullPlayback()) return
  warmTrack(current.value, 'hover', pos.value)
}

// Téléphone : pas de survol possible. Ouvrir un album, une playlist ou un artiste prépare donc le titre
// de son bouton « Lire » : la pub passe pendant que l'on regarde la page. Jamais pendant l'écoute (le seul
// relais sert au suivant), jamais en mode éco, et jamais de recherche YouTube (quota).
// Ordinateur : pareil, même pendant l'écoute, mais dans un lecteur de secours (pageWarm). Le titre demandé,
// le suivant et le titre laissé en attente passent d'abord : 'busy' demande de réessayer un peu plus tard.
export function pagePrep(t) {
  if (!isHandheld()) return deskPrep(t)
  if (!t?.src || t.id === current.value?.id || playing.value || loading.value || deferId || document.hidden || audioOnly.value ||
      yt.energySaver.value || !navigator.onLine || !yt.fullPlayback() || navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType) ||
      (nativeFor(t) && preferPhoneAudio())) return
  warmTrack(t, 'hover')
}

function deskPrep(t) {
  if (!t?.src || t.id === current.value?.id || document.hidden || audioOnly.value || yt.energySaver.value || !navigator.onLine || !yt.fullPlayback() ||
      navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType) || !goesToYt(t) || localId(t)) return
  const id = t.src === 'youtube' ? t.yt : yt.knownVideo(t)
  if (!id) yt.quickFind(t) // la page ouverte trouve déjà la vidéo de son premier titre, et la liste de l'artiste
  if (!id || id === '-') return
  const c = current.value
  const first = stale && c && goesToYt(c) && !localId(c) && (c.src === 'youtube' ? c.yt : yt.knownVideo(c))
  if (loading.value || deferId || hoverWait.value.length || yt.warmSig.value.some(x => x.role === 'next' && x.state === 'loading') ||
      (first && first !== '-' && !['ready', 'failed'].includes(yt.warmState(first)))) return 'busy'
  const g = knownGaps(id)
  return yt.pageWarm(id, g && skipIntros() ? introEnd(g) : 0, t.duration)
}

// Trouver la vidéo du prochain titre. Ordinateur : aussi pendant que YouTube retient le titre demandé.
const nextFails = new Map()
function findNext(t) {
  const paid = yt.searchesLeft() > 10
  if (searchedNext.has(t.id) || !yt.ytKey() || (!paid && isHandheld())) return
  searchedNext.add(t.id)
  nextSearch.value = t.id
  // La famille et la chaîne de l'artiste d'abord : elles ne dépensent pas de recherche.
  const find = yt.quickFind(t, true).then((id) => id || (paid ? yt.findVideo(t) : null))
  find.then(() => {
    // Relire la file dès la réponse, sans attendre une seconde temporisation.
    clearTimeout(nextTimer)
    if (spareTime()) shareWait()
    else prepareNext()
  }, () => {
    // Réseau coupé ou YouTube muet : réessayer, trois fois au plus. Avant, ce titre n'était plus jamais préparé.
    const n = (nextFails.get(t.id) || 0) + 1
    nextFails.set(t.id, n)
    if (n < 4) setTimeout(() => { searchedNext.delete(t.id); scheduleNext() }, 20000)
  }).finally(() => {
    if (nextSearch.value === t.id) nextSearch.value = null
  })
}

// Vidéo trop courte pour être le titre : en chercher une autre, et préparer ou relancer ce qui l'attendait.
function replaceShort(id) {
  const c = current.value, asked = pendingTrack.value
  const list = new Map([...Object.values(tracks.value), ...queue.value, asked].filter(Boolean).map((t) => [t.id, t]))
  const dropped = [...list.values()].filter((t) => yt.dropShort(t, id)).map((t) => t.id)
  if (!dropped.length) return
  for (const x of dropped) searchedNext.delete(x)
  if (asked && dropped.includes(asked.id)) { cancelDefer(); yt.forgetWarm(id); playNow(asked); return }
  yt.forgetWarm(id)
  if (c && dropped.includes(c.id) && curVideo.value === id && !stale) load()
  else scheduleNext()
}
yt.wrongVideo.subscribe((w) => { if (w) queueMicrotask(() => replaceShort(w.id)) })

function prepareNext() {
  if (asleep() || deferId || !playing.value || loading.value) return
  // Le suivant se prépare aussi quand le titre en cours n'est pas YouTube (Audius, fichier, Jamendo…).
  if (!playing.value || loading.value || (engine === 'yt' && !yt.ytContent.value) || yt.ytAd.value || !yt.fullPlayback() || !navigator.onLine) return
  const [ni] = following(1)
  // Lecture auto : les titres similaires arrivent dans la file dès le début, pour préparer le suivant.
  if (ni == null && !audioOnly.value && settings.value.autoplay && repeat.value === 'off' && current.value && moreFor !== current.value.id) {
    const c = current.value
    moreFor = c.id
    similarTo(c).then((more) => {
      if (current.value !== c || following(1).length) return
      if (!more.length) more = fromDevice(c)
      if (more.length) { queue.value = [...queue.value, ...more]; persist() }
    }).catch(() => {})
    return
  }
  const t = ni != null ? queue.value[ni] : null
  if (!t || audioOnly.value || !goesToYt(t) || localId(t) || (nativeFor(t) && preferPhoneAudio())) return
  if ((yt.energySaver.value && !ecoWindow.value) || navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType)) return
  let id = t.src === 'youtube' ? t.yt : yt.knownVideo(t)
  if (!id) return findNext(t)
  if (id === '-') return
  if (!isHandheld()) yt.setWarmRoles(id)
  warmTrack(t, 'next')
  // Ordinateur : trouver aussi la vidéo des deux titres d'après, sans dépenser de recherche ni ouvrir de lecteur.
  // Passer plusieurs titres d'affilée ne perd plus le temps de la recherche.
  if (!isHandheld()) for (const i of following(3).slice(1)) {
    const x = queue.value[i]
    if (goesToYt(x) && !localId(x) && !yt.knownVideo(x)) yt.quickFind(x)
  }
}

effect(() => {
  const [index] = following(1)
  const t = index != null ? queue.value[index] : null
  const isPlaying = playing.value
  const local = isPlaying && t ? localId(t) : null
  // load() doit encore pouvoir consommer le fichier au changement d'index.
  queueMicrotask(() => prepareFile(local))
  if (!isPlaying) {
    clearTimeout(nextTimer)
    // Toucher « Lire » change la file un instant avant le chargement : attendre la fin du geste, sinon
    // la préparation en cours était jetée et la pub repartait de zéro.
    if (!loading.value && !stale) {
      cancelDefer()
      // Ordinateur : une pause ne jette rien. Avant, le suivant et les titres survolés repartaient de zéro
      // à la reprise, pub comprise (journal réel du 23/12/2026, 19 h 34). Téléphone : on libère, pour la batterie.
      queueMicrotask(() => {
        if (playing.value || loading.value || stale) return
        if (isHandheld() || !current.value) yt.releaseWarm()
        else yt.prioritizeVideo(null)
      })
    }
    return
  }
  if (t && !localId(t)) yt.knownVideo(t)
  scheduleNext()
})
