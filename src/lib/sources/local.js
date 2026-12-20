import { upsertTrack, saveBlob, tracks, offline } from '../store.js'
import { hash, imageToDataURL } from '../util.js'

// Import de tes propres fichiers audio : lecture intégrale, hors connexion, écran verrouillé.
const AUDIO_EXT = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|alac|aiff?|wma|webm|mp4)$/i

function fromFilename(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\d{1,3}[\s.\-_]+/, '').trim()
  const m = base.match(/^(.+?)\s+[-–]\s+(.+)$/)
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: base }
}

function probeDuration(file) {
  return new Promise((res) => {
    const a = new Audio()
    const url = URL.createObjectURL(file)
    const done = (d) => { URL.revokeObjectURL(url); res(isFinite(d) ? d : 0) }
    a.preload = 'metadata'
    a.onloadedmetadata = () => done(a.duration)
    a.onerror = () => done(0)
    setTimeout(() => done(0), 6000)
    a.src = url
  })
}

// Conserver l'identifiant du catalogue, même si les tags du fichier diffèrent.
export async function attachFile(t, file) {
  if (!file?.size || !(file.type.startsWith('audio/') || AUDIO_EXT.test(file.name)) || !(await probeDuration(file))) {
    throw new Error('Choisis un fichier audio lisible par ce navigateur.')
  }
  if (offline.value.has(t.id)) throw new Error('Ce titre a déjà un fichier.')
  await saveBlob(t.id, file)
  upsertTrack(t, { added: tracks.value[t.id]?.added || Date.now() })
}

export async function importFiles(fileList, onProgress = () => {}) {
  const files = [...fileList].filter((f) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name))
  let mm = null
  try { mm = await import('music-metadata') } catch (e) { console.warn('music-metadata indisponible', e) }
  const added = []
  for (let i = 0; i < files.length; i++) {
    const f = files[i]
    onProgress(i, files.length, f.name)
    let meta = null
    try { meta = mm ? await mm.parseBlob(f, { duration: true }) : null } catch (e) { console.warn('tags illisibles', f.name, e) }
    const c = meta?.common || {}
    const guess = fromFilename(f.name)
    const title = c.title || guess.title
    const artist = c.artist || c.albumartist || guess.artist || 'Artiste inconnu'
    let duration = meta?.format?.duration || 0
    if (!duration) duration = await probeDuration(f)
    let artwork = ''
    const pic = c.picture?.[0]
    if (pic) artwork = await imageToDataURL(new Blob([pic.data], { type: pic.format }), 420)
    const id = 'lc:' + hash(`${artist}|${title}|${Math.round(duration)}`)
    const t = {
      id,
      src: 'local',
      title,
      artist,
      album: c.album || '',
      genre: c.genre?.[0],
      year: c.year ? String(c.year) : undefined,
      duration,
      artwork,
      trackNo: c.track?.no || undefined
    }
    await saveBlob(id, f)
    upsertTrack(t, { added: tracks.value[id]?.added || Date.now() })
    added.push(t)
  }
  onProgress(files.length, files.length, '')
  return added
}

// Certains serveurs annoncent un type faux (Jamendo : text/html) : on garde un type audio.
const audioType = (r) => { const ct = r.headers.get('content-type') || ''; return /^audio\//.test(ct) ? ct : 'audio/mpeg' }

export async function downloadTo(trackObj, url, onProgress) {
  const r = await fetch(url)
  if (!r.ok) throw new Error('Téléchargement impossible')
  const total = +r.headers.get('content-length') || 0
  const reader = r.body?.getReader?.()
  let blob
  if (reader) {
    const chunks = []
    let got = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      got += value.length
      onProgress?.(total ? got / total : 0)
    }
    blob = new Blob(chunks, { type: audioType(r) })
  } else blob = new Blob([await r.blob()], { type: audioType(r) })
  await saveBlob(trackObj.id, blob)
  upsertTrack(trackObj, { added: tracks.value[trackObj.id]?.added || Date.now() })
  return blob.size
}
