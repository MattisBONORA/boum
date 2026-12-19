import { settings } from '../store.js'

// Jamendo : plus de 600 000 titres d'artistes indépendants, complets, gratuits et légaux
// (licences Creative Commons) ; beaucoup se téléchargent. Il faut une clé gratuite (« client_id »)
// créée sur devportal.jamendo.com et collée dans Réglages. Écouter ne demande pas de clé.
const API = 'https://api.jamendo.com/v3.0'
const STORE = 'https://prod-1.storage.jamendo.com'

export const jamendoKey = () => (settings.value.jamendoKey || '').trim()

async function jm(path, params = {}) {
  const key = jamendoKey()
  if (!key) throw new Error('Ajoute ta clé Jamendo dans Réglages')
  const u = new URL(API + path)
  for (const [k, v] of Object.entries({ client_id: key, format: 'json', ...params })) if (v != null && v !== '') u.searchParams.set(k, v)
  const r = await fetch(u)
  const j = await r.json().catch(() => null)
  if (j?.headers?.code === 5) throw new Error('Clé Jamendo refusée : vérifie-la dans Réglages')
  if (!r.ok || !j || j.headers?.status !== 'success') throw new Error('Jamendo ne répond pas')
  return j.results || []
}

const raw = (id) => String(id).replace(/^jm:/, '')

export const mapTrack = (t) => ({
  id: 'jm:' + t.id,
  src: 'jamendo',
  title: t.name,
  artist: t.artist_name || '',
  album: t.album_name || '',
  artwork: String(t.album_image || t.image || '').replace(/width=\d+/, 'width=600'),
  duration: t.duration || 0,
  genre: t.musicinfo?.tags?.genres?.[0] || undefined,
  year: (t.releasedate || '').slice(0, 4) || undefined,
  link: t.shareurl || `https://www.jamendo.com/track/${t.id}`,
  dl: t.audiodownload_allowed ? 1 : undefined // l'artiste autorise le téléchargement
})

export const search = (q, limit = 40) => jm('/tracks/', { search: q, limit, include: 'musicinfo', audioformat: 'mp32' }).then((r) => r.map(mapTrack))
export const popular = (limit = 30) => jm('/tracks/', { order: 'popularity_week', limit, include: 'musicinfo' }).then((r) => r.map(mapTrack))
export const similar = (id, limit = 20) => jm('/tracks/similar/', { id: raw(id), limit, include: 'musicinfo' }).then((r) => r.map(mapTrack))

// Écoute : pas besoin de clé. Téléchargement : seulement si l'artiste l'autorise (t.dl).
export const streamUrl = (id) => `${STORE}/?trackid=${raw(id)}&format=mp31` + (jamendoKey() ? `&from=app-${jamendoKey()}` : '')
export const downloadUrl = (id) => `${STORE}/download/track/${raw(id)}/mp32/`
