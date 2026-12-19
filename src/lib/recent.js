import { signal } from '@preact/signals'

// Recherches récentes : ce que tu as ouvert ou lancé depuis la recherche (titres, artistes, albums, playlists).
const KEY = 'boum-recent-items'
function read() { try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] } }
export const recentItems = signal(read())
export function addRecent(it) {
  if (!it?.id) return
  const list = [it, ...recentItems.value.filter((x) => x.id !== it.id)].slice(0, 16)
  recentItems.value = list
  try { localStorage.setItem(KEY, JSON.stringify(list)) } catch {}
}
export function clearRecent() {
  recentItems.value = []
  try { localStorage.removeItem(KEY) } catch {}
}
const pick = (t) => ({ id: t.id, src: t.src, title: t.title, artist: t.artist, artistId: t.artistId, album: t.album, albumId: t.albumId, artwork: t.artwork, duration: t.duration, explicit: t.explicit, preview: t.preview, yt: t.yt, ytv: t.ytv, url: t.url, stream: t.stream })
export const recentTrack = (t) => addRecent({ kind: 'track', id: t.id, title: t.title, sub: 'Morceau · ' + (t.artist || ''), artwork: t.artwork, explicit: t.explicit, track: pick(t) })
export const recentArtist = (a) => addRecent({ kind: 'artist', id: 'artist:' + a.id, title: a.name, sub: 'Artiste', artwork: a.picture, to: 'artist/' + a.id })
export const recentItem = (x, kind) => addRecent({ kind, id: kind + ':' + x.id, title: x.title || x.name, sub: (kind === 'album' ? 'Album' : 'Playlist') + (x.artist || x.by ? ' · ' + (x.artist || x.by) : ''), artwork: x.artwork || x.cover, explicit: x.explicit, to: kind + '/' + x.id })
