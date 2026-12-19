import { plays, tracks, likes } from './store.js'

/*
  Goûts appris pour Swipe, par artiste, gardés sur cet appareil.
  Ce qui fait monter un artiste : ❤, « Écouter en entier », un extrait écouté jusqu'au bout,
  et tes écoutes / coups de cœur dans Boum. Ce qui le fait baisser : un extrait zappé tout de suite.
*/
const KEY = 'boum-taste'
let mem = null
const load = () => { if (!mem) { try { mem = JSON.parse(localStorage.getItem(KEY) || '{}') } catch { mem = {} } mem.a ||= {}; mem.n ||= {} } return mem }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)) } catch {} }

export function nudge(t, delta) {
  if (!t?.artistId) return
  const m = load()
  m.a[t.artistId] = Math.max(-6, Math.min(30, (m.a[t.artistId] || 0) + delta))
  m.n[t.artistId] = t.artist
  save()
}

// Ce que l'extrait t'a fait : temps passé dessus (en secondes) et ce que tu as touché.
export function feedback(t, seconds, { liked, full } = {}) {
  if (full) nudge(t, 4)
  else if (liked) nudge(t, 3)
  else if (seconds >= 25) nudge(t, 1.5)
  else if (seconds >= 12) nudge(t, 0.5)
  else if (seconds < 3) nudge(t, -1)
  else if (seconds < 7) nudge(t, -0.3)
}

// Score de chaque artiste : Swipe + tes écoutes (les plus récentes comptent plus) + tes coups de cœur.
export function artistScores() {
  const s = { ...load().a }
  const ps = plays.value
  const from = Math.max(0, ps.length - 300)
  for (let i = from; i < ps.length; i++) {
    const a = tracks.value[ps[i].t]?.artistId
    if (a?.startsWith('dz:')) s[a] = (s[a] || 0) + 0.3 + 0.5 * ((i - from) / (ps.length - from))
  }
  for (const id of Object.keys(likes.value)) {
    const a = tracks.value[id]?.artistId
    if (a?.startsWith('dz:')) s[a] = (s[a] || 0) + 1.5
  }
  return s
}

// Tirage pondéré de n artistes parmi les mieux notés (un peu de hasard pour varier).
export function pickSeeds(n = 3) {
  const s = artistScores()
  const pool = Object.entries(s).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]).slice(0, 25)
  const out = []
  while (out.length < n && pool.length) {
    const total = pool.reduce((x, [, v]) => x + v, 0)
    let r = Math.random() * total
    const i = pool.findIndex(([, v]) => (r -= v) <= 0)
    out.push(pool.splice(Math.max(0, i), 1)[0][0])
  }
  return out
}

export const disliked = (artistId) => (load().a[artistId] || 0) <= -3
