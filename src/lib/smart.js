import { plays, tracks, likes } from './store.js'
import { artistScores, disliked, wasSkipped } from './taste.js'
import * as deezer from './sources/deezer.js'
import { keyOf, norm, shuffleArr } from './util.js'

/*
  Choix des titres : aléatoire, lecture automatique et base du Mix du jour.
  Règles communes :
  - jamais deux titres du même artiste à la suite quand c'est possible ;
  - ce qui vient d'être entendu passe après le reste ;
  - pas de remix, live, karaoké, version accélérée… dans les titres proposés ;
  - un artiste mal noté ou un titre passé récemment n'est plus proposé.
*/
const HOUR = 3600e3
export const mainArtist = (t) => norm((t.artist || '').split(/,|&| x | et | feat/i)[0]) || t.artistId || t.id

// Les mots « live », « remix »… comptent seulement dans la version ou entre parenthèses (« Live Forever » reste permis).
const ALT = /\b(live|en public|karaok\w*|cover|reprise|remix|mixed|sped ?up|speed ?up|slowed|reverb|nightcore|instrumental\w*|a ?cappella|8d|tribute|made famous|originally performed|commentary)\b/i
// Intros, interludes et sketchs d'album : trop courts ou sans intérêt hors de l'album.
const FILLER = /^(intro|outro|interlude|prelude|prélude|skit)\b/i
export const altVersion = (t) => FILLER.test(t.title || '') || (t.duration > 0 && t.duration < 75) || ALT.test((t.version || '') + ' ' + (/[([].*|\s[-–]\s.*/.exec(t.title || '')?.[0] || ''))

// Dernière écoute de chaque titre (id et « artiste|titre », pour reconnaître une autre édition).
export function lastHeard() {
  const m = new Map()
  for (const p of plays.value.slice(-2000)) {
    const ts = (p.ts || 0) + (p.ms || 0)
    if (ts > (m.get(p.t) || 0)) m.set(p.t, ts)
    const t = tracks.value[p.t]
    if (t) { const k = keyOf(t); if (ts > (m.get(k) || 0)) m.set(k, ts) }
  }
  return m
}
export const heardAt = (m, t) => Math.max(m.get(t.id) || 0, m.get(keyOf(t)) || 0)

// Écarte les titres d'un même artiste en gardant l'ordre autant que possible.
export function separate(list, before = null) {
  const rest = list.slice()
  const out = []
  let last = before ? mainArtist(before) : null
  while (rest.length) {
    const i = Math.max(0, rest.findIndex((t) => mainArtist(t) !== last))
    const t = rest.splice(i, 1)[0]
    last = mainArtist(t)
    out.push(t)
  }
  // Ce qui reste collé à la fin remonte dans le premier espace libre.
  for (let i = out.length - 1; i > 0; i--) {
    const a = mainArtist(out[i])
    if (mainArtist(out[i - 1]) !== a) continue
    const j = out.findIndex((x, n) => n > 0 && n < i - 1 && mainArtist(x) !== a && mainArtist(out[n - 1]) !== a)
    if (j < 1) break
    out.splice(j, 0, out.splice(i, 1)[0])
    i++
  }
  return out
}

// Aléatoire : tous les titres, chaque artiste réparti sur toute la file, l'entendu récemment plus loin.
export function smartShuffle(list, { before = null, session = [] } = {}) {
  if (list.length < 3) return shuffleArr(list)
  const seen = lastHeard()
  const now = Date.now()
  for (const h of session) if (h.ts > (seen.get(h.t.id) || 0)) seen.set(h.t.id, h.ts)
  const groups = new Map()
  for (const t of shuffleArr(list)) { const k = mainArtist(t); groups.has(k) ? groups.get(k).push(t) : groups.set(k, [t]) }
  const placed = []
  for (const g of groups.values()) {
    const step = 1 / g.length
    const off = Math.random() * step
    g.forEach((t, i) => {
      let at = off + i * step + (Math.random() - 0.5) * step * 0.5
      const ago = now - heardAt(seen, t)
      if (ago < 3 * HOUR) at = 0.6 + at * 0.4
      else if (ago < 24 * HOUR) at = 0.25 + at * 0.75
      placed.push({ t, at })
    })
  }
  return separate(placed.sort((a, b) => a.at - b.at).map((x) => x.t), before)
}

// Note des titres venus de plusieurs sources : { list, w }. Un titre donné par plusieurs sources monte.
export function rank(sources, { exclude = [], rnd = Math.random, noise = 0.3, restHours = 24 } = {}) {
  const seen = lastHeard()
  const now = Date.now()
  const taste = artistScores()
  const out = new Set()
  for (const t of exclude) { out.add(t.id); out.add(keyOf(t)) }
  const found = new Map()
  for (const { list, w, kind } of sources) {
    list.forEach((t, i) => {
      if (!t?.id || !t.title || out.has(t.id) || out.has(keyOf(t)) || altVersion(t) || disliked(t.artistId) || wasSkipped(t.id)) return
      const ago = now - heardAt(seen, t)
      if (ago < restHours * HOUR) return
      const k = keyOf(t)
      const add = w * (1 - Math.min(i, 40) / 80)
      const old = found.get(k)
      if (old) { old.s += add * 0.7; return }
      const a = taste[t.artistId] || 0
      let s = add + 0.5 * Math.tanh(a / 5)
      if (likes.value[t.id]) s += 0.25
      if (ago < 96 * HOUR) s -= 0.4
      s += 0.15 * Math.min(1, (t.rank || 0) / 900000)
      found.set(k, { t, s, kind })
    })
  }
  return [...found.values()]
    .map((x) => ({ ...x, s: x.s - noise * Math.log(-Math.log(Math.min(0.999, Math.max(0.001, rnd())))) }))
    .sort((a, b) => b.s - a.s)
}

export function capArtists(ranked, n, per = 2) {
  const count = new Map()
  const out = []
  for (const x of ranked) {
    const a = mainArtist(x.t)
    if ((count.get(a) || 0) >= per) continue
    count.set(a, (count.get(a) || 0) + 1)
    out.push(x)
    if (out.length >= n) break
  }
  return out
}

const quiet = (p) => p.catch(() => [])

// Artiste Deezer d'un titre venu d'ailleurs (fichier, vidéo, SoundCloud…), par son nom exact.
async function deezerArtist(t) {
  if (t.artistId?.startsWith('dz:')) return t.artistId
  const name = (t.artist || '').split(/,|&| x | feat/i)[0].trim()
  if (!name) return null
  const r = await quiet(deezer.searchArtists(name, 3))
  return r.find((a) => norm(a.name) === norm(name))?.id || null
}

/*
  Suite automatique : proche du titre en cours, mais aussi de ce qui a été choisi juste avant,
  avec quelques titres que tu connais déjà et aiment bien aller avec.
  `queue` : la file (jamais de doublon). `context` : les derniers titres entendus.
*/
export async function moreLike(t, { queue = [], context = [], n = 20 } = {}) {
  const main = await deezerArtist(t)
  if (!main) return []
  const others = [...new Set(context.map((x) => x.artistId).filter((a) => a?.startsWith('dz:') && a !== main && !disliked(a)))].slice(-2)
  const [radio, rel, ...more] = await Promise.all([
    quiet(deezer.radioFor(main)),
    quiet(deezer.related(main, 12)),
    ...others.map((a) => quiet(deezer.radioFor(a)))
  ])
  const near = shuffleArr(rel.filter((a) => !disliked(a.id)).slice(0, 8)).slice(0, 3)
  const tops = await Promise.all(near.map((a) => quiet(deezer.artistTop(a.id, 8))))
  const family = new Set([main, ...others, ...rel.map((a) => a.id)])
  const mine = shuffleArr(Object.values(tracks.value).filter((x) => x.src === 'deezer' && family.has(x.artistId) && (likes.value[x.id] || lastHeardIds().has(x.id)))).slice(0, 12)
  const ranked = rank([
    { list: radio, w: 1 },
    ...more.map((list) => ({ list, w: 0.65 })),
    ...tops.map((list) => ({ list: shuffleArr(list), w: 0.6 })),
    { list: mine, w: 0.7 }
  ], { exclude: [...queue, t] })
  let list = capArtists(ranked, n).map((x) => x.t)
  // Trop peu de choix (artiste rare) : la radio brute vaut mieux que le silence.
  if (list.length < 5) {
    const have = new Set([...queue, ...list, t].map(keyOf))
    list = [...list, ...radio.filter((x) => !have.has(keyOf(x)) && !disliked(x.artistId))].slice(0, n)
  }
  return separate(list, t)
}
const lastHeardIds = () => new Set(plays.value.slice(-2000).map((p) => p.t))
