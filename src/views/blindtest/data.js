import * as deezer from '../../lib/sources/deezer.js'
import { playlists, playlistTracks, likedTracks, plays, tracks } from '../../lib/store.js'
import { norm, lev, shuffleArr, keyOf, hash } from '../../lib/util.js'

// ---------- Modes ----------
export const MODES = {
  classic: { label: 'Classique', icon: 'lightning-fill', desc: '10 manches, 4 choix. Plus tu réponds vite, plus tu marques.', meta: '10 manches · QCM', grad: 'linear-gradient(140deg, var(--accent) 0%, #ff9a5c 100%)' },
  typing: { label: 'Saisie libre', icon: 'keyboard', desc: 'Tape le titre et l’artiste. Les fautes de frappe sont pardonnées.', meta: '10 manches · au clavier', grad: 'linear-gradient(140deg, #3d9bff 0%, #7b5cff 100%)' },
  party: { label: 'Soirée', icon: 'users', desc: 'De 2 à 4 joueurs sur un seul écran. Le premier qui buzze répond.', meta: 'Multijoueur · buzzers', grad: 'linear-gradient(140deg, #ff4fa3 0%, #7a3cff 100%)' },
  sudden: { label: 'Mort subite', icon: 'fire-fill', desc: 'Une seule erreur et c’est fini. Jusqu’où iras-tu ?', meta: 'Série sans fin', grad: 'linear-gradient(140deg, #ff6b3d 0%, #c81d4e 100%)' },
  family: { label: 'En famille', icon: 'users', desc: 'Chacun sur son appareil, à distance.', meta: '10 manches · en ligne', grad: 'linear-gradient(140deg, #30d39b 0%, #3d9bff 100%)' },
  daily: { label: 'Défi du jour', icon: 'calendar-blank', desc: 'Le même titre pour tout le monde. 1 seconde pour commencer…', meta: '6 essais', grad: 'linear-gradient(140deg, #30d39b 0%, #1a7f9a 100%)' }
}

export const MODE_LABEL = Object.fromEntries(Object.entries(MODES).map(([k, v]) => [k, v.label]))

