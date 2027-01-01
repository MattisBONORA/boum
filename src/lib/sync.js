import { watchDrive } from './drive.js'
import { signal } from '@preact/signals'
import { FIREBASE } from '../config.js'
import { onChange, allRecords, mergeRemote, markClean, tracks, settings, setSharedPlaylists, setFamilyPlaylistIO } from './store.js'
import { debounce } from './util.js'
import { activeApp, profileList, rememberProfile } from './profiles.js'
import { myStats } from './famstats.js'
import { toast } from '../components/toast.js'

// Compte + synchronisation iPhone ⇄ ordinateur via Firebase (gratuit).
// Le compte synchronise les métadonnées. Le transfert des fichiers est lancé à la demande.
export const syncEnabled = !!FIREBASE
export const user = signal(null) // { uid, email }
export const syncState = signal(syncEnabled ? 'loading' : 'off') // off | loading | signedout | syncing | idle | error | offline
export const lastSync = signal(0)
export const syncError = signal('')

// ---------- Famille (accès sur invitation) ----------
// state : 'unknown' (on vérifie) | 'signedout' | 'none' (compte sans adhésion) | 'member' | 'admin'
//         | 'offline' (compte connecté, mais adhésion jamais vue sur cet appareil et réseau absent)
// Le dernier compte membre de cet appareil est retenu : l'app s'ouvre tout de suite, même hors ligne.
const MEMBER_KEY = 'boum-member' + (activeApp() ? ':' + activeApp() : '')
const cachedMember = localStorage.getItem(MEMBER_KEY) || ''
// La clé de recherche de la famille reste sur l'appareil. Avant, elle n'arrivait qu'une fois la connexion rétablie :
// un titre nouveau touché juste après l'ouverture passait en extrait, surtout sur téléphone.
const FKEY_KEY = 'boum-family-key' + (activeApp() ? ':' + activeApp() : '')
const readKey = () => { try { return localStorage.getItem(FKEY_KEY) || '' } catch { return '' } }
const keepKey = (k) => { try { k ? localStorage.setItem(FKEY_KEY, k) : localStorage.removeItem(FKEY_KEY) } catch {} }
export const family = signal({ state: syncEnabled ? (cachedMember ? 'member' : 'unknown') : 'member', size: 0, admin: '', ytKey: cachedMember ? readKey() : '' })
let begun = false, familySeen
const familyIn = new Promise((resolve) => { familySeen = resolve })
// Première ouverture d'un membre : laisser le temps à la clé d'arriver, au lieu de renoncer aussitôt.
export const waitFamily = (ms) => begun && isFamilyMember() ? Promise.race([familyIn, new Promise((resolve) => setTimeout(resolve, ms))]) : Promise.resolve()
// Vrai dès que le catalogue familial est suivi en direct.
let catalog = false
export const catalogLive = () => catalog
export const familyKey = () => family.value.ytKey || ''
export const isFamilyMember = () => family.value.state === 'member' || family.value.state === 'admin'
let unsubFam = null
let unsubPl = null
let unsubPeople = null, unsubInbox = null
let me = { uid: '', name: '' }
export const people = signal([]) // les membres (prénoms), pour « Envoyer à… »
export const inbox = signal([]) // titres reçus de la famille
// Vidéos trouvées par la famille, gardées sur l'appareil (titre → vidéo) et mises à jour en direct :
// on ne relit que les nouvelles, pour rester dans les limites gratuites de la base.
const FV_KEY = 'boum-famvideos'
function readFV() { try { return JSON.parse(localStorage.getItem(FV_KEY) || '{"m":{},"last":0}') } catch { return { m: {}, last: 0 } } }
const fv0 = readFV()
export const famVideos = signal(fv0.m || {})
let fvLast = fv0.last || 0
let unsubFV = null
const saveFV = debounce(() => { try { localStorage.setItem(FV_KEY, JSON.stringify({ m: famVideos.value, last: fvLast })) } catch {} }, 2000)

let fb = null, auth = null, fs = null, unsubSnap = null, unsubChange = null, uidCur = null

