import { signal, computed, batch } from '@preact/signals'
import { db, askPersist } from './db.js'
import { uid, keyOf } from './util.js'
import { ACCENTS } from '../config.js'

/*
  Toutes les données synchronisées sont des "records" { key, v, u, d, dirty }.
    t:<trackId>   métadonnées d'un titre (dès qu'il est écouté, aimé, ajouté…)
    p:<id>        playlist { id, name, desc, items:[trackId], created, cover }
    l:<trackId>   favori { ts }
    a:<albumId>   album enregistré dans la bibliothèque
    h:<AAAA-MM>   historique d'écoute du mois { plays:[{ i, t, ts, ms, m }] } (fusion par union)
    s             réglages
    bt            blind test { games:[], best:{} }
  u = date de modification, d = supprimé, dirty = à envoyer au compte (sync).
*/

export const DEFAULT_SETTINGS = {
  accent: ACCENTS[0].value,
  fullPlayback: true, // lecture intégrale via YouTube quand aucune autre source complète n'existe
  ytKey: '',
  jamendoKey: '', // clé gratuite Jamendo (client_id) pour chercher dans la musique libre
  ytVideo: false, // afficher le clip à la place de la pochette dans le grand lecteur
  autoplay: true, // continuer avec des titres similaires à la fin de la file
  explicit: true,
  name: ''
}

export const tracks = signal({})
export const likes = signal({})
export const playlists = signal({})
export const albums = signal({})
export const plays = signal([])
export const settings = signal({ ...DEFAULT_SETTINGS })
export const bt = signal({ games: [], best: {} })
export const offline = signal(new Set()) // titres disponibles hors connexion sur CET appareil
export const ready = signal(false)

const recs = new Map()
const listeners = new Set()
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
const emit = (r) => listeners.forEach((fn) => { try { fn(r) } catch (e) { console.error(e) } })

// ---------- Dérivés ----------
export const libraryTracks = computed(() =>
  Object.values(tracks.value).filter((t) => t.added).sort((a, b) => b.added - a.added)
)

export const localIndex = computed(() => {
  // titres dont on a le fichier sur cet appareil, indexés par "artiste|titre"
  const m = new Map()
  const off = offline.value
  for (const t of Object.values(tracks.value)) if (off.has(t.id)) m.set(keyOf(t), t)
  return m
})

export const libraryAlbums = computed(() => {
  const map = new Map()
  for (const t of libraryTracks.value) {
    if (!t.album) continue
    const id = t.albumId || 'lib:' + (t.artist || '') + '|' + t.album
    if (!map.has(id)) map.set(id, { id, title: t.album, artist: t.artist, artistId: t.artistId, artwork: t.artwork, added: t.added, tracks: [] })
    map.get(id).tracks.push(t)
  }
  for (const a of Object.values(albums.value)) if (!map.has(a.id)) map.set(a.id, { ...a, tracks: [] })
  return [...map.values()].sort((a, b) => (b.added || 0) - (a.added || 0))
})

