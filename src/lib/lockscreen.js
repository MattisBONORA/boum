import { signal } from '@preact/signals'
import { tracks } from './store.js'
import { playList, localId, audioMatch } from './player.js'
import { smartShuffle } from './smart.js'
import { trending } from './sources/audius.js'

// Écoute écran verrouillé : uniquement ce que le lecteur audio du téléphone lit lui-même.
// Seulement les titres de la personne : ses fichiers, ses téléchargements, ses titres libres. Rien n'est ajouté :
// les tendances d'Audius, tous styles mélangés, sont surtout du dubstep et de l'électro.
// Sans titre à soi, la personne choisit elle-même un style.
// Les titres YouTube n'y sont jamais : le téléphone suspend leur vidéo.
const FREE = ['audius', 'jamendo', 'archive']
export const STYLES = [['Pop', 'Pop'], ['Rap', 'Hip-Hop/Rap'], ['R&B', 'R&B/Soul'], ['Calme', 'Lo-Fi'], ['Acoustique', 'Acoustic'], ['Jazz', 'Jazz'], ['Électro', 'Electronic']]
export const freeTracks = signal({}) // style Audius → titres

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

// Chargé dès que les styles s'affichent : sur iPhone, la lecture doit partir dans le toucher, sans attendre le réseau.
export async function loadFree() {
  if (!navigator.onLine) return
  await Promise.all(STYLES.map(async ([, genre]) => {
    if (freeTracks.value[genre]) return
    try { const list = await trending(genre, 'month', 20); freeTracks.value = { ...freeTracks.value, [genre]: list } } catch {}
  }))
}

// Sans style : les titres de la personne. Avec un style : les titres libres de ce style.
export function playLocked(genre) {
  const list = smartShuffle(genre ? freeTracks.value[genre] || [] : lockedTracks())
  if (!list.length) return false
  playList(list, 0, { audioOnly: true })
  return true
}
