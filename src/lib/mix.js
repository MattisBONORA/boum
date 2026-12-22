import { signal } from '@preact/signals'
import { plays, tracks, likes } from './store.js'
import { pickSeeds, disliked, wasSkipped } from './taste.js'
import { rank, capArtists, separate, lastHeard, heardAt, altVersion, mainArtist } from './smart.js'
import { keyOf } from './util.js'
import * as deezer from './sources/deezer.js'

/*
  Mix du jour : 25 titres refaits chaque matin pour la personne connectée sur cet appareil.
  - 7 valeurs sûres : ses titres les plus écoutés et ses coups de cœur, au repos depuis 36 h ;
  - 3 retrouvailles : des titres aimés qu'elle n'a plus entendus depuis trois semaines ;
  - 12 titres proches : donnés par les radios de ses artistes et par leurs voisins. Un titre cité
    par plusieurs sources passe devant ;
  - 3 pépites : des voisins moins connus.
  Les titres d'un même univers se suivent, pour ne pas sauter sans arrêt d'un style à l'autre.
  Une découverte déjà proposée ces dix derniers jours ne revient pas, et les artistes de départ tournent.
*/
const KEY = 'boum-mix'
const PAST = 'boum-mix-past'
const VERSION = 2
const SIZE = 25
const DAY = 24 * 3600e3
export const dailyMix = signal(null)
const today = () => new Date().toLocaleDateString('sv')
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }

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
    const m = read(KEY)
    if (m?.v === VERSION && m.day === day && m.tracks?.length) { dailyMix.value = m; return Promise.resolve(m) }
  }
  if (!building) {
    building = build(day).then((m) => {
      if (m.tracks.length) {
        const { seeds, ...mix } = m
        dailyMix.value = mix
        write(KEY, mix)
        const past = (read(PAST) || []).filter((x) => x.day !== day)
        write(PAST, [...past, { day, seeds, keys: m.tracks.map(keyOf) }].slice(-10))
      }
      return m
    }).finally(() => { building = null })
  }
  return building
}

