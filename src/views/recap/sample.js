import * as deezer from '../../lib/sources/deezer.js'
import { hash } from '../../lib/util.js'

// Données d'exemple pour l'aperçu du Récap (clairement signalées comme telles à l'écran).
const GENRES = ['Pop', 'Rap/Hip Hop', 'Électro', 'R&B', 'Rock', 'Variété française', 'Dance', 'Alternative']

const STATIC = [
  ['Nuit blanche', 'Les Satellites'], ['Lumière', 'Clara Nova'], ['Ventilo', 'MC Boréal'], ['Mirage', 'Les Satellites'],
  ['Sur la route', 'Atlas Club'], ['Néons', 'Clara Nova'], ['Plus haut', 'MC Boréal'], ['Vertige', 'Lou Rivage'],
  ['Été indien', 'Atlas Club'], ['Encore', 'Lou Rivage'], ['Zéro gravité', 'Kosmo'], ['Midnight', 'Kosmo'],
  ['Pluie d’or', 'Les Satellites'], ['Ciel ouvert', 'Nina Sol'], ['Boucle', 'MC Boréal'], ['Paname', 'Nina Sol'],
  ['Tempête', 'Les Volts'], ['Écho', 'Clara Nova'], ['Horizon', 'Atlas Club'], ['Grand bleu', 'Lou Rivage']
]

function rng(seed) {
  let s = seed >>> 0
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

export async function makeSample(year) {
  let pool = []
  try { pool = (await deezer.chart(0)).tracks.slice(0, 40) } catch {}
  if (pool.length < 12) {
    pool = STATIC.map(([title, artist], i) => ({ id: 'demo:' + i, src: 'demo', title, artist, artwork: '', duration: 180 + (i * 17) % 80 }))
  }
  const rand = rng(year * 7919)
  const tracks = {}
  for (const t of pool) tracks[t.id] = { ...t, genre: t.genre || GENRES[parseInt(hash(t.artist), 36) % GENRES.length] }
  // poids de type Zipf : quelques titres très écoutés, une longue traîne
  const order = pool.map((t) => t.id)
  const weights = order.map((_, i) => 1 / Math.pow(i + 1, 0.85))
  const wSum = weights.reduce((s, w) => s + w, 0)
  const pick = () => { let r = rand() * wSum; for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return order[i] } return order[0] }
  const season = [0.7, 0.7, 0.8, 0.85, 0.9, 1, 1.3, 1.2, 0.9, 0.95, 1.05, 1.15]
  const hourW = [0.4, 0.2, 0.1, 0.05, 0.05, 0.1, 0.4, 0.9, 1.1, 0.7, 0.6, 0.7, 1, 0.9, 0.7, 0.7, 0.9, 1.2, 1.4, 1.5, 1.6, 1.7, 1.5, 0.9]
  const hSum = hourW.reduce((s, w) => s + w, 0)
  const pickHour = () => { let r = rand() * hSum; for (let h = 0; h < 24; h++) { r -= hourW[h]; if (r <= 0) return h } return 20 }
  const now = Date.now()
  const plays = []
  for (let m = 0; m < 12; m++) {
    const n = Math.round(190 * season[m])
    const dim = new Date(year, m + 1, 0).getDate()
    for (let k = 0; k < n; k++) {
      const day = 1 + Math.floor(rand() * dim)
      const ts = new Date(year, m, day, pickHour(), Math.floor(rand() * 60)).getTime()
      if (ts > now) continue
      const id = pick()
      const dur = (tracks[id].duration || 200) * 1000
      plays.push({ i: 's' + plays.length, t: id, ts, ms: Math.round(dur * (0.65 + rand() * 0.35)), m: 'yt' })
    }
  }
  plays.sort((a, b) => a.ts - b.ts)
  const games = [
    { mode: 'classic', theme: 'top', score: 8200, correct: 9, total: 10, ts: new Date(year, 5, 12).getTime() },
    { mode: 'classic', theme: '2000', score: 6100, correct: 7, total: 10, ts: new Date(year, 8, 3).getTime() },
    { mode: 'party', theme: 'top', score: 5400, correct: 6, total: 10, ts: new Date(year, 10, 21).getTime() }
  ].filter((g) => g.ts <= now)
  return { plays, tracks, games }
}
