import { signal } from '@preact/signals'
import { tracks } from './store.js'
import { playList, localId, audioMatch } from './player.js'
import { smartShuffle } from './smart.js'
import { trending } from './sources/audius.js'

// Écoute écran verrouillé : uniquement ce que le lecteur audio du téléphone lit lui-même.
// D'abord les fichiers et les titres libres de la personne, puis de la musique libre d'Audius.
// Les titres YouTube n'y sont jamais : le téléphone suspend leur vidéo.
const FREE = ['audius', 'jamendo', 'archive']
const ENOUGH = 25
export const freeTracks = signal([])

export const lockedTracks = () => {
  const online = navigator.onLine
  const seen = new Set()
  return Object.values(tracks.value).filter((t) => {
    const id = localId(t)
    const key = id || t.id
    if (!(id || (online && (FREE.includes(t.src) || audioMatch(t)))) || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// Chargé à l'ouverture du panneau : sur iPhone, la lecture doit partir dans le toucher, sans attendre le réseau.
export async function loadFree() {
  if (freeTracks.value.length || !navigator.onLine) return
  try { freeTracks.value = await trending() } catch {}
}

export function playLocked() {
  const own = smartShuffle(lockedTracks())
  const ids = new Set(own.map((t) => t.id))
  const free = own.length < ENOUGH && navigator.onLine ? smartShuffle(freeTracks.value.filter((t) => !ids.has(t.id))) : []
  const list = [...own, ...free]
  if (!list.length) return false
  playList(list, 0, { audioOnly: true })
  return true
}
