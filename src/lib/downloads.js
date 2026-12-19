import { signal } from '@preact/signals'
import { offline, deleteBlob, tracks, removeFromLibrary } from './store.js'
import { downloadTo } from './sources/local.js'
import * as audius from './sources/audius.js'
import * as jamendo from './sources/jamendo.js'
import * as archive from './sources/archive.js'
import { toast } from '../components/toast.js'

export const downloading = signal({}) // id → progression 0..1

// Ce qui se télécharge légalement : Audius, Internet Archive (licences libres) et Jamendo quand
// l'artiste l'autorise. (Tes propres fichiers sont déjà sur l'appareil.)
export const canDownload = (t) => t?.src === 'audius' || t?.src === 'archive' || (t?.src === 'jamendo' && !!t.dl)
const fileUrl = (t) => (t.src === 'jamendo' ? jamendo.downloadUrl(t.id) : t.src === 'archive' ? archive.streamUrl(t.id) : audius.streamUrl(t.id))

function setProg(id, p) {
  const o = { ...downloading.value }
  if (p == null) delete o[id]; else o[id] = p
  downloading.value = o
}

export async function download(t, quiet = false) {
  if (offline.value.has(t.id) || downloading.value[t.id] != null) return true
  if (!canDownload(t)) { if (!quiet) toast(t?.src === 'jamendo' ? 'L’artiste n’autorise pas le téléchargement de ce titre' : 'Se téléchargent : tes fichiers et les titres Audius, Jamendo et Internet Archive'); return false }
  setProg(t.id, 0)
  try {
    await downloadTo(t, fileUrl(t), (p) => setProg(t.id, p))
    if (!quiet) toast('Téléchargé : ' + t.title, { icon: 'arrow-circle-down-fill' })
    return true
  } catch (e) {
    if (!quiet) toast('Échec du téléchargement')
    return false
  } finally { setProg(t.id, null) }
}

export async function downloadMany(list) {
  const todo = list.filter((t) => canDownload(t) && !offline.value.has(t.id))
  if (!todo.length) { toast(list.some(canDownload) ? 'Déjà tout téléchargé' : 'Aucun titre téléchargeable ici'); return }
  toast(`Téléchargement de ${todo.length} titre${todo.length > 1 ? 's' : ''}…`)
  let ok = 0
  for (const t of todo) if (await download(t, true)) ok++
  toast(`${ok} titre${ok > 1 ? 's' : ''} disponible${ok > 1 ? 's' : ''} hors connexion`, { icon: 'arrow-circle-down-fill' })
}

export async function removeDownload(t) {
  await deleteBlob(t.id)
  if (t.src === 'local') removeFromLibrary(tracks.value[t.id] || t)
  toast(t.src === 'local' ? 'Fichier supprimé de cet appareil' : 'Téléchargement supprimé')
}