async function load() {
  if (fb) return fb
  const [appM, authM, fsM] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')])
  const app = activeApp() ? appM.initializeApp(FIREBASE, activeApp()) : appM.initializeApp(FIREBASE)
  auth = authM.getAuth(app)
  try { await authM.setPersistence(auth, authM.indexedDBLocalPersistence) } catch {}
  fs = fsM.getFirestore(app)
  fb = { authM, fsM }
  return fb
}

const docId = (key) => key.replace(/\//g, '∕')

export async function initSync() {
  if (!syncEnabled) return
  begun = true
  try {
    const { authM } = await load()
    authM.onAuthStateChanged(auth, (u) => {
      user.value = u ? { uid: u.uid, email: u.email } : null
      if (u) checkFamily(u)
      else {
        stop()
        unsubFam?.(); unsubFam = null
        unsubPl?.(); unsubPl = null
        unsubFV?.(); unsubFV = null
        catalog = false
        keepKey('')
        familySeen()
        setSharedPlaylists([])
        setFamilyPlaylistIO(null)
        syncState.value = 'signedout'
        localStorage.removeItem(MEMBER_KEY)
        family.value = { ...family.value, state: 'signedout', ytKey: '' }
      }
    })
  } catch (e) {
    console.error(e)
    syncState.value = 'error'
    syncError.value = 'Service de compte injoignable'
    if (family.value.state === 'unknown') family.value = { ...family.value, state: 'offline' }
    retryLater()
  }
}

// Sans réseau (ou réseau trop lent), la question « est-il de la famille ? » reste sans réponse. Ce n'est pas un
// « non » : un membre déjà reconnu sur cet appareil garde l'app ouverte et ses titres téléchargés. Avant le
// 01/01/2027, Boum le renvoyait à « Entre le code d'accès » et effaçait son adhésion et la clé de la famille.
// Les données de la famille restent protégées par le serveur (firestore.rules).
function unchecked(u) {
  const p = profileList().find((x) => x.app === activeApp() && x.uid === u.uid)
  // Le prénom n'est noté qu'une fois membre : il répare les appareils dont l'adhésion avait été effacée à tort.
  const known = localStorage.getItem(MEMBER_KEY) === u.uid || !!p?.name
  if (known) {
    localStorage.setItem(MEMBER_KEY, u.uid)
    if (!me.uid) me = { uid: u.uid, name: p?.name || (u.email || '').split('@')[0] }
  }
  family.value = { ...family.value, state: known ? (family.value.state === 'admin' ? 'admin' : 'member') : 'offline', ytKey: known ? family.value.ytKey || readKey() : '' }
  syncState.value = 'offline'
  retryLater()
}
// Nouvelle vérification : au retour du réseau, au retour sur l'app, sinon de plus en plus rarement (20 s à 5 min).
let retryTimer = null, retryWait = 20000
function retryLater() {
  clearTimeout(retryTimer)
  retryTimer = setTimeout(() => { if (navigator.onLine && !document.hidden) recheck(); else retryLater() }, retryWait)
  retryWait = Math.min(retryWait * 2, 300000)
}
export async function recheck() {
  if (!retryTimer) return
  clearTimeout(retryTimer)
  retryTimer = null
  if (!fb || !user.value) return fb ? undefined : initSync()
  const u = auth.currentUser
  if (u && uidCur !== u.uid) await checkFamily(u)
}
const backOnline = () => { if (navigator.onLine && !document.hidden) { retryWait = 20000; recheck() } }
addEventListener('online', backOnline)
document.addEventListener('visibilitychange', backOnline)

// Une seule vérification à la fois par compte : elle branche toute l'écoute en direct de la famille.
let checking = null
function checkFamily(u) {
  if (checking?.uid !== u.uid) {
    const run = { uid: u.uid, done: verifyFamily(u).finally(() => { if (checking === run) checking = null }) }
    checking = run
  }
  return checking.done
}

// Fait-il partie de la famille ? Si oui : synchro + écoute des infos de la famille (clé YouTube…).
async function verifyFamily(u) {
  const { fsM } = fb
  let member = false
  rememberProfile({ app: activeApp(), uid: u.uid, email: u.email || '' })
  try {
    const m = await fsM.getDoc(fsM.doc(fs, 'family', 'main', 'members', u.uid))
    member = m.exists()
    if (member && m.data()?.name) rememberProfile({ app: activeApp(), name: m.data().name })
  } catch (e) {
    if (auth.currentUser?.uid !== u.uid) return
    if (e?.code !== 'permission-denied') return unchecked(u)
  }
  if (auth.currentUser?.uid !== u.uid) return // déconnecté pendant la vérification
  clearTimeout(retryTimer)
  retryTimer = null
  if (!member) {
    localStorage.removeItem(MEMBER_KEY)
    rememberProfile({ app: activeApp(), name: '' })
    keepKey('')
    familySeen()
    family.value = { ...family.value, state: 'none', ytKey: '' }
    syncState.value = 'idle'
    return
  }
  localStorage.setItem(MEMBER_KEY, u.uid)
  unsubFam?.()
  unsubFam = fsM.onSnapshot(fsM.doc(fs, 'family', 'main'), (d) => {
    const v = d.data() || {}
    family.value = { state: v.admin === u.uid ? 'admin' : 'member', size: v.size || 0, admin: v.admin || '', ytKey: v.ytKey || '' }
    if (d.exists()) keepKey(v.ytKey || '')
    familySeen()
  }, () => { family.value = { ...family.value, state: 'member' } })
  // Playlists partagées : on les suit en direct et on sait les écrire.
  unsubPl?.()
  unsubPl = fsM.onSnapshot(fsM.collection(fs, 'family', 'main', 'playlists'), (s) => {
    setSharedPlaylists(s.docs.map((d) => d.data()).filter((p) => p && p.id))
  }, () => {})
  const myName = (await fsM.getDoc(fsM.doc(fs, 'family', 'main', 'members', u.uid)).catch(() => null))?.data()?.name || (u.email || '').split('@')[0]
  setFamilyPlaylistIO({
    video: (id) => famVideos.value[id],
    save: (p) => fsM.setDoc(fsM.doc(fs, 'family', 'main', 'playlists', p.id), p).catch((e) => { console.warn('playlist partagée', e); toast('Modification de la playlist refusée : réessaie dans un instant') }),
    remove: (id) => fsM.deleteDoc(fsM.doc(fs, 'family', 'main', 'playlists', id)).catch(() => {})
  }, { uid: u.uid, name: myName, alias: (u.email || '').split('@')[0] })
  me = { uid: u.uid, name: myName }
  // Annuaire (prénoms), titres reçus, et mes chiffres pour le Récap de la famille.
  fsM.setDoc(fsM.doc(fs, 'family', 'main', 'people', u.uid), { name: myName, at: Date.now() }, { merge: true }).catch(() => {})
  unsubPeople?.()
  unsubPeople = fsM.onSnapshot(fsM.collection(fs, 'family', 'main', 'people'), (s) => { people.value = s.docs.map((d) => ({ uid: d.id, ...d.data() })) }, () => {})
  unsubInbox?.()
  let first = true
  unsubInbox = fsM.onSnapshot(fsM.collection(fs, 'family', 'main', 'inbox', u.uid, 'items'), (s) => {
    const list = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.at || 0) - (a.at || 0))
    if (!first) for (const ch of s.docChanges()) if (ch.type === 'added') { const d = ch.doc.data(); toast(`${d.from || 'Quelqu’un'} t’a envoyé « ${d.track?.title || 'un titre'} »`, { icon: 'paper-plane-tilt' }) }
    first = false
    inbox.value = list
  }, () => {})
  unsubFV?.()
  unsubFV = fsM.onSnapshot(fsM.query(fsM.collection(fs, 'family', 'main', 'videos'), fsM.where('at', '>=', Math.max(0, Math.min(Date.now(), fvLast) - 60000))), (s) => {
    if (!s.metadata?.fromCache) catalog = true
    if (!s.docChanges().length) return
    const m = { ...famVideos.value }
    for (const ch of s.docChanges()) {
      const d = ch.doc.data()
      if (!d?.yt) continue
      m[ch.doc.id.replace(/∕/g, '/')] = d.yt
      if (d.at > fvLast && d.at <= Date.now()) fvLast = d.at
    }
    famVideos.value = m
    saveFV()
  }, () => toast('Catalogue familial indisponible. Boum garde les liens déjà reçus.'))
  // Salons de blind test ouverts (moins de 3 h), avec une notification quand quelqu'un en lance un.
  let firstRooms = true
  fsM.onSnapshot(fsM.query(fsM.collection(fs, 'family', 'main', 'rooms'), fsM.where('created', '>', Date.now() - ROOM_TTL)), (s) => {
    const list = s.docs.map((d) => ({ code: d.id, ...d.data() })).filter((r) => r.status !== 'end' && Date.now() - r.created < ROOM_TTL).sort((a, b) => b.created - a.created)
    if (!firstRooms) for (const ch of s.docChanges()) {
      const r = ch.doc.data()
      if (ch.type === 'added' && r.host !== me.uid) toast(`${r.hostName || 'Quelqu’un'} lance un blind test en famille`, { icon: 'lightning', ms: 12000, action: { label: 'Rejoindre', run: () => { location.hash = '#/blindtest?join=' + encodeURIComponent(ch.doc.id) } } })
    }
    firstRooms = false
    openRooms.value = list
  }, () => {})
  const pub = () => fsM.setDoc(fsM.doc(fs, 'family', 'main', 'stats', u.uid), { ...myStats(), name: myName, at: Date.now() }).catch(() => {})
  setTimeout(pub, 8000)
  setInterval(pub, 3600e3)
  start(u.uid)
  setTimeout(() => shareKnown(u.uid), 4000)
}

