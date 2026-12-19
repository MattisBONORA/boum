import { openDB } from 'idb'
import { activeApp } from './profiles.js'

// records : données synchronisées (titres, playlists, favoris, historique, réglages…)
// blobs   : fichiers audio stockés sur CET appareil (imports et téléchargements)
// kv      : petites données locales (file d'attente, recherches récentes…)
// Une base par profil (le premier garde « boum »).
const dbp = openDB(activeApp() ? 'boum-' + activeApp() : 'boum', 1, {
  upgrade(db) {
    db.createObjectStore('records', { keyPath: 'key' })
    db.createObjectStore('blobs')
    db.createObjectStore('kv')
  }
})

export const db = {
  allRecords: async () => (await dbp).getAll('records'),
  putRecord: async (r) => (await dbp).put('records', r),
  async putRecords(rs) {
    const d = await dbp
    const tx = d.transaction('records', 'readwrite')
    for (const r of rs) tx.store.put(r)
    await tx.done
  },
  getBlob: async (k) => (await dbp).get('blobs', k),
  putBlob: async (k, b) => (await dbp).put('blobs', b, k),
  delBlob: async (k) => (await dbp).delete('blobs', k),
  blobKeys: async () => (await dbp).getAllKeys('blobs'),
  kvGet: async (k) => (await dbp).get('kv', k),
  kvSet: async (k, v) => (await dbp).put('kv', v, k),
  async clearAll() {
    const d = await dbp
    await Promise.all(['records', 'blobs', 'kv'].map((s) => d.clear(s)))
  }
}

export async function storageEstimate() {
  try {
    const e = await navigator.storage.estimate()
    return { used: e.usage || 0, quota: e.quota || 0 }
  } catch { return { used: 0, quota: 0 } }
}

export async function askPersist() {
  try { if (navigator.storage?.persist) return await navigator.storage.persist() } catch {}
  return false
}
