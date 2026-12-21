// Les fichiers restent dans l'espace privé de Boum sur Google Drive.
// Firebase ne reçoit que l'identifiant public du client, une empreinte
// du compte Drive et un signal de changement. Aucun jeton ni fichier.
import { signal } from '@preact/signals'
import { fmtBytes, plural } from './util.js'
import { db } from './db.js'
import { tracks, offline, saveBlob } from './store.js'

const scope = 'https://www.googleapis.com/auth/drive.appdata'
const api = 'https://www.googleapis.com/'
const clientPattern = /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/
export const validClient = id => clientPattern.test(id)
export const driveClient = signal(import.meta.env.VITE_GOOGLE_CLIENT_ID || '')
export const driveStatus = signal('')
export const driveConnected = signal(false)
export const driveBusy = signal(false)
let account, session, library, expiry, delay

export function loadGoogle() {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  return library ||= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.onload = resolve
    script.onerror = () => { library = null; script.remove(); reject(new Error('Google est inaccessible.')) }
    document.head.appendChild(script)
  })
}

async function fingerprint(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('')
}

export function disconnectDrive(message = 'Déconnecté sur cet appareil. Tes fichiers sont conservés.') {
  clearTimeout(expiry)
  clearTimeout(delay)
  clearTimeout(session?.timeout)
  session?.controller.abort()
  session = null
  driveConnected.value = driveBusy.value = false
  driveStatus.value = message
}

function check(s) {
  if (s !== session || !s.owner.active()) throw new DOMException('Session terminée', 'AbortError')
}

async function request(s, path, options = {}) {
  check(s)
  const res = await fetch(api + path, { ...options, signal: s.controller.signal, cache: 'no-store',
    headers: { ...options.headers, Authorization: 'Bearer ' + s.token } })
  check(s)
  if (res.status === 401) {
    disconnectDrive('Autorisation expirée. Reconnecte Google Drive.')
    throw new Error()
  }
  if (!res.ok) {
    const error = (await res.json().catch(() => null))?.error
    const reason = error?.details?.find(d => d.reason)?.reason || error?.errors?.[0]?.reason
    if (reason === 'storageQuotaExceeded') throw new Error('Ton Drive est plein.')
    if (['accessNotConfigured', 'SERVICE_DISABLED'].includes(reason)) {
      throw new Error('Drive API désactivée. Active Google Drive API dans le projet du client OAuth puis réessaie dans quelques minutes.')
    }
    if (['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'].includes(reason)) {
      throw new Error('Autorisation insuffisante pour accéder aux données de Boum sur Drive.')
    }
    throw new Error(res.status === 403 ? 'Google Drive a refusé la requête (403). Vérifie les autorisations et le quota.' :
      'Google Drive est indisponible (' + res.status + '). Réessaie.')
  }
  return res
}

function authMessage(code) {
  switch (code) {
    case 'popup_failed_to_open': return 'Fenêtre bloquée. Autorise les fenêtres pour ' + location.origin + ' et réessaie.'
    case 'popup_closed': return 'Fenêtre fermée avant la réponse de Google. Vérifie le message affiché dans cette fenêtre.'
    case 'access_denied': return 'Google a refusé l’accès (access_denied). Vérifie le compte choisi et les utilisateurs tests du projet du client OAuth.'
    case 'redirect_uri_mismatch':
    case 'origin_mismatch': return 'Origine refusée. Ajoute ' + location.origin + ' aux origines JavaScript du client Web.'
    case 'unauthorized_client':
    case 'invalid_client': return 'Client refusé par Google. Vérifie que cet ID est celui d’une application Web.'
    default: return 'Google n’a pas confirmé la connexion. Vérifie la fenêtre Google et réessaie.'
  }
}