// Toutes les vidéos déjà trouvées par ce compte (avant la famille, ou sur un autre appareil)
// vont dans l'espace commun : la famille les écoute en entier sans dépenser de recherche.
// On recommence de temps en temps pour rattraper celles trouvées entre-temps.
async function shareKnown(uid) {
  if (!isFamilyMember() || uid !== uidCur || auth?.currentUser?.uid !== uid) return
  const { fsM } = fb
  const picks = settings.value.ytPicks || {}
  const list = []
  for (const t of Object.values(tracks.value)) {
    const id = picks[t.id] || t.yt
    if (!id || id === '-' || t.src === 'youtube' || famVideos.value[t.id]) continue
    if (!(picks[t.id] || t.ytPick || (t.ytv || 0) >= 2)) continue
    list.push({ k: t.id, yt: id, ytAlt: t.ytAlt || '' })
  }
  if (!list.length) return
  try {
    for (let i = 0; i < list.length; i += 400) {
      const b = fsM.writeBatch(fs)
      for (const x of list.slice(i, i + 400)) b.set(fsM.doc(fs, 'family', 'main', 'videos', vid(x.k)), { yt: x.yt, ytAlt: x.ytAlt, at: Date.now() }, { merge: true })
      await b.commit()
    }
  } catch (e) { console.warn('partage des vidéos', e) }
}

