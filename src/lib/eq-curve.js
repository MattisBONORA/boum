import { bands, profiles } from './equalizer.js'

// Courbe affichée dans Réglages → Mixage audio : la vraie réponse des quatre filtres
// (mêmes formules que les BiquadFilterNode du navigateur). Affichage seulement, aucun effet sur le son.
const RATE = 48000
const LOW = Math.log10(30), HIGH = Math.log10(16000)

function coefficients([type, hz, q], db) {
  const A = 10 ** (db / 40), w = 2 * Math.PI * hz / RATE, c = Math.cos(w), s = Math.sin(w)
  if (type === 'peaking') {
    const a = s / (2 * q)
    return [1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A]
  }
  const k = type === 'lowshelf' ? 1 : -1
  const r = 2 * Math.sqrt(A) * s * Math.SQRT1_2
  return [
    A * (A + 1 - k * (A - 1) * c + r), k * 2 * A * (A - 1 - k * (A + 1) * c), A * (A + 1 - k * (A - 1) * c - r),
    A + 1 + k * (A - 1) * c + r, -k * 2 * (A - 1 + k * (A + 1) * c), A + 1 + k * (A - 1) * c - r
  ]
}

function power(x, y, z, w) {
  const re = x + y * Math.cos(w) + z * Math.cos(2 * w), im = y * Math.sin(w) + z * Math.sin(2 * w)
  return re * re + im * im
}

// Gain en dB d'un profil à une fréquence.
export function gainAt(key, hz) {
  const w = 2 * Math.PI * hz / RATE
  return bands.reduce((sum, band, i) => {
    const [b0, b1, b2, a0, a1, a2] = coefficients(band, profiles[key].db[i])
    return sum + 10 * Math.log10(power(b0, b1, b2, w) / power(a0, a1, a2, w))
  }, 0)
}

export const xOf = (hz, width) => (Math.log10(hz) - LOW) / (HIGH - LOW) * width

export function curvePath(key, width, height, range = 5, steps = 64) {
  let d = ''
  for (let i = 0; i <= steps; i++) {
    const y = height / 2 - gainAt(key, 10 ** (LOW + (HIGH - LOW) * i / steps)) / range * height / 2
    d += (i ? 'L' : 'M') + (i / steps * width).toFixed(1) + ' ' + y.toFixed(1)
  }
  return d
}
