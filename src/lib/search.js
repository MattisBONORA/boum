import * as deezer from './sources/deezer.js'
import { libraryTracks } from './store.js'
import { sleep } from './util.js'
import { cleanQuery, rankTracks, pickTop, unique, flat } from './search-rank.js'

// Recherche du catalogue. Une demande simple coûte autant qu'avant à Deezer ; une seconde ne part que pour une phrase,
// quelques-unes de plus seulement si rien n'est trouvé.
export async function smartSearch(q) {
  const clean = cleanQuery(q)
  const [raw, alt] = await Promise.all([deezer.search(q), clean ? deezer.search(clean).catch(() => null) : null])
  const asks = clean ? [q, clean] : [q]
  const mine = new Set(), artists = new Set()
  for (const t of libraryTracks.peek()) { mine.add(t.id); if (t.artistId) artists.add(t.artistId) }
  const ctx = { mine, artists }
  const pick = (key) => (raw[key].length ? raw[key] : alt?.[key] || [])
  let found = [...raw.tracks, ...(alt?.tracks || [])], note = !raw.tracks.length && alt?.tracks.length ? clean : ''
  if (!found.length) {
    // Un mot de trop ou introuvable : essayer sans lui, chacun à son tour.
    const w = flat(clean || q).split(' ')
    if (w.length > 1 && w.length < 9) {
      const tries = w.map((_, i) => w.filter((_, j) => j !== i).join(' ')).filter((x, i, l) => x.length > 1 && l.indexOf(x) === i).slice(0, 5)
      const lists = await Promise.all(tries.map((x) => deezer.searchTracks(x, 10).catch(() => [])))
      found = lists.flat()
      const best = lists.findIndex((l) => l.length)
      if (best > -1) note = tries[best]
    }
  }
  let tracks = rankTracks(found, asks, ctx)
  const people = [...pick('artists'), ...(alt && raw.artists.length ? alt.artists : [])].filter((a, i, l) => l.findIndex((x) => x.id === a.id) === i)
  const top = pickTop(people, tracks, asks)
  // Un artiste demandé : ses titres les plus écoutés d'abord, pas ceux qui portent un nom proche.
  if (top?.kind === 'artist') {
    const best = await Promise.race([deezer.artistTop(top.item.id, 12).catch(() => []), sleep(1200).then(() => [])])
    tracks = unique([...best, ...tracks], mine)
    people.sort((a, b) => (b.id === top.item.id) - (a.id === top.item.id))
  }
  return { tracks, artists: people, albums: pick('albums'), playlists: pick('playlists'), top, note }
}