// Envoyer un titre à quelqu'un de la famille (il le retrouve dans « Pour toi »).
export async function sendTrack(toUid, track) {
  const { fsM } = await load()
  await fsM.addDoc(fsM.collection(fs, 'family', 'main', 'inbox', toUid, 'items'), { track, from: me.name, fromUid: me.uid, at: Date.now() })
}
export async function dismissInbox(id) {
  const { fsM } = await load()
  if (me.uid) await fsM.deleteDoc(fsM.doc(fs, 'family', 'main', 'inbox', me.uid, 'items', id)).catch(() => {})
}
export async function familyStats() {
  const { fsM } = await load()
  const s = await fsM.getDocs(fsM.collection(fs, 'family', 'main', 'stats'))
  return s.docs.map((d) => ({ uid: d.id, ...d.data() }))
}
export const myUid = () => me.uid
export const myName = () => me.name

// ---------- Blind test en famille : salons ----------
// family/main/rooms/{code} : la partie (créée et pilotée par l'hôte)
// family/main/rooms/{code}/players/{uid} : chaque joueur écrit ses réponses et son score
const ROOM_TTL = 3 * 3600e3
const roomRef = (fsM, code) => fsM.doc(fs, 'family', 'main', 'rooms', code)
const playerRef = (fsM, code, uid) => fsM.doc(fs, 'family', 'main', 'rooms', code, 'players', uid)
export const openRooms = signal([])
export async function createRoom(data) {
  const { fsM } = await load()
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const code = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join('')
  await fsM.setDoc(roomRef(fsM, code), { ...data, host: me.uid, hostName: me.name, status: 'lobby', round: -1, phase: 'lobby', created: Date.now() })
  return code
}
export async function updateRoom(code, patch) {
  const { fsM } = await load()
  await fsM.updateDoc(roomRef(fsM, code), patch)
}
export async function joinRoom(code) {
  const { fsM } = await load()
  if ((await fsM.getDoc(playerRef(fsM, code, me.uid))).exists()) return // déjà dans le salon : on garde son score
  await fsM.setDoc(playerRef(fsM, code, me.uid), { name: me.name || 'Moi', score: 0, answers: {}, at: Date.now() })
}
export async function leaveRoom(code) {
  const { fsM } = await load()
  await fsM.deleteDoc(playerRef(fsM, code, me.uid)).catch(() => {})
}
export async function answerRoom(code, n, ans, score) {
  const { fsM } = await load()
  await fsM.updateDoc(playerRef(fsM, code, me.uid), { ['answers.' + n]: ans, score })
}
export async function watchRoom(code, cb) {
  const { fsM } = await load()
  return fsM.onSnapshot(roomRef(fsM, code), (s) => cb(s.exists() ? { code, ...s.data() } : null), () => cb(null))
}
export async function watchPlayers(code, cb) {
  const { fsM } = await load()
  return fsM.onSnapshot(fsM.collection(fs, 'family', 'main', 'rooms', code, 'players'), (s) => cb(s.docs.map((d) => ({ uid: d.id, ...d.data() }))), () => {})
}

