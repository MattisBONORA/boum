import { jsonp } from '../jsonp.js'
import { sleep } from '../util.js'

// Catalogue mondial (métadonnées, pochettes, classements, extraits de 30 s) via l'API publique Deezer.
const API = 'https://api.deezer.com'
const cache = new Map()

export async function dz(path, params = {}, ttl = 15 * 60e3) {
  const qs = new URLSearchParams({ ...params, output: 'jsonp' })
  const url = `${API}${path}${path.includes('?') ? '&' : '?'}${qs}`
  const hit = cache.get(url)
  if (hit && Date.now() - hit.t < ttl) return hit.v
  let res = await jsonp(url)
  if (res?.error?.code === 4) { await sleep(1500); res = await jsonp(url) } // quota : on réessaie
  if (res?.error) throw new Error(res.error.message || 'Erreur catalogue')
  cache.set(url, { t: Date.now(), v: res })
  return res
}

const raw = (id) => String(id).replace(/^dz:/, '')
const year = (d) => (d || '').slice(0, 4) || undefined

export function mapTrack(t, alb) {
  const a = t.album || alb || {}
  return {
    id: 'dz:' + t.id,
    src: 'deezer',
    title: t.title_short || t.title,
    version: t.title_version || undefined,
    artist: t.artist?.name || alb?.artist?.name || '',
    artistId: t.artist ? 'dz:' + t.artist.id : alb?.artist ? 'dz:' + alb.artist.id : undefined,
    artistPicture: t.artist?.picture_xl || undefined,
    album: a.title || '',
    albumId: a.id ? 'dz:' + a.id : undefined,
    artwork: a.cover_xl || a.cover_big || alb?.cover_xl || '',
    duration: t.duration || 0,
    explicit: !!t.explicit_lyrics,
    preview: t.preview || '',
    link: t.link || `https://www.deezer.com/track/${t.id}`,
    genre: alb?.genres?.data?.[0]?.name,
    year: year(alb?.release_date || t.release_date),
    isrc: t.isrc,
    rank: t.rank
  }
}

export const mapAlbum = (a) => ({
  id: 'dz:' + a.id,
  kind: 'album',
  title: a.title,
  artist: a.artist?.name || '',
  artistId: a.artist ? 'dz:' + a.artist.id : undefined,
  artwork: a.cover_xl || a.cover_big || '',
  year: year(a.release_date),
  type: a.record_type,
  nb: a.nb_tracks,
  genre: a.genres?.data?.[0]?.name,
  explicit: a.explicit_lyrics
})

export const mapArtist = (a) => ({
  id: 'dz:' + a.id,
  kind: 'artist',
  name: a.name,
  picture: a.picture_xl || a.picture_big || '',
  fans: a.nb_fan
})

export const mapPlaylist = (p) => ({
  id: 'dz:' + p.id,
  kind: 'playlist',
  title: p.title,
  artwork: p.picture_xl || p.picture_big || '',
  nb: p.nb_tracks,
  by: p.user?.name || p.creator?.name || 'Deezer',
  desc: p.description
})

export async function search(q) {
  const [tr, al, ar, pl] = await Promise.all([
    dz('/search/track', { q, limit: 30 }),
    dz('/search/album', { q, limit: 14 }),
    dz('/search/artist', { q, limit: 12 }),
    dz('/search/playlist', { q, limit: 12 })
  ])
  return {
    tracks: tr.data.map((t) => mapTrack(t)),
    albums: al.data.map(mapAlbum),
    artists: ar.data.map(mapArtist),
    playlists: pl.data.map(mapPlaylist)
  }
}

export const searchArtists = (q, limit = 5) => dz('/search/artist', { q, limit }, 24 * 3600e3).then((r) => r.data.map(mapArtist))
export const searchTracks = (q, limit = 25) => dz('/search/track', { q, limit }).then((r) => r.data.map((t) => mapTrack(t)))

export async function chart(genre = 0) {
  const c = await dz(`/chart/${genre}`, { limit: 40 })
  return {
    tracks: c.tracks?.data.map((t) => mapTrack(t)) || [],
    albums: c.albums?.data.map(mapAlbum) || [],
    artists: c.artists?.data.map(mapArtist) || [],
    playlists: c.playlists?.data.map(mapPlaylist) || []
  }
}