// ---------- Thèmes ----------
export const THEMES = [
  { id: 'top', label: 'Top du moment', sub: 'Les hits actuels', icon: 'fire-fill', c: ['#ff4d5e', '#b3122e'] },
  { id: '80s', label: 'Années 80', q: 'années 80', sub: 'Synthés et brushing', icon: 'radio-fill', c: ['#ff4fa3', '#6a1b9a'] },
  { id: '90s', label: 'Années 90', q: 'années 90', sub: 'Eurodance & co', icon: 'cards-fill', c: ['#9b87ff', '#3a2a9e'] },
  { id: '2000s', label: 'Années 2000', q: 'années 2000', sub: 'Les tubes du millénaire', icon: 'disc', c: ['#3d9bff', '#14457f'] },
  { id: '2010s', label: 'Années 2010', q: 'années 2010', sub: 'La décennie streaming', icon: 'headphones-fill', c: ['#30d39b', '#126b52'] },
  { id: 'rapfr', label: 'Rap FR', q: 'rap français', sub: 'Classiques et nouveautés', icon: 'microphone-stage-fill', c: ['#ffb340', '#a4560c'] },
  { id: 'pop', label: 'Pop', q: 'pop hits', sub: 'Refrains imparables', icon: 'star-fill', c: ['#ff7ac6', '#a3245f'] },
  { id: 'rock', label: 'Rock', q: 'rock classics', sub: 'Guitares saturées', icon: 'lightning-fill', c: ['#8e8e93', '#2c2c2e'] },
  { id: 'electro', label: 'Électro', q: 'electro hits', sub: 'Ça monte, ça drop', icon: 'waveform-fill', c: ['#5ee7ff', '#1d5d9b'] },
  { id: 'varfr', label: 'Variété française', q: 'variété française', sub: 'À chanter en chœur', icon: 'music-notes-fill', c: ['#ff8a5c', '#9c3d1e'] },
  { id: 'rnb', label: 'R&B', q: 'rnb hits', sub: 'Soul et groove', icon: 'heart-fill', c: ['#c084fc', '#5b21b6'] },
  { id: '60s', label: 'Années 60', q: 'années 60', sub: 'Yéyé et rock’n’roll', icon: 'vinyl-record-fill', c: ['#d4a373', '#6b4226'] },
  { id: '70s', label: 'Années 70', q: 'années 70 disco', sub: 'Disco et pattes d’eph', icon: 'disc', c: ['#ff8a5c', '#9c3d1e'] },
  { id: '2020s', label: 'Années 2020', q: 'hits 2020s', sub: 'Les tubes récents', icon: 'fire-fill', c: ['#c084fc', '#5b21b6'] },
  { id: 'rapus', label: 'Rap US', q: 'hip hop us', sub: 'De la côte Est à l’Ouest', icon: 'microphone-stage-fill', c: ['#5b7cff', '#1e2f8f'] },
  { id: 'afro', label: 'Afro', q: 'afrobeats', sub: 'Afrobeats et amapiano', icon: 'globe-simple', c: ['#ffcc33', '#b35c00'] },
  { id: 'latino', label: 'Latino', q: 'reggaeton latino', sub: 'Reggaeton et ambiance', icon: 'sun', c: ['#ff5e5b', '#8a1f3d'] },
  { id: 'rai', label: 'Raï', q: 'raï', sub: 'Du bled aux mariages', icon: 'music-notes-fill', c: ['#e8a33d', '#7b3f00'] },
  { id: 'zouk', label: 'Zouk & Kompa', q: 'zouk kompa', sub: 'Ça colle-serré', icon: 'heart-fill', c: ['#2ec4b6', '#0b6e66'] },
  { id: 'kpop', label: 'K-pop', q: 'k-pop', sub: 'Chorés et refrains', icon: 'star-fill', c: ['#ff7ac6', '#6a1b9a'] },
  { id: 'films', label: 'Musiques de films', q: 'bande originale film', sub: 'Le cinéma en musique', icon: 'film-strip', c: ['#4dd0c4', '#0f4c5c'] },
  { id: 'disney', label: 'Disney', q: 'disney', sub: 'Pour toute la famille', icon: 'crown-fill', c: ['#5b8cff', '#2a3f8f'] },
  { id: 'noel', label: 'Noël', q: 'chansons de noël', sub: 'Sous le sapin', icon: 'gift-fill', c: ['#e23b3b', '#1d6b35'] },
  { id: 'chansonfr', label: 'Chanson française', q: 'chanson française classiques', sub: 'Brel, Piaf, Goldman…', icon: 'microphone-stage-fill', c: ['#ff8a5c', '#7a2b16'] },
  { id: 'metal', label: 'Métal', q: 'metal', sub: 'Ça tape fort', icon: 'lightning-fill', c: ['#585858', '#111111'] },
  { id: 'jazz', label: 'Jazz & Soul', q: 'jazz soul classics', sub: 'Les grandes voix', icon: 'headphones-fill', c: ['#c8a165', '#4b3621'] },
  { id: 'kids', label: 'Enfants', q: 'chansons enfants', sub: 'Comptines et dessins animés', icon: 'puzzle-piece', c: ['#8be04e', '#2f8f2f'] },
  { id: 'jeux', label: 'Jeux vidéo', q: 'video game music', sub: 'Mario, Zelda et cie', icon: 'trophy-fill', c: ['#8be04e', '#2a5a12'] }
]

export const PLAYER_COLORS = ['#ff4d5e', '#3d9bff', '#30d39b', '#ffb340']
export const PLAYER_KEYS = ['A', 'P', 'V', 'M']

// ---------- Outils ----------
export const mainArtist = (s = '') => s.split(/,| feat\.?| ft\.? | & | x | et /i)[0].trim()

export function dedupe(list) {
  const seen = new Set()
  const out = []
  for (const t of list) {
    if (!t?.id) continue
    const k = keyOf(t)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(t)
  }
  return out
}

export function myMusic() {
  const m = new Map()
  const add = (t) => { if (t?.id?.startsWith('dz:')) m.set(t.id, t) }
  likedTracks.value.forEach(add)
  Object.values(playlists.value).forEach((p) => playlistTracks(p).forEach(add))
  plays.value.forEach((p) => add(tracks.value[p.t]))
  return dedupe([...m.values()])
}

async function fromSearch(q) {
  const list = await deezer.searchPlaylists(q, 12)
  const good = list.filter((p) => (p.nb || 0) >= 30)
  const pick = good.find((p) => /deezer/i.test(p.by || '')) || good.sort((a, b) => (b.nb || 0) - (a.nb || 0))[0] || list[0]
  if (!pick) throw new Error('Aucune playlist trouvée pour ce thème')
  const p = await deezer.playlist(pick.id)
  return p.tracks
}

