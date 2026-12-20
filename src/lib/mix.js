import { signal } from '@preact/signals'
import { plays, tracks, likes } from './store.js'
import { pickSeeds, disliked } from './taste.js'
import * as deezer from './sources/deezer.js'

/*
  Mix du jour : 25 titres refaits chaque matin pour la personne connectée sur cet appareil.
  Environ 2/5 de valeurs sûres (ses titres les plus écoutés et ses coups de cœur, pas entendus depuis
  36 h) et 3/5 de découvertes (les meilleurs titres d'artistes proches de ceux qu'elle écoute).
  Chaque membre de la famille a donc le sien. Gardé jusqu'au lendemain sur l'appareil.
*/
const KEY = 'boum-mix'
const SIZE = 25
export const dailyMix = signal(null)
const today = () => new Date().toLocaleDateString('sv')

// Hasard « du jour » : le même toute la journée.
function rng(seed) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => { h = Math.imul(h ^ (h >>> 15), 1 | h); h ^= h + Math.imul(h ^ (h >>> 7), 61 | h); return ((h ^ (h >>> 14)) >>> 0) / 4294967296 }
}

let building = null
export function loadMix(force = false) {
  const day = today()
  if (!force && dailyMix.value?.day === day) return Promise.resolve(dailyMix.value)
  if (!force) {
    try {
      const m = JSON.parse(localStorage.getItem(KEY) || 'null')
      if (m?.day === day && m.tracks?.length) { dailyMix.value = m; return Promise.resolve(m) }
    } catch {}
  }
  if (!building) {
    building = build(day).then((m) => {
      if (m.tracks.length) { dailyMix.value = m; try { localStorage.setItem(KEY, JSON.stringify(m)) } catch {} }
      return m
    }).finally(() => { building = null })
  }
  return building
}

async function build(day) {
  const rnd = rng(day + ':' + plays.value.length % 7)
  const pick = (arr, n) => { const a = arr.slice(); const out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return out }

  // Valeurs sûres : écoutes (les récentes comptent plus) + coups de cœur, sauf ce qui a tourné depuis 36 h.
  const ps = plays.value.slice(-800)
  const since = Date.now() - 36 * 3600e3
  const justHeard = new Set(ps.filter((p) => (p.ts || 0) > since).map((p) => p.t))
  const score = new Map()
  ps.forEach((p, i) => score.set(p.t, (score.get(p.t) || 0) + 1 + i / ps.length))
  for (const id of Object.keys(likes.value)) score.set(id, (score.get(id) || 0) + 3)
  const known = [...score].filter(([id]) => !justHeard.has(id) && tracks.value[id]?.src)
    .sort((a, b) => b[1] - a[1]).slice(0, 60).map(([id]) => tracks.value[id])
  const fav = pick(known, 10)

  // Découvertes : artistes proches de tes artistes préférés, titres jamais écoutés.
  const heard = new Set(score.keys())
  const fresh = (l) => l.filter((t) => !heard.has(t.id) && !disliked(t.artistId))
  const disc = []
  await Promise.all(pickSeeds(4).map(async (seed) => {
    try {
      const rel = pick((await deezer.related(seed, 12)).filter((a) => !disliked(a.id)), 3)
      const tops = await Promise.all([seed, ...rel.map((a) => a.id)].map((id) => deezer.artistTop(id, 8).catch(() => [])))
      tops.forEach((l, i) => disc.push(...pick(fresh(l), i ? 2 : 1)))
    } catch {}
  }))
  if (fav.length + disc.length < 8) {
    try { disc.push(...pick(fresh((await deezer.chart(0)).tracks || []), SIZE)) } catch {}
  }

  // Mélange : une valeur sûre toutes les deux à trois découvertes, deux titres par artiste au plus.
  const a = pick(fav, fav.length), b = pick(disc, disc.length)
  const out = [], ids = new Set(), per = new Map()
  const add = (t) => {
    const k = (t.artist + '|' + t.title).toLowerCase()
    if (!t || ids.has(t.id) || ids.has(k) || (per.get(t.artist) || 0) >= 2) return
    ids.add(t.id); ids.add(k); per.set(t.artist, (per.get(t.artist) || 0) + 1); out.push(t)
  }
  while (out.length < SIZE && (a.length || b.length)) {
    if (b.length) add(b.shift())
    if (b.length && out.length % 5 !== 1) add(b.shift())
    if (a.length) add(a.shift())
  }
  return { day, tracks: out }
}
