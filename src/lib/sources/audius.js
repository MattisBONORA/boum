// Audius : des millions de titres complets, gratuits et légaux, mis en ligne par les artistes.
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
export const trending = (genre, time = 'week') => au('/tracks/trending', { genre, time, limit: 40 }).then((d) => d.filter(ok).map(mapTrack))
export const user = (id) => au('/users/' + id.replace(/^au:/, '')).then(mapUser)
export const userTracks = (id) => au(`/users/${id.replace(/^au:/, '')}/tracks`, { limit: 50, sort: 'plays' }).then((d) => d.filter(ok).map(mapTrack))
export const streamUrl = (id) => `${API}/tracks/${id.replace(/^au:/, '')}/stream?app_name=${APP}`

export const GENRES = ['Electronic', 'Hip-Hop/Rap', 'Lo-Fi', 'Pop', 'R&B/Soul', 'House', 'Alternative', 'Rock', 'Ambient', 'Jazz', 'Techno', 'Dubstep', 'Trap']
