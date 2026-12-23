import { queue, qi, videoOf } from './player.js'
import { tracks, plays, settings } from './store.js'
import { findVideo, ytKey, searchesOut } from './youtube.js'
import { smartShuffle, altVersion } from './smart.js'

// Envoyer toute la file à YouTube en un seul lien. YouTube en fait une playlist temporaire, et c'est
// lui (ou le navigateur choisi) qui enchaîne : plus besoin de revenir dans Boum à chaque titre.
export const MAX = 50 // limite de YouTube
const WANTED = 25
const isId = (id) => /^[\w-]{11}$/.test(id || '')

export function queueForLink() {
  const rest = queue.value.slice(Math.max(0, qi.value)).filter((t) => ['deezer', 'youtube'].includes(t.src))
  const ids = []
  const missing = []
  for (const t of rest) {
    const id = videoOf(t)
    if (isId(id)) { if (!ids.includes(id)) ids.push(id) } else if (!id) missing.push(t)
  }
  return { ids: ids.slice(0, MAX), missing: missing.slice(0, MAX) }
}

// File courte et lecture automatique activée : on complète avec des titres déjà écoutés dont la vidéo
// est connue. Aucune recherche, donc aucun crédit.
export function fillIds(ids) {
  if (settings.value.autoplay === false || ids.length >= WANTED) return []
  const heard = new Set(plays.value.map((p) => p.t))
  const pool = Object.values(tracks.value).filter((t) => t.src === 'deezer' && heard.has(t.id) && !altVersion(t) && isId(videoOf(t)) && !ids.includes(videoOf(t)))
  return [...new Set(smartShuffle(pool).map(videoOf))].slice(0, WANTED - ids.length)
}

export const linkFor = (ids) => 'https://www.youtube.com/watch_videos?video_ids=' + ids.join(',')

// Cherche les vidéos manquantes, seulement à la demande (une recherche chacune).
export async function findMissing(list, onProgress = () => {}) {
  let done = 0
  for (const t of list) {
    if (!ytKey() || searchesOut()) break
    try { await findVideo(t) } catch { break }
    onProgress(++done)
  }
  return done
}
