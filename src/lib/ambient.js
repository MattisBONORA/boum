// Nappe d'ambiance générée en direct (Web Audio, aucun fichier) : sert de fond
// sonore quand une pub est masquée et qu'aucun extrait n'est disponible.

let ctx = null
let master = null
let timer = null
let voices = []

// Accords doux (Cmaj9 → Am9 → Fmaj7 → G6), en Hz.
const CHORDS = [
  [130.81, 196.0, 246.94, 293.66, 329.63],
  [110.0, 164.81, 196.0, 246.94, 261.63],
  [87.31, 174.61, 220.0, 261.63, 329.63],
  [98.0, 146.83, 196.0, 246.94, 329.63]
]

function getCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    ctx = new AC()
  }
  return ctx
}

// iPhone : le son Web Audio doit être « débloqué » par un toucher.
if (typeof window !== 'undefined') {
  const unlock = () => { const c = getCtx(); if (c && c.state === 'suspended') c.resume().catch(() => {}) }
  addEventListener('pointerdown', unlock, { passive: true })
  addEventListener('keydown', unlock)
}

function playChord(i) {
  const c = ctx
  const now = c.currentTime
  const notes = CHORDS[i % CHORDS.length]
  const filter = c.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = 900
  filter.Q.value = 0.4
  filter.connect(master)
  const g = c.createGain()
  g.gain.setValueAtTime(0, now)
  g.gain.linearRampToValueAtTime(0.16, now + 1.6)
  g.gain.setValueAtTime(0.16, now + 3.6)
  g.gain.linearRampToValueAtTime(0, now + 5.6)
  g.connect(filter)
  const oscs = notes.flatMap((f, k) => [0, 1].map((side) => {
    const o = c.createOscillator()
    o.type = k === 0 ? 'sine' : 'triangle'
    o.frequency.value = f
    o.detune.value = side ? 6 : -6
    const vg = c.createGain()
    vg.gain.value = k === 0 ? 0.5 : 0.18
    o.connect(vg).connect(g)
    o.start(now)
    o.stop(now + 5.8)
    return o
  }))
  voices.push(...oscs)
  setTimeout(() => { voices = voices.filter((o) => !oscs.includes(o)) }, 6200)
}

export function startAmbient(volume = 1) {
  const c = getCtx()
  if (!c || timer) return
  c.resume?.().catch(() => {})
  master = c.createGain()
  master.gain.setValueAtTime(0, c.currentTime)
  master.gain.linearRampToValueAtTime(0.55 * volume, c.currentTime + 1.2)
  master.connect(c.destination)
  let i = 0
  playChord(i++)
  timer = setInterval(() => playChord(i++), 4000)
}

// Pour le journal de diagnostic : '' (arrêtée), 'running' ou 'suspended' (son bloqué).
export const ambientState = () => (timer ? ctx?.state || '?' : '')

export function stopAmbient() {
  if (!timer) return
  clearInterval(timer)
  timer = null
  const m = master
  master = null
  if (m && ctx) {
    m.gain.cancelScheduledValues(ctx.currentTime)
    m.gain.setValueAtTime(m.gain.value, ctx.currentTime)
    m.gain.linearRampToValueAtTime(0, ctx.currentTime + 1)
    setTimeout(() => { try { m.disconnect() } catch {} }, 1200)
  }
}
