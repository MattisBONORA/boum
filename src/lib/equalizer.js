import { signal } from '@preact/signals'
import limiterURL from './peak-limiter.js?url&no-inline'

// Fréquences fixes, corrections larges en dB. Pas de modification des fichiers.
export const profiles = {
  original: { name: 'Original', hint: 'Sans correction ni gain.', db: [0, 0, 0, 0], trim: 0 },
  balanced: { name: 'Équilibré', hint: 'Grave rond, voix légèrement en avant et aigus doux.', db: [1, -0.6, 0.8, 0.3], trim: -0.6 },
  techno: { name: 'Techno', hint: 'Kick et sous-grave renforcés, bas médiums allégés.', db: [3.4, -1.4, 0.6, 0.3], trim: -1.4 },
  vocal: { name: 'Voix', hint: 'Rap et chant plus présents, sans pousser les sifflantes.', db: [0.3, -1.1, 2, -0.5], trim: -0.7 }
}
export const bands = [['lowshelf', 96], ['peaking', 290, 0.85], ['peaking', 2350, 0.8], ['highshelf', 7800]]
export const profile = signal('balanced')
export const boost = signal(false)
export const boostDb = signal(3)
export const mixActive = signal(false)
try {
  // L’ancienne clé appartient aussi au Mix du jour. Ne jamais écraser sa liste.
  const saved = localStorage.getItem('boum-eq-profile') || localStorage.getItem('boum-mix')
  if (Object.hasOwn(profiles, saved)) {
    profile.value = saved
    if (!localStorage.getItem('boum-eq-profile')) localStorage.setItem('boum-eq-profile', saved)
  }
  if (localStorage.getItem('boum-mix-db') === '5') boostDb.value = 5
  boost.value = localStorage.getItem('boum-mix-boost') === '1'
} catch {}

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
  function apply(key, extra, instant = false) {
    const p = profiles[key]
    const bypass = key === 'original'
    const set = (param, value) => {
      if (instant) param.value = value
      else param.setTargetAtTime(value, ctx.currentTime, 0.018)
    }
    filters.forEach((f, i) => set(f.gain, p.db[i]))
    set(level.gain, 10 ** ((p.trim + (extra && !bypass ? boostDb.value : 0)) / 20))
    set(dry.gain, bypass ? 1 : 0)
    set(wet.gain, bypass ? 0 : 1)
  }
  if (!live) apply(initial, louder, true)
  return { apply, limiter }
}

let ctx, graph, pending, idle, failed = false
export function chooseMix(key, extra = boost.value, db = boostDb.value) {
  if (!Object.hasOwn(profiles, key)) return
  profile.value = key
  boostDb.value = db === 5 ? 5 : 3
  boost.value = !!extra
  graph?.apply(key, boost.value)
  try {
    localStorage.setItem('boum-eq-profile', key)
    localStorage.setItem('boum-mix-db', String(boostDb.value))
    localStorage.setItem('boum-mix-boost', extra ? '1' : '0')
  } catch {}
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
