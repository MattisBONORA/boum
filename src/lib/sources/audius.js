// Audius : des millions de titres complets, gratuits et légaux, mis en ligne par les artistes.
import { norm } from '../util.js'
const API = 'https://api.audius.co/v1'
const APP = 'boum-player'

async function au(path, params = {}) {
  const u = new URL(API + path)
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v)
  u.searchParams.set('app_name', APP)
  const r = await fetch(u)
  if (!r.ok) throw new Error('Audius indisponible')
  return (await r.json()).data
}

const ok = (t) => t && !t.is_delete && t.is_streamable !== false && !t.is_stream_gated

export const mapTrack = (t) => ({
  id: 'au:' + t.id,
  src: 'audius',
  title: t.title,
  artist: t.user?.name || '',
  artistId: t.user ? 'au:' + t.user.id : undefined,
  artistPicture: t.user?.profile_picture?.['1000x1000'] || t.user?.profile_picture?.['480x480'],
  album: '',
  artwork: t.artwork?.['1000x1000'] || t.artwork?.['480x480'] || t.artwork?.['150x150'] || '',
  duration: t.duration || 0,
  genre: t.genre || undefined,
  year: (t.release_date || '').slice(0, 4) || undefined,
  link: 'https://audius.co' + (t.permalink || ''),
  plays: t.play_count
})

export const mapUser = (u) => ({
  id: 'au:' + u.id,
  kind: 'artist',
  name: u.name,
  handle: u.handle,
  picture: u.profile_picture?.['1000x1000'] || u.profile_picture?.['480x480'] || '',
  cover: u.cover_photo?.['2000x'] || u.cover_photo?.['640x'] || '',
  fans: u.follower_count,
  bio: u.bio
})

export const search = (q, limit = 24) => au('/tracks/search', { query: q, limit }).then((d) => d.filter(ok).map(mapTrack))
export const searchUsers = (q) => au('/users/search', { query: q, limit: 10 }).then((d) => d.map(mapUser))
export const trending = (genre, time = 'week', limit = 40) => au('/tracks/trending', { genre, time, limit }).then((d) => d.filter(ok).map(mapTrack))
export const user = (id) => au('/users/' + id.replace(/^au:/, '')).then(mapUser)
export const userTracks = (id) => au(`/users/${id.replace(/^au:/, '')}/tracks`, { limit: 50, sort: 'plays' }).then((d) => d.filter(ok).map(mapTrack))
export const streamUrl = (id) => `${API}/tracks/${id.replace(/^au:/, '')}/stream?app_name=${APP}`

// Le même enregistrement : d'abord la version publiée par l'artiste, sinon une copie identique mise en ligne
// par quelqu'un d'autre. Tri volontairement strict : Audius est plein de reprises et de remix qui portent
// le même nom. Mieux vaut ne rien proposer que proposer un faux.
const VARIANT = /\b(cover|remix|rmx|mix|live|karaoke|instrumental|acoustic|acoustique|sped|speed|slowed|reverb|nightcore|edit|mashup|bootleg|tribute|flip|rework|remake|vip|demo|8d|type beat|snippet|preview|extended|acapella|a cappella)\b/g
const variants = (s) => [...new Set(String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(VARIANT) || [])].sort().join()
export function sameTrack(t, list) {
  const title = norm(t.title), kind = variants(t.title)
  const artists = String(t.artist || '').split(/,|&|\/|\bfeat\.?\b|\bft\.?\b| x | et /i).map(norm).filter(Boolean)
  if (!title || !artists.length || !(t.duration > 0)) return null
  return list.find((r) => {
    const by = norm(r.artist)
    // « Artiste - Titre » : on retire le nom de l'artiste avant de comparer.
    const names = [norm(r.title), ...String(r.title).split(/\s[-–—]\s/).slice(1).map(norm)]
    return artists.includes(by) && names.includes(title) && variants(r.title) === kind && Math.abs(r.duration - t.duration) <= 4
  }) || null
}

// Copie : le nom de l'artiste et le titre exact, la même durée, et rien d'autre que des mots sans importance
// (« official video », « OST »…). Un seul mot inconnu suffit à l'écarter : piano, reprise, nom d'un DJ…
const words = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const NOISE = new Set('official officiel officielle video audio music musique clip lyric lyrics paroles visualizer hd hq 4k ost original soundtrack from the feat ft featuring with and et explicit clean mp3 m4a wav flac 128k 320 320kbps kbps full song'.split(' '))
export function sameCopy(t, list) {
  const title = words(t.title.replace(/\s*[([](feat|ft|with|avec|from)\b[^)\]]*[)\]]/gi, ''))
  const artist = words(String(t.artist || '').split(/,|&|\/|\bfeat\.?\b|\bft\.?\b| x | et /i)[0])
  if (!title.length || !artist.length || !(t.duration > 0)) return null
  const known = new Set([...title, ...artist, ...words(t.title), ...words(t.artist), ...words(t.album)])
  const holds = (all, part) => all.some((_, i) => part.every((w, k) => all[i + k] === w))
  return list.find((r) => {
    if (variants(r.title) !== variants(t.title) || Math.abs(r.duration - t.duration) > 4) return false
    // Sans l'identifiant YouTube que ces fichiers gardent souvent dans leur nom.
    const all = words(String(r.title).replace(/[[(][\w-]{11}[\])]\s*$/, ''))
    // Le nom de l'artiste retiré, il doit rester le titre : « Adele » seul ne suffit pas pour un titre du même nom.
    const at = all.findIndex((_, i) => artist.every((w, k) => all[i + k] === w))
    if (at < 0) return false
    return holds([...all.slice(0, at), ...all.slice(at + artist.length)], title) && all.every((w) => known.has(w) || NOISE.has(w))
  }) || null
}

export const GENRES = ['Electronic', 'Hip-Hop/Rap', 'Lo-Fi', 'Pop', 'R&B/Soul', 'House', 'Alternative', 'Rock', 'Ambient', 'Jazz', 'Techno', 'Dubstep', 'Trap']
