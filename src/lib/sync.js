import { signal } from '@preact/signals'
import { FIREBASE } from '../config.js'
import { onChange, allRecords, mergeRemote, markClean } from './store.js'
import { debounce } from './util.js'

// Compte + synchronisation iPhone ⇄ ordinateur via Firebase (gratuit).
// Les fichiers audio ne sont pas synchronisés (trop lourds) : seulement playlists, favoris, historique, réglages.
export const syncEnabled = !!FIREBASE
export const user = signal(null) // { uid, email }
export const syncState = signal(syncEnabled ? 'loading' : 'off') // off | loading | signedout | syncing | idle | error
export const lastSync = signal(0)
export const syncError = signal('')

let fb = null, auth = null, fs = null, unsubSnap = null, unsubChange = null, uidCur = null

async function load() {
  if (fb) return fb
  const [appM, authM, fsM] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')])
  const app = appM.initializeApp(FIREBASE)
  auth = authM.getAuth(app)
  try { await authM.setPersistence(auth, authM.indexedDBLocalPersistence) } catch {}
  fs = fsM.getFirestore(app)
  fb = { authM, fsM }
  return fb
}

const docId = (key) => key.replace(/\//g, '∕')

export async function initSync() {
  if (!syncEnabled) return
  try {
    const { authM } = await load()
    authM.onAuthStateChanged(auth, (u) => {
      user.value = u ? { uid: u.uid, email: u.email } : null
      if (u) start(u.uid)
      else { stop(); syncState.value = 'signedout' }
    })
  } catch (e) {
    console.error(e)
    syncState.value = 'error'
    syncError.value = 'Service de compte injoignable'
  }
}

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
}

function stop() {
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
export const syncNow = () => pushDirty()
