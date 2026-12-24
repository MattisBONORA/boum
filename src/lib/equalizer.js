import { signal } from '@preact/signals'
import limiterURL from './peak-limiter.js?url&no-inline'

// Le mix « Perso » : ce que donnent les curseurs de la console.
// Au-delà de 6 dB, YouTube demande le passe-pubs 1.17 (readMix) : les versions d'avant s'arrêtent à 6.
export const MAX_DB = 10
export const customMix = signal({ db: [0, 0, 0, 0], room: 0 })

// Fréquences fixes, corrections larges en dB. Pas de modification des fichiers.
// room : part de résonance, de 0 à 0,6.
export const profiles = {
  original: { name: 'Original', hint: 'Sans correction ni gain.', db: [0, 0, 0, 0], trim: 0 },
  balanced: { name: 'Équilibré', hint: 'Grave rond, voix légèrement en avant et aigus doux.', db: [4.5, -2.5, 3, 4], trim: 0 },
  techno: { name: 'Techno', hint: 'Kick et sous-grave renforcés, bas médiums allégés.', db: [9, -5, 2, 6], trim: 0 },
  vocal: { name: 'Voix', hint: 'Rap et chant plus présents, sans pousser les sifflantes.', db: [-2, -4, 8, 4], trim: 0 },
  rap: { name: 'Rap', hint: 'Basse ronde qui tape, voix bien devant.', db: [8.5, -4.5, 5, 3.5], trim: 0 },
  bass: { name: 'Basses', hint: 'Le grave à fond, sans noyer le reste.', db: [10, 2, -2.5, -1.5], trim: 0 },
  night: { name: 'Night', hint: 'Basse profonde, aigus feutrés, et le son qui résonne autour de toi.', db: [9.5, -2.5, 0, -6], trim: 0, room: 0.5 },
  custom: {
    name: 'Perso', hint: 'Ton mix à toi : bouge les curseurs.',
    get db() { return customMix.value.db },
    get room() { return customMix.value.room },
    get trim() { return Math.max(-1, -0.15 * Math.max(0, ...customMix.value.db)) }
  }
}
export const bands = [['lowshelf', 96], ['peaking', 290, 0.85], ['peaking', 2350, 0.8], ['highshelf', 7800]]
export const profile = signal('balanced')
export const boost = signal(false)
export const BOOSTS = [5, 8]
export const boostDb = signal(BOOSTS[0])
export const mixActive = signal(false)
try {
  const mine = JSON.parse(localStorage.getItem('boum-eq-custom') || 'null')
  if (mine?.db?.length === 4 && mine.db.every(Number.isFinite)) {
    customMix.value = { db: mine.db.map(x => Math.max(-MAX_DB, Math.min(MAX_DB, x))), room: Math.max(0, Math.min(0.6, mine.room || 0)) }
  }
} catch {}
try {
  // L’ancienne clé appartient aussi au Mix du jour. Ne jamais écraser sa liste.
  const saved = localStorage.getItem('boum-eq-profile') || localStorage.getItem('boum-mix')
  if (Object.hasOwn(profiles, saved)) {
    profile.value = saved
    if (!localStorage.getItem('boum-eq-profile')) localStorage.setItem('boum-eq-profile', saved)
  }
  // Le 24/12/2026, +3 est devenu +5 et +5 est devenu +8 (demande du propriétaire) : l'ancien choix suit.
  if ((localStorage.getItem('boum-mix-gain') || (localStorage.getItem('boum-mix-db') === '5' ? '8' : '')) === '8') boostDb.value = 8
  boost.value = localStorage.getItem('boum-mix-boost') === '1'
} catch {}

// Résonance (mix Night) : une pièce fabriquée par calcul, qui s'assombrit en s'éteignant.
// Les graves n'y entrent pas : ils restent nets et l'écho ne brouille pas la basse.
function makeRoom(ctx, from, to) {
  const rate = ctx.sampleRate, n = Math.round(rate * 2.4), wait = Math.round(rate * 0.024)
  const echo = ctx.createBuffer(2, n, rate)
  for (let c = 0; c < 2; c++) {
    const out = echo.getChannelData(c)
    let seed = 7919 + c * 104729, low = 0
    for (let i = wait; i < n; i++) {
      seed = (seed * 16807) % 2147483647
      const t = (i - wait) / rate
      low += ((seed / 1073741824 - 1) - low) * (0.10 + 0.42 * Math.exp(-t * 2.6))
      out[i] = low * Math.exp(-t * 2.9) * Math.min(1, t / 0.012) * Math.min(1, (n - i) / (rate * 0.1))
    }
  }
  const send = ctx.createGain(), cut = ctx.createBiquadFilter(), hall = ctx.createConvolver()
  send.gain.value = 0
  cut.type = 'highpass'
  cut.frequency.value = 210
  hall.buffer = echo
  from.connect(send).connect(cut).connect(hall).connect(to)
  return send
}