async function build(day) {
  const rnd = rng(day + ':' + plays.value.length % 7)
  const pick = (arr, n) => { const a = arr.slice(); const out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return out }
  const past = (Array.isArray(read(PAST)) ? read(PAST) : []).filter((x) => x.day !== day)
  const lately = new Set(past.slice(-2).flatMap((x) => x.keys || []))
  const proposed = new Set(past.flatMap((x) => x.keys || []))
  const now = Date.now()
  const seen = lastHeard()

  // Ce qu'elle connaît : écoutes (la moitié du poids tous les 30 jours) + coups de cœur.
  const score = new Map()
  const times = new Map()
  for (const p of plays.value.slice(-3000)) {
    score.set(p.t, (score.get(p.t) || 0) + 0.5 ** ((now - (p.ts || 0)) / (30 * DAY)))
    times.set(p.t, (times.get(p.t) || 0) + 1)
  }
  for (const id of Object.keys(likes.value)) score.set(id, (score.get(id) || 0) + 1.5)
  const known = [...score].map(([id, s]) => ({ t: tracks.value[id], s }))
    .filter(({ t }) => t?.src && t.title && !altVersion(t) && !disliked(t.artistId) && !wasSkipped(t.id) && !lately.has(keyOf(t)))
    .sort((a, b) => b.s - a.s)
  const ago = (t) => now - heardAt(seen, t)
  const one = (list, n) => capArtists(list, n).map((x) => x.t)
  const back = pick(one(known.filter(({ t }) => ago(t) > 21 * DAY && (likes.value[t.id] || (times.get(t.id) || 0) >= 3)), 20), 3)
  const backIds = new Set(back.map((t) => t.id))
  const fav = pick(one(known.filter(({ t }) => ago(t) > 1.5 * DAY && !backIds.has(t.id)), 28), 10 - back.length)

  // Découvertes. Les artistes de départ des deux derniers mix laissent leur place si possible.
  const tired = new Set(past.slice(-2).flatMap((x) => x.seeds || []))
  const all = pickSeeds(12, rnd)
  const seeds = [...all.filter((a) => !tired.has(a)), ...all.filter((a) => tired.has(a))].slice(0, 5)
  const heardIds = new Set(score.keys())
  const heardKeys = new Set([...score.keys()].map((id) => tracks.value[id]).filter(Boolean).map(keyOf))
  const fresh = (l) => l.filter((t) => !heardIds.has(t.id) && !heardKeys.has(keyOf(t)) && !proposed.has(keyOf(t)))
  const got = await Promise.all(seeds.map(async (seed) => {
    const [radio, rel] = await Promise.all([deezer.radioFor(seed).catch(() => []), deezer.related(seed, 15).catch(() => [])])
    return { radio, rel: rel.filter((a) => !disliked(a.id)) }
  }))
  // Un voisin commun à plusieurs de ses artistes correspond mieux à ses goûts.
  const near = new Map()
  for (const g of got) g.rel.forEach((a, i) => { const x = near.get(a.id) || { a, s: 0 }; x.s += 1 - i / 30; near.set(a.id, x) })
  for (const s of seeds) near.delete(s)
  const voisins = [...near.values()].sort((x, y) => y.s - x.s)
  const close = pick(voisins.slice(0, 10), 4).map((x) => x.a)
  const closeIds = new Set(close.map((a) => a.id))
  const small = pick(voisins.filter((x) => (x.a.fans || 0) > 500 && (x.a.fans || 0) < 200000 && !closeIds.has(x.a.id)).slice(0, 12), 4).map((x) => x.a)
  const top = (a, n) => deezer.artistTop(a.id, n).catch(() => [])
  const [tops, niche] = await Promise.all([Promise.all(close.map((a) => top(a, 10))), Promise.all(small.map((a) => top(a, 4)))])
  const opts = { rnd, exclude: [...fav, ...back] }
  // Univers d'un titre : l'artiste de départ dont la radio ou les voisins contiennent cet artiste.
  const world = (t) => {
    const byRadio = got.findIndex((g, i) => seeds[i] === t.artistId || g.radio.some((x) => x.artistId === t.artistId))
    return byRadio > -1 ? byRadio : got.findIndex((g) => g.rel.some((a) => a.id === t.artistId))
  }
  const gems = capArtists(rank(niche.map((l) => ({ list: fresh(l), w: 1 })), opts), 3, 1).map((x) => x.t)
  const gemKeys = new Set(gems.map(keyOf))
  const disc = capArtists(rank([
    ...got.map((g) => ({ list: fresh(g.radio), w: 1 })),
    ...tops.map((l) => ({ list: pick(fresh(l), 6), w: 0.8 }))
  ], opts).filter((x) => !gemKeys.has(keyOf(x.t))), SIZE).map((x) => x.t)
  if (fav.length + back.length + disc.length < 8) {
    try { disc.push(...pick(fresh((await deezer.chart(0)).tracks || []), SIZE)) } catch {}
  }

  // Ordre : on commence par un titre connu, puis une valeur sûre tous les deux à trois titres.
  const safe = pick([...fav, ...back], 10)
  const out = [], ids = new Set(), per = new Map()
  const add = (t) => {
    if (!t) return false
    const k = keyOf(t), a = mainArtist(t)
    if (ids.has(k) || (per.get(a) || 0) >= 2) return false
    ids.add(k); per.set(a, (per.get(a) || 0) + 1); out.push(t)
    return true
  }
  const take = (l) => { while (l.length) if (add(l.shift())) return true; return false }
  for (let i = 0; out.length < SIZE && (safe.length || disc.length || gems.length); i++) {
    if (i % 5 === 0 || i % 5 === 3) take(safe) || take(disc)
    else if (i % 8 === 6) take(gems) || take(disc)
    else take(disc) || take(gems) || take(safe)
  }
  // Univers voisins côte à côte, puis les titres sans univers répartis dans tout le mix.
  const tie = (a, b) => { const x = new Set([seeds[a], ...got[a].rel.map((r) => r.id)]); return [seeds[b], ...got[b].rel.map((r) => r.id)].filter((id) => x.has(id)).length }
  const left = seeds.map((_, i) => i)
  const path = left.length ? [left.splice(Math.floor(rnd() * left.length), 1)[0]] : []
  while (left.length) { left.sort((a, b) => tie(path[path.length - 1], b) - tie(path[path.length - 1], a)); path.push(left.shift()) }
  const flow = path.flatMap((w) => separate(out.filter((t) => world(t) === w)))
  const loose = out.filter((t) => world(t) < 0)
  const gap = (flow.length + loose.length) / loose.length
  loose.forEach((t, i) => flow.splice(Math.floor((i + 0.5) * gap), 0, t))
  return { v: VERSION, day, seeds, tracks: separate(flow) }
}