// Blind test d'un artiste : uniquement SES titres (pas ses featurings chez d'autres ni des reprises),
// pris dans ses titres phares ET dans ses albums, sans les versions live, remix ou instrumentales.
const OTHER_VERSION = /\b(live|remix|remixed|instrumental|karaok\w*|acoustique|acoustic|edit|mix|version|reprise|demo|maquette)\b/i
export async function artistPool(id) {
  const raw = String(id).replace(/^dz:/, '')
  const [a, top, albs] = await Promise.all([
    deezer.dz(`/artist/${raw}`),
    deezer.dz(`/artist/${raw}/top`, { limit: 100 }),
    deezer.dz(`/artist/${raw}/albums`, { limit: 100 }).catch(() => ({ data: [] }))
  ])
  const own = (t) => String(t.artist?.id) === raw
  const albums = shuffleArr(albs.data || []).slice(0, 12)
  const fromAlbums = await Promise.all(albums.map((al) => deezer.dz(`/album/${al.id}/tracks`, { limit: 60 })
    .then((r) => r.data.filter(own).map((t) => deezer.mapTrack(t, { ...al, artist: a })))
    .catch(() => [])))
  const tracks = [...top.data.filter(own).map((t) => deezer.mapTrack(t)), ...fromAlbums.flat()]
    .filter((t) => !OTHER_VERSION.test(`${t.title} ${t.version || ''}`))
  return { tracks, label: a.name, kind: 'artist' }
}

export async function searchArtists(q) {
  const r = await deezer.dz('/search/artist', { q, limit: 8 })
  return r.data.map(deezer.mapArtist)
}

const withPreview = (list) => list.filter((t) => t.preview)

// theme : { id, label, q } ou source { kind: 'playlist'|'album'|'artist', id }
export async function loadPool(theme) {
  let list = []
  let label = theme.label
  if (theme.kind === 'artist') {
    const r = await artistPool(theme.id)
    list = withPreview(r.tracks)
    label = 'Spécial ' + r.label
  } else if (theme.kind === 'album') {
    const a = await deezer.album(theme.id)
    list = withPreview(a.tracks)
    label = `Album « ${a.title} »`
  } else if (theme.kind === 'playlist') {
    if (String(theme.id).startsWith('dz:')) {
      const p = await deezer.playlist(theme.id)
      list = withPreview(p.tracks)
      label = `Playlist « ${p.title} »`
    } else {
      const p = playlists.value[theme.id]
      if (!p) throw new Error('Playlist introuvable')
      list = playlistTracks(p).filter((t) => t.id.startsWith('dz:'))
      label = `Playlist « ${p.name} »`
    }
  } else if (theme.id === 'mine') {
    list = myMusic()
  } else if (theme.id === 'top') {
    const c = await deezer.chart(0)
    list = withPreview(c.tracks)
  } else if (theme.q) {
    list = withPreview(await fromSearch(theme.q))
  }
  return { tracks: dedupe(list), label }
}

export function parseSource(s) {
  if (!s) return null
  const [kind, ...rest] = s.split(':')
  const id = rest.join(':')
  if (!['playlist', 'album', 'artist'].includes(kind) || !id) return null
  return { kind, id, label: kind === 'artist' ? 'Artiste' : kind === 'album' ? 'Album' : 'Playlist' }
}

export function pickRounds(pool, n) {
  const sh = shuffleArr(pool)
  const out = []
  const artists = new Set()
  for (const t of sh) {
    if (out.length >= n) break
    const a = norm(mainArtist(t.artist))
    if (!artists.has(a)) { artists.add(a); out.push(t) }
  }
  for (const t of sh) { if (out.length >= n) break; if (!out.includes(t)) out.push(t) }
  return out
}

export function makeChoices(ans, pool) {
  const ak = keyOf(ans), at = norm(ans.title), aa = norm(mainArtist(ans.artist))
  const cands = shuffleArr(pool.filter((t) => keyOf(t) !== ak && norm(t.title) !== at))
  const diff = cands.filter((t) => norm(mainArtist(t.artist)) !== aa)
  const used = new Set([at])
  const picked = []
  for (const t of [...diff, ...cands]) {
    if (picked.length >= 3) break
    const nt = norm(t.title)
    if (used.has(nt) || picked.includes(t)) continue
    used.add(nt)
    picked.push(t)
  }
  return shuffleArr([ans, ...picked])
}

