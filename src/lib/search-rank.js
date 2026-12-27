// Recherche : comprendre la demande (phrases, fautes, ordre des mots) et classer les réponses de Deezer.
// Sans réseau ni signaux : tout se teste dans tests/search.test.mjs.

export const flat = (s = '') => String(s).toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' et ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const tight = (s) => flat(s).replace(/ /g, '')
const words = (s) => flat(s).split(' ').filter(Boolean)
const SMALL = new Set('a au aux d de des du et l la le les ma mon the of un une y'.split(' '))
const weight = (w) => (SMALL.has(w) ? 0.25 : 1)

// « la chanson de gims avec le crime », « ninho jefe clip officiel » : Deezer n'y répond rien du tout.
const BEFORE = /^(je (veux|voudrais|cherche)( ecouter| entendre)?|(mets?|joue|lance)( moi)?|ecouter?|trouve( moi)?) (?=.)/
const KIND = /^((la|le|les|une?|du|de la) )?(chansons?|musiques?|sons?|titres?|morceaux?|clips?|paroles)( (de la|de l|de|du|des|d|qui s appelle|intitulee?))? (?=.)/
const AFTER = / (clip( officiel| video)?|audio( officiel)?|paroles|lyrics?( video)?|official( music)?( video| audio)?|version (complete|longue|officielle)|en entier|mp3|youtube|spotify|deezer)$/
const LINK = / (feat|ft|featuring|avec|par) /g
export function cleanQuery(q) {
  const first = flat(q)
  // Le genre une seule fois : « paroles paroles dalida » est une vraie chanson.
  let s = first.replace(BEFORE, '').replace(KIND, ''), last
  do { last = s; s = s.replace(AFTER, '').trim() } while (s !== last)
  s = (' ' + s + ' ').replace(LINK, ' ').replace(/ +/g, ' ').trim()
  return s && s !== first ? s : null
}

// Nombre de lettres à changer, ajouter, enlever ou échanger, arrêté à 3.
export function typos(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3
  let before = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1]))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1)
    }
    before = prev; prev = row
  }
  return Math.min(3, prev[b.length])
}
// Ressemblance de deux mots, de 0 à 1. `open` : dernier mot, peut-être encore en train d'être tapé.
export function alike(w, x, open) {
  if (w === x) return 1
  if (open && w.length > 1 && x.startsWith(w)) return 0.95
  if (w.length > 3 && x.startsWith(w)) return 0.85
  const n = Math.max(w.length, x.length), miss = n > 3 ? typos(w, x) : 3
  return miss === 1 ? 0.85 : miss === 2 && n > 6 ? 0.7 : 0
}
// Part des mots demandés que l'on retrouve, de 0 à 1.
export function cover(q, text) {
  const ask = words(q), have = words(text), all = have.join('')
  if (!ask.length) return 0
  let sum = 0, max = 0
  ask.forEach((w, i) => {
    const k = weight(w), open = i === ask.length - 1
    let best = w.length > 4 && all.includes(w) ? 0.95 : 0 // « redflag » pour « Red Flag »
    for (const x of have) best = Math.max(best, alike(w, x, open))
    sum += best * k; max += k
  })
  return sum / max
}

const OTHER = /\b(live|remix|remixx|karaok\w*|cover|reprise|instrumental\w*|acoustic|acoustique|sped|speed|slowed|reverb|nightcore|piano|8d|lullaby|tribute|made famous|originally performed|style of|medley|mashup|reponse a)\b/
const versionOf = (t) => flat((t.version || '') + ' ' + t.title).match(OTHER)?.[0] || ''
const titleOf = (t) => tight(String(t.title).replace(/[([](feat|ft|avec|with)\b.*?[)\]]/gi, ''))
const oneOf = (t) => tight(String(t.artist || '').split(',')[0]) + '|' + titleOf(t) + '|' + versionOf(t)

// Une seule fois chaque titre : celui déjà connu de la personne, sinon le plus écouté.
export function unique(list, mine) {
  const seen = new Map()
  for (const t of list) {
    const k = oneOf(t), old = seen.get(k)
    if (!old || (!mine?.has(old.id) && (mine?.has(t.id) || (t.rank || 0) > (old.rank || 0)))) seen.set(k, t)
  }
  return [...seen.values()]
}
const isExact = (t, q) => { const ask = tight(q), title = titleOf(t), artist = tight(t.artist); return title === ask || artist + title === ask || title + artist === ask }
export function scoreTrack(t, asks, ctx = {}, i = 0) {
  let best = 0, full = 0
  for (const q of asks) {
    const ask = tight(q), title = titleOf(t)
    const c = cover(q, t.title + ' ' + (t.version || '') + ' ' + t.artist)
    // Une faute n'efface pas le titre connu : « alor on danse » donne Stromae, pas un inconnu qui l'écrit ainsi.
    const exact = isExact(t, q) ? 1.5 : ask.length > 6 && typos(title, ask) === 1 ? 1.2 : 0
    const s = c * 3 + exact + cover(t.title, q) * 0.6 - (versionOf(t) && !OTHER.test(flat(q)) ? 1.2 : 0)
    if (s > best) best = s
    if (c > full) full = c
  }
  return { t, full, s: best + (t.rank || 0) / 1e6 * 1.6 + (ctx.mine?.has(t.id) ? 0.4 : 0) + (ctx.artists?.has(t.artistId) ? 0.3 : 0) - i * 0.01 }
}
export function rankTracks(list, asks, ctx) {
  const rows = unique(list, ctx?.mine).map((t, i) => scoreTrack(t, asks, ctx, i))
  // « chanson titanic » : Deezer connaît le lien avec « My Heart Will Go On », pas les mots. Garder son ordre.
  if (!rows.some((r) => r.full >= 0.6)) return rows.map((r) => r.t)
  rows.sort((a, b) => b.s - a.s)
  const good = rows.filter((r) => r.full >= 0.75).length
  return rows.filter((r) => good < 4 || r.full >= 0.35).map((r) => r.t)
}

// L'artiste demandé, même mal écrit (« aya nakamoura », « the weekend »). Un inconnu qui porte le nom d'un titre
// (« Alors on Danse », 2 800 fans) ne passe plus devant ce titre.
export function pickTop(artists, tracks, asks) {
  let who = null, power = 0
  for (const q of asks) for (const a of artists) {
    const name = tight(a.name), ask = tight(q), exact = name === ask
    if (!exact && !(ask.length > 4 && (a.fans || 0) >= 1e5 && typos(name, ask) <= (ask.length > 7 ? 2 : 1))) continue
    const p = Math.log10((a.fans || 0) + 1) + (exact ? 1 : 0)
    if (p > power) { power = p; who = a }
  }
  const first = tracks[0]
  // « artiste titre » en entier : c'est ce titre qui est demandé.
  if (first && isExact(first, asks[0]) && titleOf(first) !== tight(asks[0])) return { kind: 'track', item: first }
  const named = first && asks.some((q) => titleOf(first) === tight(q)) && (first.rank || 0) >= 2e5
  if (who && (named ? (who.fans || 0) >= 5e5 : (who.fans || 0) >= 1000 || !first)) return { kind: 'artist', item: who }
  return first ? { kind: 'track', item: first } : who ? { kind: 'artist', item: who } : null
}

// Ta bibliothèque : tous les mots, dans n'importe quel ordre, fautes comprises.
export const matches = (q, text) => cover(q, text) >= 0.8