export function connectDrive(client) {
  const owner = account
  if (!owner?.active()) { driveStatus.value = 'Attends la synchronisation du compte Boum.'; return }
  if (!validClient(client) || !window.google?.accounts?.oauth2 || session) return
  const s = session = { owner, controller: new AbortController(), client }
  driveBusy.value = true
  driveStatus.value = 'Choisis ton compte dans la fenêtre Google. Si elle reste fermée, autorise les fenêtres pour ce site.'
  const fail = msg => { if (session === s) disconnectDrive(msg) }
  s.timeout = setTimeout(() => fail('Aucune réponse de Google en deux minutes. Vérifie le message dans la fenêtre Google, puis réessaie.'), 120000)
  try {
    google.accounts.oauth2.initTokenClient({
      client_id: client, scope, include_granted_scopes: false,
      error_callback: err => fail(authMessage(err?.type)),
      callback: async result => {
        if (session !== s) return
        clearTimeout(s.timeout)
        if (result.error) return fail(authMessage(result.error))
        if (!result.access_token || !result.scope?.split(' ').includes(scope)) return fail('Autorisation Drive annulée ou incomplète.')
        driveStatus.value = 'Google a accepté. Vérification du Drive…'
        s.timeout = setTimeout(() => fail('Connexion trop longue après autorisation. Vérifie le réseau et réessaie.'), 30000)
        s.token = result.access_token
        expiry = setTimeout(() => fail('Autorisation expirée. Reconnecte Google Drive.'), result.expires_in * 1000)
        try {
          const info = await (await request(s, 'drive/v3/about?fields=user(permissionId),storageQuota(limit,usage)')).json()
          if (!info.user?.permissionId) return fail('Compte Drive non reconnu.')
          s.key = await fingerprint(owner.uid + ':' + info.user.permissionId)
          check(s)
          driveStatus.value = 'Association au compte Boum…'
          if (!await owner.bind(s.key, client)) return fail('Ce compte Boum est déjà lié à un autre Drive. Choisis le même compte Google.')
          check(s)
          const quota = info.storageQuota
          s.space = quota?.limit && quota.usage != null
            ? ' Espace libre du compte Google à la connexion · ' + fmtBytes(Math.max(0, quota.limit - quota.usage)) + '.'
            : ''
          clearTimeout(s.timeout)
          driveConnected.value = true
          driveBusy.value = false
          syncDrive()
        } catch (e) {
          if (e.code === 'permission-denied') fail('Boum a refusé l’association. Vérifie ton compte et ton accès famille.')
          else if (e.name === 'Error') fail(e.message)
          else fail('Connexion interrompue après autorisation. Vérifie le réseau puis réessaie.')
        }
      }
    }).requestAccessToken({ prompt: 'select_account' })
  } catch { fail('Vérifie l’identifiant OAuth Web de Boum.') }
}

async function listFiles(s) {
  const files = new Map(), sizes = new Map()
  let pageToken
  do {
    const q = new URLSearchParams({ spaces: 'appDataFolder', q: "trashed = false and name contains '" + s.key + "-'",
      pageSize: 1000, fields: 'nextPageToken,files(id,name,size,mimeType)' })
    if (pageToken) q.set('pageToken', pageToken)
    const result = await (await request(s, 'drive/v3/files?' + q)).json()
    for (const f of result.files) {
      if (!f.name.startsWith(s.key + '-') || !/^[\w-]+$/.test(f.id)) continue
      files.set(f.name.slice(s.key.length + 1), f)
      sizes.set(f.id, Number(f.size))
    }
    pageToken = result.nextPageToken
  } while (pageToken)
  return { files, sizes }
}

async function upload(s, id, blob) {
  const type = /^audio\/[\w.+-]+$/i.test(blob.type) ? blob.type : 'audio/mpeg'
  const boundary = 'boum' + crypto.randomUUID()
  const metadata = JSON.stringify({ name: s.key + '-' + id, parents: ['appDataFolder'], mimeType: type })
  const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n', metadata,
    '\r\n--' + boundary + '\r\nContent-Type: ' + type + '\r\n\r\n', blob, '\r\n--' + boundary + '--\r\n'])
  const res = await request(s, 'upload/drive/v3/files?uploadType=multipart&fields=id,size', {
    method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body
  })
  const f = await res.json()
  if (+f.size !== blob.size) throw new Error('Envoi incomplet. Vérifie le fichier dans Boum.')
  return f
}