export function fuzzy(input, target) {
  const a = norm(input), b = norm(target)
  if (!a || !b) return false
  if (a === b) return true
  const tol = Math.max(1, Math.floor(b.length * 0.22))
  if (lev(a, b) <= tol) return true
  if (a.length >= 3 && b.includes(a) && a.length >= b.length * 0.6) return true
  if (b.length >= 3 && a.includes(b)) return true
  // sans les espaces (ex. "daftpunk")
  const a2 = a.replace(/ /g, ''), b2 = b.replace(/ /g, '')
  return a2 === b2 || lev(a2, b2) <= tol
}

export const sameTrack = (a, b) => a.id === b.id || (norm(a.title) === norm(b.title) && fuzzy(mainArtist(a.artist), mainArtist(b.artist)))

// Indice : premières lettres de chaque mot
export const hintOf = (s) => s.split(' ').map((w) => (w ? w[0] + '·'.repeat(Math.max(0, Math.min(w.length - 1, 8))) : '')).join(' ')

// ---------- Défi du jour ----------
export const todayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const DAILY_STEPS = [1, 2, 4, 7, 11, 16]

export async function dailyTrack() {
  const c = await deezer.chart(0)
  const list = c.tracks.filter((t) => t.preview)
  if (!list.length) throw new Error('Défi indisponible aujourd’hui')
  const i = parseInt(hash('boum-defi-' + todayKey()), 36) % list.length
  return list[i]
}

// ---------- Lecture des extraits ----------
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA='

export class Clip {
  constructor() {
    this.a = new Audio()
    this.a.preload = 'auto'
    this.a.setAttribute('playsinline', '')
    this.urls = new Map()
    this.stopAt = null
    this.timer = null
    this.onStop = null
    this.a.addEventListener('timeupdate', () => {
      if (this.stopAt != null && this.a.currentTime >= this.stopAt) this.halt()
    })
    this.a.addEventListener('playing', () => {
      clearTimeout(this.timer)
      if (this.stopAt != null) this.timer = setTimeout(() => this.halt(), Math.max(0, (this.stopAt - this.a.currentTime) * 1000))
    })
  }
  halt() {
    clearTimeout(this.timer)
    this.a.pause()
    const cb = this.onStop
    this.onStop = null
    cb?.()
  }
  // À appeler dans un geste (clic) avant toute lecture asynchrone : débloque l'audio sur iPhone.
  unlock() {
    if (this.unlocked) return
    this.unlocked = true
    try { this.a.src = SILENT; const p = this.a.play(); p?.then(() => { if (this.a.src === SILENT) this.a.pause() }).catch(() => {}) } catch {}
  }
  async prepare(t) {
    const hit = this.urls.get(t.id)
    if (hit && Date.now() - hit.ts < 4 * 60e3) return hit.u
    const u = await deezer.freshPreview(t.id)
    if (!u) throw new Error('Pas d’extrait pour ce titre')
    this.urls.set(t.id, { u, ts: Date.now() })
    // préchargement réseau
    const pre = new Audio(); pre.preload = 'auto'; pre.src = u; this._pre = pre
    return u
  }
  // Lance un extrait. Synchrone si l'URL est déjà prête (important pour iPhone).
  start(t, { from = 0, until = null, onStop = null } = {}) {
    const hit = this.urls.get(t.id)
    const go = (u) => {
      clearTimeout(this.timer)
      this.stopAt = until
      this.onStop = onStop
      if (this.a.src !== u) this.a.src = u
      try { this.a.currentTime = from } catch {}
      return this.a.play()
    }
    if (hit) return go(hit.u)
    return this.prepare(t).then(go)
  }
  pause() { clearTimeout(this.timer); this.a.pause() }
  resume() { return this.a.play().catch(() => {}) }
  stop() { clearTimeout(this.timer); this.onStop = null; this.stopAt = null; this.a.pause() }
  get time() { return this.a.currentTime || 0 }
  destroy() { this.stop(); this.a.removeAttribute('src'); try { this.a.load() } catch {} }
}

export const ROUND_SECONDS = 30
export function speedPoints(t) {
  return Math.round(100 + 900 * Math.max(0, 1 - t / 26))
}