const famErr = (e) => new Error(e?.code === 'permission-denied' ? 'Code incorrect, ou famille complète (15 personnes)' : 'Impossible pour le moment, réessaie')

// Entrer dans la famille avec le code d'accès.
export async function joinFamily(code, name) {
  const { fsM } = await load()
  const u = auth.currentUser
  if (!u) throw new Error('Connecte-toi d’abord')
  const b = fsM.writeBatch(fs)
  b.set(fsM.doc(fs, 'family', 'main', 'members', u.uid), { code: String(code).trim(), email: u.email || '', name: (name || '').trim(), joined: Date.now() })
  b.update(fsM.doc(fs, 'family', 'main'), { size: fsM.increment(1) })
  try { await b.commit() } catch (e) { throw famErr(e) }
  await checkFamily(u)
}

// Première fois seulement : l'organisateur crée la famille et son code.
export async function createFamily(code, name) {
  const { fsM } = await load()
  const u = auth.currentUser
  if (!u) throw new Error('Connecte-toi d’abord')
  try {
    await fsM.setDoc(fsM.doc(fs, 'family', 'main'), { admin: u.uid, size: 0, ytKey: '' })
    await fsM.setDoc(fsM.doc(fs, 'family', 'main', 'secret', 'code'), { code: String(code).trim() })
    await fsM.setDoc(fsM.doc(fs, 'family', 'main', 'members', u.uid), { email: u.email || '', name: (name || '').trim(), joined: Date.now(), admin: true })
  } catch (e) { throw new Error(e?.code === 'permission-denied' ? 'La famille existe déjà : demande le code à son organisateur' : 'Impossible pour le moment') }
  await checkFamily(u)
}

// Organisateur : changer le code, la clé YouTube commune, voir et retirer des membres.
export async function setFamilyCode(code) {
  const { fsM } = await load()
  await fsM.setDoc(fsM.doc(fs, 'family', 'main', 'secret', 'code'), { code: String(code).trim() })
}
export async function getFamilyCode() {
  const { fsM } = await load()
  return (await fsM.getDoc(fsM.doc(fs, 'family', 'main', 'secret', 'code'))).data()?.code || ''
}
export async function setFamilyKey(key) {
  const { fsM } = await load()
  await fsM.updateDoc(fsM.doc(fs, 'family', 'main'), { ytKey: String(key).trim() })
}
export async function listMembers() {
  const { fsM } = await load()
  const s = await fsM.getDocs(fsM.collection(fs, 'family', 'main', 'members'))
  return s.docs.map((d) => ({ uid: d.id, ...d.data(), code: undefined })).sort((a, b) => (a.joined || 0) - (b.joined || 0))
}
export async function removeMember(uid) {
  const { fsM } = await load()
  const b = fsM.writeBatch(fs)
  b.delete(fsM.doc(fs, 'family', 'main', 'members', uid))
  b.update(fsM.doc(fs, 'family', 'main'), { size: fsM.increment(-1) })
  await b.commit()
}