export const libraryArtists = computed(() => {
  const map = new Map()
  for (const t of libraryTracks.value) {
    const name = (t.artist || 'Artiste inconnu').split(/,| feat\.| & /i)[0].trim()
    if (!map.has(name)) map.set(name, { id: t.artistId || 'lib:' + name, name, picture: t.artistPicture || '', artwork: t.artwork, count: 0 })
    const a = map.get(name)
    a.count++
    if (!a.picture && t.artistPicture) a.picture = t.artistPicture
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'))
})

export const playlistList = computed(() =>
  Object.values(playlists.value).sort((a, b) => (b.updated || b.created || 0) - (a.updated || a.created || 0))
)

export const recentTracks = computed(() => {
  const seen = new Set(), out = []
  const p = plays.value
  for (let i = p.length - 1; i >= 0 && out.length < 30; i--) {
    const t = tracks.value[p[i].t]
    if (t && !seen.has(t.id)) { seen.add(t.id); out.push(t) }
  }
  return out
})

// ---------- Hydratation ----------
function hydrate(r, bulk) {
  const [kind, ...rest] = r.key.split(':')
  const id = rest.join(':')
  const dead = r.d
  const patch = (sig, k, v) => {
    const o = bulk ? sig.value : { ...sig.value }
    if (v === undefined) delete o[k]; else o[k] = v
    if (!bulk) sig.value = o
  }
  if (kind === 't') patch(tracks, id, dead ? undefined : r.v)
  else if (kind === 'p') patch(playlists, id, dead ? undefined : r.v)
  else if (kind === 'l') patch(likes, id, dead ? undefined : r.v.ts)
  else if (kind === 'a') patch(albums, id, dead ? undefined : r.v)
  else if (kind === 'h' && !bulk) rebuildPlays()
  else if (r.key === 's') settings.value = { ...DEFAULT_SETTINGS, ...r.v }
  else if (r.key === 'bt') bt.value = { games: [], best: {}, ...r.v }
}

function rebuildPlays() {
  const all = []
  for (const [k, r] of recs) if (k.startsWith('h:') && !r.d) all.push(...(r.v.plays || []))
  all.sort((a, b) => a.ts - b.ts)
  plays.value = all
}

export async function initStore() {
  const [all, keys] = await Promise.all([db.allRecords(), db.blobKeys()])
  batch(() => {
    for (const r of all) { recs.set(r.key, r); hydrate(r, true) }
    tracks.value = { ...tracks.value }
    playlists.value = { ...playlists.value }
    likes.value = { ...likes.value }
    albums.value = { ...albums.value }
    rebuildPlays()
    offline.value = new Set(keys)
    ready.value = true
  })
  applyAccent()
  askPersist()
}

// ---------- Écriture ----------
function write(key, v, deleted = false) {
  const r = { key, v, u: Date.now(), d: deleted, dirty: 1 }
  recs.set(key, r)
  db.putRecord(r)
  hydrate(r)
  emit(r)
  return r
}

export const getRecord = (key) => recs.get(key)
export const allRecords = () => [...recs.values()]

// Fusion d'un record venu du compte (synchronisation). Retourne true si le local a changé.
export function mergeRemote(remote) {
  const local = recs.get(remote.key)
  if (remote.key.startsWith('h:')) {
    const lp = local?.v?.plays || []
    const rp = remote.v?.plays || []
    const ids = new Set(lp.map((p) => p.i))
    const extra = rp.filter((p) => !ids.has(p.i))
    const localHasMore = lp.length > rp.length - extra.length || lp.some((p) => !rp.find((x) => x.i === p.i))
    if (!extra.length && local) return false
    const merged = { plays: [...lp, ...extra].sort((a, b) => a.ts - b.ts) }
    const r = { key: remote.key, v: merged, u: Math.max(remote.u, local?.u || 0), d: false, dirty: localHasMore ? 1 : 0 }
    recs.set(r.key, r); db.putRecord(r); hydrate(r)
    return true
  }
  if (local && local.u >= remote.u) return false
  const r = { key: remote.key, v: remote.v, u: remote.u, d: !!remote.d, dirty: 0 }
  recs.set(r.key, r); db.putRecord(r); hydrate(r)
  if (r.key === 's') applyAccent()
  return true
}

// pushed : [{ key, u }] envoyés au compte ; on ne nettoie que ceux qui n'ont pas changé depuis
export function markClean(pushed) {
  const changed = []
  for (const { key, u } of pushed) {
    const r = recs.get(key)
    if (r && r.dirty && r.u === u) { r.dirty = 0; changed.push(r) }
  }
  if (changed.length) db.putRecords(changed)
}

// ---------- Titres ----------
const SLIM = ['id', 'src', 'title', 'version', 'artist', 'artistId', 'artistPicture', 'album', 'albumId', 'artwork', 'duration', 'explicit', 'link', 'genre', 'year', 'added', 'yt', 'ytTitle', 'ytv', 'ytPick', 'trackNo', 'isrc', 'url', 'dl', 'ytAlt', 'ytBad']
export function slim(t) {
  const o = {}
  for (const k of SLIM) if (t[k] !== undefined && t[k] !== '' && t[k] !== null) o[k] = t[k]
  return o
}

export function upsertTrack(t, extra = {}) {
  const prev = tracks.value[t.id]
  const next = slim({ ...prev, ...t, ...extra, added: extra.added ?? prev?.added ?? t.added })
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return prev
  write('t:' + t.id, next)
  return next
}

export const patchTrack = (id, patch) => { const t = tracks.value[id]; if (t) upsertTrack({ ...t, ...patch }) }

export function addToLibrary(list) {
  const now = Date.now()
  ;[].concat(list).forEach((t, i) => upsertTrack(t, { added: tracks.value[t.id]?.added || now - i }))
}

export function removeFromLibrary(t) {
  const cur = tracks.value[t.id]
  if (!cur) return
  const { added, ...rest } = cur
  write('t:' + t.id, rest)
  if (likes.value[t.id]) write('l:' + t.id, null, true)
}

export const isInLibrary = (id) => !!tracks.value[id]?.added

// ---------- Favoris ----------
export const isLiked = (id) => !!likes.value[id]
export function toggleLike(t) {
  if (likes.value[t.id]) { write('l:' + t.id, null, true); return false }
  addToLibrary(t)
  write('l:' + t.id, { ts: Date.now() })
  return true
}
export const likedTracks = computed(() =>
  Object.entries(likes.value).sort((a, b) => b[1] - a[1]).map(([id]) => tracks.value[id]).filter(Boolean)
)

// ---------- Albums ----------
export const isAlbumSaved = (id) => !!albums.value[id]
export function toggleAlbum(album, albumTracks = []) {
  if (albums.value[album.id]) { write('a:' + album.id, null, true); return false }
  write('a:' + album.id, { id: album.id, title: album.title, artist: album.artist, artistId: album.artistId, artwork: album.artwork, year: album.year, added: Date.now() })
  if (albumTracks.length) addToLibrary(albumTracks)
  return true
}

// ---------- Playlists ----------
export function createPlaylist(name, list = [], desc = '') {
  const id = 'p' + uid()
  const items = []
  for (const t of list) { upsertTrack(t, { added: tracks.value[t.id]?.added || Date.now() }); items.push(t.id) }
  write('p:' + id, { id, name: name || 'Nouvelle playlist', desc, items, created: Date.now(), updated: Date.now() })
  return id
}
export function updatePlaylist(id, patch) {
  const p = playlists.value[id]
  if (!p) return
  if (p.shared) { saveShared({ ...p, ...patch }); return }
  write('p:' + id, { ...p, ...patch, updated: Date.now() })
}
export function deletePlaylist(id) {
  if (playlists.value[id]?.shared) { famIO?.remove(id); return }
  write('p:' + id, null, true)
}
export function addToPlaylist(id, list, by = '') {
  const p = playlists.value[id]
  if (!p) return 0
  if (p.shared) {
    const add = [].concat(list).map((t) => ({ ...sharedTrack(t), addedBy: by || famMe().name }))
    saveShared({ ...p, tracks: [...(p.tracks || []), ...add] })
    return add.length
  }
  const items = [...p.items]
  let n = 0
  for (const t of [].concat(list)) {
    upsertTrack(t, { added: tracks.value[t.id]?.added || Date.now() })
    items.push(t.id); n++
  }
  updatePlaylist(id, { items })
  return n
}
export function removeFromPlaylist(id, index) {
  const p = playlists.value[id]
  if (!p) return
  if (p.shared) { const tr = [...(p.tracks || [])]; tr.splice(index, 1); saveShared({ ...p, tracks: tr }); return }
  const items = [...p.items]
  items.splice(index, 1)
  updatePlaylist(id, { items })
}
export function movePlaylistItem(id, from, to) {
  const p = playlists.value[id]
  if (!p) return
  if (p.shared) { const tr = [...(p.tracks || [])]; const [x] = tr.splice(from, 1); tr.splice(to, 0, x); saveShared({ ...p, tracks: tr }); return }
  const items = [...p.items]
  const [x] = items.splice(from, 1)
  items.splice(to, 0, x)
  updatePlaylist(id, { items })
}
export const playlistTracks = (p) => (p?.shared ? p.tracks || [] : (p?.items || []).map((id) => tracks.value[id]).filter(Boolean))

// ---------- Playlists partagées avec la famille ----------
// Rangées dans l'espace commun (sync.js), avec les titres entiers ET leur vidéo YouTube : un
// membre les écoute en entier sans dépenser de recherche. Mêlées aux tiennes, avec shared: true.
let famIO = null
let famMeV = { uid: '', name: '' }
export const famMe = () => famMeV // qui je suis dans la famille (pour « ajouté par » et les droits)
export const setFamilyPlaylistIO = (io, me) => { famIO = io; if (me) { famMeV = me; fixNames(Object.values(playlists.value).filter((p) => p.shared)) } }
// Une playlist de la famille ne peut être supprimée que par celui qui l'a créée (ou l'organisateur).
export const canDeleteShared = (p, isAdmin) => !p?.shared || isAdmin || !p.byUid || p.byUid === famMeV.uid
export function setSharedPlaylists(list) {
  const o = {}
  for (const [k, v] of Object.entries(playlists.value)) if (!v.shared) o[k] = v
  for (const p of list) o[p.id] = { ...p, shared: true, items: (p.tracks || []).map((t) => t.id) }
  playlists.value = o
  fixNames(list)
}
// Anciennes playlists où mon adresse s'affichait à la place de mon prénom : on corrige une fois.
function fixNames(list) {
  const al = famMeV.alias
  if (!famIO || !al || !famMeV.name || famMeV.name === al) return
  for (const p of list) if (p.by === al || (p.tracks || []).some((t) => t.addedBy === al)) saveShared(p)
}
const named = (n) => (n && n === famMeV.alias && famMeV.name ? famMeV.name : n)
function sharedTrack(t) {
  const s = slim({ ...(tracks.value[t.id] || {}), ...t })
  const pick = settings.value.ytPicks?.[t.id]
  const shared = famIO?.video?.(t.id)
  if (pick) { s.yt = pick; s.ytPick = 1 }
  else if (shared && !s.ytPick && !String(s.ytBad || '').split(',').includes(shared)) {
    s.yt = shared
    s.ytv = 2
  }
  // Les refus personnels ne doivent pas écarter une vidéo pour la famille.
  delete s.ytBad
  delete s.added
  return s
}
function saveShared(p) {
  const v = { id: p.id, name: p.name, desc: p.desc || '', tracks: (p.tracks || []).map((t) => (t.addedBy && t.addedBy === famMeV.alias ? { ...t, addedBy: named(t.addedBy) } : t)), by: named(p.by) || famMeV.name, byUid: p.byUid || famMeV.uid, cover: p.cover || '', created: p.created || Date.now(), updated: Date.now() }
  playlists.value = { ...playlists.value, [p.id]: { ...v, shared: true, items: v.tracks.map((t) => t.id) } }
  famIO?.save(v)
}
// Une de tes playlists passe dans l'espace famille (tout le monde la voit et peut la modifier).
export function sharePlaylist(id, by) {
  const p = playlists.value[id]
  if (!p || p.shared || !famIO) return null
  const nid = 'f' + uid()
  saveShared({ id: nid, name: p.name, desc: p.desc, cover: p.cover, by: by || famMeV.name, byUid: famMeV.uid, created: Date.now(), tracks: playlistTracks(p).map((t) => ({ ...sharedTrack(t), addedBy: by || famMeV.name })) })
  write('p:' + id, null, true)
  return nid
}
export function createSharedPlaylist(name, by) {
  if (!famIO) return null
  const nid = 'f' + uid()
  saveShared({ id: nid, name: name || 'Playlist de la famille', by: by || famMeV.name, byUid: famMeV.uid, created: Date.now(), tracks: [] })
  return nid
}

// ---------- Historique ----------
export function logPlay(t, ms, mode) {
  if (!t || ms < 1000) return
  upsertTrack(t)
  const d = new Date()
  const key = `h:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  const cur = recs.get(key)
  const list = cur && !cur.d ? [...(cur.v.plays || [])] : []
  list.push({ i: uid(), t: t.id, ts: Date.now() - ms, ms: Math.round(ms), m: mode })
  write(key, { plays: list })
}

// ---------- Réglages ----------
export function setSetting(k, v) {
  write('s', { ...settings.value, [k]: v })
  if (k === 'accent') applyAccent()
}
export function applyAccent() {
  // Nouvelle DA : l'ancien accent par défaut (corail) passe une seule fois au nouveau « Boum ».
  // Seulement s'il existe déjà des réglages : sinon on écraserait ceux du compte sur un nouvel appareil.
  if (!settings.value.da2 && recs.get('s') && !recs.get('s').d) {
    const old = settings.value.accent
    write('s', { ...settings.value, accent: !old || old === '#ff4d5e' ? ACCENTS[0].value : old, da2: true })
  }
  const c = settings.value.accent || ACCENTS[0].value
  const r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16)
  document.documentElement.style.setProperty('--accent', c)
  document.documentElement.style.setProperty('--accent-rgb', `${r}, ${g}, ${b}`)
}

// ---------- Blind test ----------
export function saveBlindTest(game) {
  const cur = bt.value
  const games = [...(cur.games || []), { ...game, ts: Date.now() }].slice(-200)
  const best = { ...(cur.best || {}) }
  const k = game.mode + ':' + (game.theme || '')
  if (!best[k] || game.score > best[k].score) best[k] = { score: game.score, ts: Date.now() }
  write('bt', { games, best })
}

// ---------- Fichiers (hors connexion) ----------
export async function saveBlob(id, blob, onlyNew = false) {
  try { await db.putBlob(id, blob, onlyNew) } catch (e) {
    if (!onlyNew || e.name !== 'ConstraintError') throw e
  }
  const s = new Set(offline.value); s.add(id); offline.value = s
}
export async function deleteBlob(id) {
  await db.delBlob(id)
  const s = new Set(offline.value); s.delete(id); offline.value = s
}
export const getBlob = (id) => db.getBlob(id)

// ---------- Sauvegarde / restauration ----------
export function exportBackup() {
  return JSON.stringify({ app: 'boum', v: 1, at: Date.now(), records: allRecords().filter((r) => !r.d).map(({ dirty, ...r }) => r) })
}
export function importBackup(json) {
  const data = JSON.parse(json)
  if (data.app !== 'boum' || !Array.isArray(data.records)) throw new Error('Fichier non reconnu')
  let n = 0
  for (const r of data.records) if (mergeRemote({ ...r, u: r.u })) n++
  // les records importés doivent partir vers le compte
  for (const r of data.records) { const l = recs.get(r.key); if (l) { l.dirty = 1; emit(l) } }
  rebuildPlays()
  return n
}