export async function makeMix(ctx, source, initial, louder, live = false) {
  // La lecture peut commencer avant que le module soit en cache.
  const dry = ctx.createGain()
  const delay = ctx.createDelay(0.1)
  delay.delayTime.value = 128 / ctx.sampleRate
  source.connect(delay).connect(dry).connect(ctx.destination)
  await ctx.audioWorklet.addModule(limiterURL)
  const limiter = new AudioWorkletNode(ctx, 'boum-peak', {
    channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2]
  })
  const filters = bands.map(([type, hz, q]) => {
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = Math.min(hz, ctx.sampleRate * 0.45)
    if (q) f.Q.value = q
    return f
  })
  const level = ctx.createGain()
  const wet = ctx.createGain()
  wet.gain.value = 0
  filters.reduce((node, filter) => node.connect(filter), source)
    .connect(level).connect(limiter).connect(wet).connect(ctx.destination)
  let send
  function apply(key, extra, instant = false) {
    const p = profiles[key]
    const bypass = key === 'original'
    const set = (param, value) => {
      if (instant) param.value = value
      else param.setTargetAtTime(value, ctx.currentTime, 0.018)
    }
    filters.forEach((f, i) => set(f.gain, p.db[i]))
    set(level.gain, 10 ** ((p.trim + (extra && !bypass ? boostDb.value : 0)) / 20))
    if (p.room && !send) send = makeRoom(ctx, level, limiter)
    if (send) set(send.gain, p.room || 0)
    set(dry.gain, bypass ? 1 : 0)
    set(wet.gain, bypass ? 0 : 1)
  }
  if (!live) apply(initial, louder, true)
  return { apply, limiter }
}

let ctx, graph, scope, pending, idle, failed = false
export function chooseMix(key, extra = boost.value, db = boostDb.value) {
  if (!Object.hasOwn(profiles, key)) return
  profile.value = key
  boostDb.value = db === 8 ? 8 : 5
  boost.value = !!extra
  graph?.apply(key, boost.value)
  try {
    localStorage.setItem('boum-eq-profile', key)
    localStorage.setItem('boum-mix-gain', String(boostDb.value))
    localStorage.setItem('boum-mix-boost', extra ? '1' : '0')
  } catch {}
}

// Un curseur bouge : le mix du moment devient la base de « Perso ».
export function tuneMix(change) {
  const from = profiles[profile.value]
  customMix.value = { db: [...from.db], room: from.room || 0, ...change([...from.db]) }
  chooseMix('custom')
  try { localStorage.setItem('boum-eq-custom', JSON.stringify(customMix.value)) } catch {}
}

// Niveaux du son en cours, pour l'affichage. Rien pour YouTube : son lecteur est fermé.
export function readLevels(out) {
  if (!mixActive.value || !scope || ctx.state !== 'running') return false
  scope.getByteFrequencyData(out)
  return true
}

// Lecteur distinct pour les sources CORS. Une balise reliée à Web Audio
// ne peut plus redevenir un lecteur natif en débranchant simplement le nœud.
export function prepareMix(element, fallback) {
  clearTimeout(idle)
  if (failed || !window.AudioContext || !window.AudioWorkletNode) return false
  try {
    if (!ctx) {
      ctx = new AudioContext({ latencyHint: 'playback' })
      ctx.onstatechange = () => {
        if (mixActive.value && ctx.state !== 'running' && !element.paused) fallback()
      }
      const source = ctx.createMediaElementSource(element)
      scope = ctx.createAnalyser()
      scope.fftSize = 2048
      scope.smoothingTimeConstant = 0.78
      source.connect(scope)
      pending = makeMix(ctx, source, profile.value, boost.value, true).then(chain => {
        graph = chain
        graph.apply(profile.value, boost.value)
        graph.limiter.onprocessorerror = () => { graph = null; failed = true; fallback() }
        return true
      }).catch(() => { failed = true; return false })
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {})
    return true
  } catch { failed = true; return false }
}

export function checkMix(element, fallback) {
  if (!mixActive.value || !ctx) return
  const verify = () => {
    if (mixActive.value && !element.paused && (!graph || ctx.state !== 'running')) fallback()
  }
  if (graph && ctx.state === 'running') return
  pending?.then(ok => { if (!ok) verify() })
  setTimeout(verify, 600)
}

export function restMix() {
  clearTimeout(idle)
  if (ctx) idle = setTimeout(() => {
    if (ctx.state === 'running') ctx.suspend().catch(() => {})
  }, 800)
}
