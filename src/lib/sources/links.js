import { publicLink } from './soundcloud.js'
// Liens "Ouvrir dans…" vers les autres plateformes, et lien Apple Music exact via l'API iTunes.
const q = (t) => encodeURIComponent(`${t.artist} ${t.title}`.trim())

export function platformLinks(t) {
  return [
    { id: 'apple', name: 'Apple Music', icon: 'apple-logo', url: `https://music.apple.com/fr/search?term=${q(t)}`, resolve: () => appleLink(t) },
    { id: 'spotify', name: 'Spotify', icon: 'spotify-logo', url: `https://open.spotify.com/search/${q(t)}` },
    { id: 'deezer', name: 'Deezer', icon: 'waveform', url: t.src === 'deezer' && t.link ? t.link : `https://www.deezer.com/search/${q(t)}` },
    { id: 'youtube', name: 'YouTube Music', icon: 'youtube-logo', url: t.yt && t.yt !== '-' ? `https://music.youtube.com/watch?v=${t.yt}` : `https://music.youtube.com/search?q=${q(t)}` },
    { id: 'soundcloud', name: 'SoundCloud', icon: 'soundcloud-logo', url: (t.src === 'soundcloud' && publicLink(t.link || '')) || `https://soundcloud.com/search?q=${q(t)}` }
  ]
}

export async function appleLink(t) {
  try {
    const r = await fetch(`https://itunes.apple.com/search?term=${q(t)}&entity=song&limit=5&country=fr`)
    const d = await r.json()
    const hit = d.results?.[0]
    return hit?.trackViewUrl || null
  } catch { return null }
}

// Infos d'un lien collé (YouTube, SoundCloud…) sans clé, via oEmbed
export async function oembed(url) {
  const sc = /soundcloud\.com\//.test(url)
  const endpoint = sc
    ? `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`
    : `https://noembed.com/embed?url=${encodeURIComponent(url)}`
  const r = await fetch(endpoint)
  if (!r.ok) throw new Error('Lien non reconnu')
  const d = await r.json()
  if (d.error) throw new Error('Lien non reconnu')
  return d
}

export function parseLink(text) {
  const s = text.trim()
  let m
  if ((m = s.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/|music\.youtube\.com\/watch\?v=)([\w-]{11})/))) return { type: 'youtube', id: m[1], url: s }
  if ((m = s.match(/deezer\.com\/(?:[a-z]{2}\/)?(track|album|playlist|artist)\/(\d+)/))) return { type: 'deezer', kind: m[1], id: 'dz:' + m[2] }
  if (/\bsoundcloud\.com\//i.test(s)) return { type: 'soundcloud', url: publicLink(s) }
  if ((m = s.match(/audius\.co\/[\w-]+\/[\w-]+/))) return { type: 'audius', url: s }
  if (/open\.spotify\.com\/(track|album|playlist)/.test(s)) return { type: 'spotify', url: s }
  if (/music\.apple\.com\//.test(s)) return { type: 'apple', url: s }
  return null
}