function schedule() {
  if (!driveConnected.value) return
  clearTimeout(delay)
  delay = setTimeout(() => syncDrive(), 800)
}

export async function syncDrive(manual = false) {
  const s = session
  if (!driveConnected.value || !s) return
  if (driveBusy.value) { s.repeat = true; return }
  driveBusy.value = true
  const paused = () => !navigator.onLine || document.hidden || (!manual && navigator.connection?.saveData)
  try {
    if (paused()) return
    driveStatus.value = 'Vérification de Drive…'
    const { files, sizes } = await listFiles(s)
    const receipts = 'drive:' + s.key
    const seen = new Map(await db.kvGet(receipts) || [])
    s.waiting = new Set()
    const known = id => {
      if (Object.prototype.hasOwnProperty.call(tracks.value, id)) return true
      s.waiting.add(id)
      return false
    }
    for (const id of [...offline.value]) {
      check(s)
      if (paused()) return
      if (!known(id) || files.has(id)) continue
      const blob = await db.getBlob(id)
      if (!blob?.size) continue
      driveStatus.value = 'Envoi · ' + tracks.value[id]?.title
      const file = await upload(s, id, blob)
      check(s)
      files.set(id, file)
      sizes.set(file.id, Number(file.size))
      s.owner.notify()
    }
    for (const [id, file] of files) {
      check(s)
      if (paused()) return
      if (!known(id)) continue
      // Un retrait local volontaire ne doit pas être annulé au prochain passage.
      if (!offline.value.has(id) && (manual || seen.get(id) !== file.id)) {
        driveStatus.value = 'Réception · ' + tracks.value[id].title
        const blob = await (await request(s, 'drive/v3/files/' + file.id + '?alt=media')).blob()
        check(s)
        if (!blob.size || blob.size !== +file.size || !/^audio\//.test(file.mimeType)) throw new Error('Fichier Drive incomplet ou illisible.')
        if (known(id) && !offline.value.has(id)) await saveBlob(id, blob.slice(0, blob.size, file.mimeType), true)
      }
      seen.set(id, file.id)
    }
    check(s)
    await db.kvSet(receipts, [...seen])
    check(s)
    const total = [...sizes.values()].reduce((sum, size) => sum + size, 0)
    driveStatus.value = plural(sizes.size, 'fichier', 'fichiers') + ' Boum sur Drive · ' + fmtBytes(total) + '.' + s.space
  } catch (e) {
    if (s === session) driveStatus.value = e.name === 'QuotaExceededError' ? 'Espace insuffisant sur cet appareil.' :
      e.name === 'Error' ? e.message : 'Transfert interrompu. Réessaie.'
  } finally {
    if (session === s) {
      if (paused()) driveStatus.value = 'En pause. Rouvre Boum en ligne ou lance la synchronisation manuelle.'
      driveBusy.value = false
      if (s.repeat) { s.repeat = false; schedule() }
    }
  }
}

export function watchDrive(owner) {
  account = owner
  const stop = owner.listen(data => {
    driveClient.value = data?.client || import.meta.env.VITE_GOOGLE_CLIENT_ID || ''
    if (driveConnected.value && data?.key !== session.key) disconnectDrive()
    else schedule()
  })
  const off = offline.subscribe(schedule)
  // Des métadonnées peuvent arriver après le fichier. Ne pas relister le
  // Drive à chaque recherche ou à chaque modification d’un titre.
  const meta = tracks.subscribe(all => {
    if (!session?.waiting?.size) return
    for (const id of session.waiting) {
      if (Object.prototype.hasOwnProperty.call(all, id)) {
        session.waiting.delete(id)
        schedule()
      }
    }
  })
  addEventListener('online', schedule)
  document.addEventListener('visibilitychange', schedule)
  return () => {
    stop(); off(); meta()
    removeEventListener('online', schedule)
    document.removeEventListener('visibilitychange', schedule)
    account = null
    driveClient.value = ''
    disconnectDrive('')
  }
}