export async function album(id) {
  const a = await dz(`/album/${raw(id)}`)
  return {
    ...mapAlbum(a),
    label: a.label,
    date: a.release_date,
    duration: a.duration,
    fans: a.fans,
    tracks: (a.tracks?.data || []).map((t, i) => ({ ...mapTrack(t, a), trackNo: i + 1 }))
  }
}

export async function artist(id) {
  const i = raw(id)
  const [a, top, albs, rel] = await Promise.all([
    dz(`/artist/${i}`),
    dz(`/artist/${i}/top`, { limit: 50 }),
    dz(`/artist/${i}/albums`, { limit: 60 }),
    dz(`/artist/${i}/related`, { limit: 14 }).catch(() => ({ data: [] }))
  ])
  return {
    ...mapArtist(a),
    top: top.data.map((t) => mapTrack(t)),
    albums: albs.data.map((x) => mapAlbum({ ...x, artist: a })),
    related: rel.data.map(mapArtist)
  }
}

export async function playlist(id) {
  const i = raw(id)
  const p = await dz(`/playlist/${i}`)
  let tracks = p.tracks?.data || []
  // les grosses playlists sont paginées
  let index = tracks.length
  while (index < Math.min(p.nb_tracks || 0, 500)) {
    const more = await dz(`/playlist/${i}/tracks`, { index, limit: 100 })
    if (!more.data?.length) break
    tracks = tracks.concat(more.data)
    index += more.data.length
  }
  return { ...mapPlaylist(p), fans: p.fans, duration: p.duration, tracks: tracks.filter((t) => t.readable !== false).map((t) => mapTrack(t)) }
}

export const track = (id) => dz(`/track/${raw(id)}`, {}, 60e3).then((t) => mapTrack(t))
// Un lien signé expiré doit être renouvelé sans reprendre la réponse en cache.
const previews = new Map()
export function freshPreview(id, refresh = false) {
  if (!previews.has(id)) {
    const request = dz(`/track/${raw(id)}`, {}, refresh ? 0 : 5 * 60e3).then((t) => t.preview).finally(() => previews.delete(id))
    previews.set(id, request)
  }
  return previews.get(id)
}

export async function genres() {
  const g = await dz('/genre', {}, 24 * 3600e3)
  return g.data.filter((x) => x.id !== 0).map((x) => ({ id: x.id, name: x.name, picture: x.picture_xl || x.picture_big }))
}

export const radioFor = (artistId) => dz(`/artist/${raw(artistId)}/radio`, { limit: 30 }, 0).then((r) => r.data.map((t) => mapTrack(t)))

export const releases = () => dz('/editorial/0/releases', { limit: 30 }).then((r) => r.data.map((a) => mapAlbum(a)))

const genreCache = new Map()
export async function albumGenre(albumId) {
  if (!albumId?.startsWith('dz:')) return undefined
  if (genreCache.has(albumId)) return genreCache.get(albumId)
  try {
    const a = await dz(`/album/${raw(albumId)}`, {}, 24 * 3600e3)
    const g = a.genres?.data?.[0]?.name
    genreCache.set(albumId, g)
    return g
  } catch { return undefined }
}

// Fiche d'une playlist sans ses titres (pour les cartes)
export const playlistInfo = (id) => dz(`/playlist/${raw(id)}`, { limit: 1 }).then(mapPlaylist)

export async function searchPlaylists(q, limit = 10) {
  const r = await dz('/search/playlist', { q, limit })
  return r.data.map(mapPlaylist)
}

// Pour la découverte (Swipe) : artistes proches (avec leur nombre de fans) et leurs titres phares.
export const related = (artistId, limit = 25) => dz(`/artist/${raw(artistId)}/related`, { limit }, 6 * 3600e3).then((r) => r.data.map(mapArtist))
export const artistCard = (artistId) => dz(`/artist/${raw(artistId)}`).then(mapArtist)
export const artistTop = (artistId, limit = 5) => dz(`/artist/${raw(artistId)}/top`, { limit }, 3600e3).then((r) => r.data.map((t) => mapTrack(t)))
// Radios thématiques Deezer (genres, ambiances, années) et leurs titres : de quoi varier Swipe.
export const radios = () => dz('/radio', { limit: 200 }, 24 * 3600e3).then((r) => r.data.map((x) => ({ id: x.id, title: x.title, picture: x.picture_xl || x.picture_big || x.picture_medium })))
export const radioTracks = (id, limit = 40) => dz(`/radio/${id}/tracks`, { limit }, 0).then((r) => r.data.map((t) => mapTrack(t)))