// Vidéos trouvées, partagées avec toute la famille : un titre n'est cherché qu'une fois pour tous.
const vid = (trackId) => String(trackId).replace(/\//g, '∕')
export async function sharedVideo(trackId) {
  if (!isFamilyMember() || !auth?.currentUser) return null
  const { fsM } = fb
  try { return (await fsM.getDoc(fsM.doc(fs, 'family', 'main', 'videos', vid(trackId)))).data() || null } catch { return null }
}
export function shareVideo(trackId, data) {
  if (!isFamilyMember() || !auth?.currentUser) return
  if (data?.yt) {
    famVideos.value = { ...famVideos.value, [trackId]: data.yt }
    saveFV()
  }
  const { fsM } = fb
  // Les listes de résultats sont lues à la demande. Seuls les liens de
  // titres ont un champ « at » et alimentent l'abonnement en temps réel.
  const payload = data.yt ? { ...data, at: Date.now() } : data
  fsM.setDoc(fsM.doc(fs, 'family', 'main', 'videos', vid(trackId)), payload, { merge: true }).catch(() => {
    if (data.yt && famVideos.value[trackId] === data.yt) {
      const remaining = { ...famVideos.value }
      delete remaining[trackId]
      famVideos.value = remaining
      saveFV()
    }
    toast('Partage familial en échec.')
  })
}

let stopDrive
function start(uid) {
  if (uidCur === uid) return
  stop()
  uidCur = uid
  const { fsM } = fb
  const col = fsM.collection(fs, 'users', uid, 'records')
  syncState.value = 'syncing'
  unsubSnap = fsM.onSnapshot(col, (snap) => {
    for (const ch of snap.docChanges()) {
      if (ch.type === 'removed' || ch.doc.metadata.hasPendingWrites) continue
      const d = ch.doc.data()
      try { mergeRemote({ key: d.key, v: d.v ? JSON.parse(d.v) : null, u: d.u, d: !!d.d }) } catch (e) { console.warn('sync: record illisible', d.key, e) }
    }
    lastSync.value = Date.now()
    syncState.value = 'idle'
    pushDirty()
  }, (err) => {
    console.error(err)
    syncState.value = 'error'
    syncError.value = err.code === 'permission-denied' ? 'Accès refusé par le serveur' : 'Synchronisation interrompue'
  })
  unsubChange = onChange(() => schedulePush())
  const ref = fsM.doc(fs, 'users', uid, 'cloud', 'drive')
  const active = () => uidCur === uid && auth.currentUser?.uid === uid && user.value?.uid === uid && isFamilyMember()
  stopDrive = watchDrive({
    uid, active,
    listen: fn => fsM.onSnapshot(ref, snap => {
      if (active() && !snap.metadata.hasPendingWrites) fn(snap.data())
    }, () => {}),
    bind: (key, client) => fsM.runTransaction(fs, async tx => {
      const old = (await tx.get(ref)).data()
      if (!active() || (old?.key && (old.key !== key || old.client !== client))) return false
      if (!old) tx.set(ref, { key, client })
      return true
    }),
    notify: () => {
      if (active()) fsM.updateDoc(ref, { revision: fsM.increment(1) }).catch(() => {})
    }
  })
}

function stop() {
  stopDrive?.()
  stopDrive = null
  unsubSnap?.(); unsubChange?.()
  unsubSnap = unsubChange = null
  uidCur = null
}

let pushing = false
async function pushDirty() {
  if (!uidCur || pushing || !navigator.onLine) return
  const dirty = allRecords().filter((r) => r.dirty)
  if (!dirty.length) return
  pushing = true
  syncState.value = 'syncing'
  const { fsM } = fb
  try {
    for (let i = 0; i < dirty.length; i += 400) {
      const chunk = dirty.slice(i, i + 400)
      const batch = fsM.writeBatch(fs)
      for (const r of chunk) {
        batch.set(fsM.doc(fs, 'users', uidCur, 'records', docId(r.key)), { key: r.key, v: r.d ? '' : JSON.stringify(r.v), u: r.u, d: !!r.d })
      }
      await batch.commit()
      markClean(chunk.map((r) => ({ key: r.key, u: r.u })))
    }
    lastSync.value = Date.now()
    syncState.value = 'idle'
  } catch (e) {
    console.error(e)
    syncState.value = 'error'
    syncError.value = 'Envoi impossible pour le moment'
  } finally {
    pushing = false
    if (allRecords().some((r) => r.dirty)) schedulePush()
  }
}
const schedulePush = debounce(pushDirty, 1500)
addEventListener('online', () => schedulePush())

const MSG = {
  'auth/invalid-email': 'Adresse e-mail invalide',
  'auth/missing-password': 'Mot de passe manquant',
  'auth/weak-password': 'Mot de passe trop court (6 caractères minimum)',
  'auth/email-already-in-use': 'Un compte existe déjà avec cet e-mail : connecte-toi',
  'auth/invalid-credential': 'E-mail ou mot de passe incorrect',
  'auth/wrong-password': 'E-mail ou mot de passe incorrect',
  'auth/user-not-found': 'Aucun compte avec cet e-mail',
  'auth/too-many-requests': 'Trop de tentatives, réessaie dans quelques minutes',
  'auth/network-request-failed': 'Pas de connexion Internet',
  'auth/operation-not-allowed': 'La connexion par e-mail n’est pas encore activée sur le serveur'
}
const err = (e) => new Error(MSG[e.code] || e.message || 'Erreur')

export async function signUp(email, pass) {
  const { authM } = await load()
  try { await authM.createUserWithEmailAndPassword(auth, email.trim(), pass) } catch (e) { throw err(e) }
}
export async function signIn(email, pass) {
  const { authM } = await load()
  try { await authM.signInWithEmailAndPassword(auth, email.trim(), pass) } catch (e) { throw err(e) }
}
export async function signOut() {
  const { authM } = await load()
  await authM.signOut(auth)
}
export async function resetPassword(email) {
  const { authM } = await load()
  try { await authM.sendPasswordResetEmail(auth, email.trim()) } catch (e) { throw err(e) }
}
export const syncNow = () => (retryTimer ? recheck() : pushDirty())

// Seuls les deux appareils du même compte peuvent échanger une offre WebRTC.
// Le document sert à la mise en relation, jamais au transport des fichiers.
export function transferRoom(code) {
  const uid = user.value?.uid
  if (!uid || uid !== uidCur || auth?.currentUser?.uid !== uid || !isFamilyMember()) throw new Error('Attends la synchronisation du compte.')
  if (!/^\d{8}$/.test(code)) throw new Error('Entre les huit chiffres du code.')
  const { doc, runTransaction, onSnapshot, deleteDoc, getDocFromServer } = fb.fsM
  const ref = doc(fs, 'users', uid, 'transfers', code)
  function check(data) {
    if (!data || Date.now() >= data.expires || data.answer) throw new Error('Code inconnu, expiré ou déjà utilisé.')
    return data.offer
  }
  return {
    async publish(offer) {
      await runTransaction(fs, async (tx) => {
        const old = (await tx.get(ref)).data()
        if (old?.expires > Date.now()) throw new Error('Relance l’envoi pour obtenir un nouveau code.')
        tx.set(ref, { offer, expires: Date.now() + 300000 })
      })
    },
    listen(fn, fail) {
      return onSnapshot(ref, (snapshot) => {
        if (snapshot.data()?.answer) fn(snapshot.data().answer)
      }, fail)
    },
    async read() { return check((await getDocFromServer(ref)).data()) },
    async accept(offer, answer) {
      await runTransaction(fs, async (tx) => {
        if (check((await tx.get(ref)).data()) !== offer) throw new Error('Le code a changé.')
        tx.update(ref, { answer })
      })
    },
    clear() { deleteDoc(ref).catch(() => {}) }
  }
}
