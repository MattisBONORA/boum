import { offline, tracks, getBlob, saveBlob } from './store.js'
import { user, transferRoom, syncNow } from './sync.js'

// Micro-protocole ordonné. Chaque fichier est proposé avant envoi et validé
// après écriture dans IndexedDB. Une reprise saute donc les fichiers terminés.
const CHUNK = 16384
const invalid = () => new Error('Transfert incomplet ou fichier invalide.')

function checkAccount(uid) {
  if (!uid || uid !== user.value?.uid) throw new Error('Utilise le même compte Boum sur les deux appareils.')
}

function validate(file) {
  if (!file || typeof file.id !== 'string' || !Number.isSafeInteger(file.size) || file.size <= 0 ||
      typeof file.type !== 'string' || !/^audio\/[a-z0-9.+-]+$/i.test(file.type)) throw invalid()
}

function needed({ id }) {
  // Les titres proviennent exclusivement du catalogue synchronisé du destinataire.
  if (!Object.prototype.hasOwnProperty.call(tracks.value, id)) throw new Error('Un titre manque dans le compte. Synchronise les deux appareils puis réessaie.')
  return !offline.value.has(id)
}

async function* files(uid) {
  for (const id of [...offline.value]) {
    checkAccount(uid)
    if (!tracks.value[id]) continue
    const blob = await getBlob(id)
    if (!blob?.size) continue
    const type = /^audio\/[a-z0-9.+-]+$/i.test(blob.type) ? blob.type : 'audio/mpeg'
    yield { file: { id, size: blob.size, type }, blob }
  }
}

// Alternative pour les réseaux qui isolent les appareils. Le paquet est
// composé d'un index JSON et des fichiers originaux, sans conversion base64.
export async function makePack(signal) {
  const uid = user.value?.uid
  checkAccount(uid)
  const index = [], blobs = []
  for await (const { file, blob } of files(uid)) {
    if (signal?.aborted) return
    index.push(file)
    blobs.push(blob)
  }
  checkAccount(uid)
  if (!index.length) throw new Error('Aucun fichier à envoyer.')
  const header = new Blob([JSON.stringify({ version: 1, uid, index })])
  if (header.size > 8 * 1024 * 1024) throw new Error('Trop de fichiers. Utilise le transfert Wi-Fi.')
  return new Blob(['BOUM1', String(header.size).padStart(8, '0'), header, ...blobs], { type: 'application/octet-stream' })
}

export async function readPack(pack, progress, signal) {
  const prefix = await pack.slice(0, 13).text()
  if (!/^BOUM1\d{8}$/.test(prefix)) throw invalid()
  const n = Number(prefix.slice(5))
  if (n > 8 * 1024 * 1024) throw invalid()
  let offset = 13 + n
  let header
  try { header = JSON.parse(await pack.slice(13, offset).text()) } catch { throw invalid() }
  const { uid, index, version } = header || {}
  checkAccount(uid)
  if (version !== 1 || !Array.isArray(index)) throw invalid()
  for (const file of index) { validate(file); needed(file) }
  if (index.reduce((sum, f) => sum + f.size, offset) !== pack.size) throw invalid()
  let done = 0
  for (const file of index) {
    if (signal.aborted) return
    checkAccount(uid)
    if (needed(file)) {
      progress(tracks.value[file.id].title)
      await saveBlob(file.id, pack.slice(offset, offset + file.size, file.type))
      done++
    }
    offset += file.size
  }
  return done
}

async function describe(pc, description, signal) {
  await pc.setLocalDescription(description)
  if (signal.aborted) throw invalid()
  if (pc.iceGatheringState !== 'complete') await new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      pc.onicegatheringstatechange = null
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, 4500)
    signal.addEventListener('abort', finish)
    pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') finish() }
  })
  if (signal.aborted) throw invalid()
  const sdp = pc.localDescription.sdp
  if (!sdp.includes('a=candidate:')) throw new Error('Ce navigateur ne propose pas de connexion locale. Utilise « Transférer par fichier ».')
  return sdp
}

async function sendFiles(channel, uid, progress, receive, signal, reset) {
  let done = 0
  channel.bufferedAmountLowThreshold = 128 * 1024
  for await (const { file, blob } of files(uid)) {
    if (signal.aborted) throw invalid()
    channel.send(JSON.stringify(file))
    const response = await receive()
    if (response === 'skip') continue
    if (response !== 'send') throw invalid()
    progress(tracks.value[file.id].title)
    for (let i = 0; i < file.size; i += CHUNK) {
      if (channel.bufferedAmount > 512 * 1024) {
        await new Promise((resolve) => { channel.onbufferedamountlow = resolve })
      }
      checkAccount(uid)
      if (signal.aborted) throw invalid()
      const part = await blob.slice(i, i + CHUNK).arrayBuffer()
      if (signal.aborted) throw invalid()
      channel.send(part)
      reset()
    }
    if (await receive() !== 'saved') throw invalid()
    done++
  }
  channel.send('end')
  if (await receive() !== 'ok') throw invalid()
  return done
}

async function receiveFiles(channel, uid, progress, receive, signal) {
  let done = 0
  while (!signal.aborted) {
    const message = await receive()
    if (message === 'end') { channel.send('ok'); return done }
    const file = JSON.parse(message)
    validate(file)
    checkAccount(uid)
    if (!needed(file)) { channel.send('skip'); continue }
    const { quota, usage } = await navigator.storage?.estimate?.().catch(() => ({})) || {}
    if (quota && quota - usage < file.size) throw new Error('Espace insuffisant sur cet appareil.')
    progress(tracks.value[file.id].title)
    channel.send('send')
    const bytes = []
    let size = 0
    while (size < file.size) {
      const part = await receive()
      if (!(part instanceof ArrayBuffer) || !part.byteLength || part.byteLength > CHUNK) throw invalid()
      bytes.push(part)
      size += part.byteLength
    }
    if (size !== file.size || signal.aborted) throw invalid()
    checkAccount(uid)
    if (needed(file)) {
      await saveBlob(file.id, new Blob(bytes, { type: file.type }))
      done++
    }
    channel.send('saved')
  }
  throw invalid()
}

// Le code est limité au compte Firebase et à cinq minutes. Pas de serveur de
// relais ou d'envoi de sons dans Firestore. Les deux pages doivent rester ouvertes.
export async function exchange({ code, progress, signal, roomFor = transferRoom }) {
  const uid = user.value?.uid
  checkAccount(uid)
  const sending = !code
  if (sending) code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, '0')
  const room = roomFor(code)
  const pc = new RTCPeerConnection({ iceServers: [] })
  let published = false, unsubscribe, timer, rejectSession
  const failed = new Promise((_, reject) => { rejectSession = reject })
  const fail = () => rejectSession(new Error('Connexion interrompue. Vérifie le Wi-Fi ou utilise le paquet de fichiers.'))
  const timeout = (ms) => { clearTimeout(timer); timer = setTimeout(fail, ms) }
  const controller = new AbortController()
  const stop = user.subscribe((u) => { if (u?.uid !== uid) fail() })
  signal.addEventListener('abort', fail)
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') fail() }
  timeout(30000)
  let channel, waiter, complete = false
  const inbox = []
  const reset = () => timeout(60000)
  function receive() {
    if (inbox.length) return Promise.resolve(inbox.shift())
    return new Promise((resolve) => { waiter = resolve })
  }
  const opened = new Promise((resolve) => {
    function bind(ch) {
      channel = ch
      ch.binaryType = 'arraybuffer'
      ch.onmessage = ({ data }) => {
        if (controller.signal.aborted) return
        reset()
        if (waiter) { waiter(data); waiter = null }
        else inbox.push(data)
      }
      ch.onerror = ch.onclose = fail
      ch.onopen = resolve
      if (ch.readyState === 'open') resolve()
    }
    if (sending) bind(pc.createDataChannel('boum-v1'))
    else pc.ondatachannel = (e) => bind(e.channel)
  })

  async function connect() {
    if (sending) {
      await syncNow()
      if (controller.signal.aborted) return
      const offer = await describe(pc, await pc.createOffer(), controller.signal)
      await room.publish(offer)
      if (controller.signal.aborted) { room.clear(); return }
      published = true
      progress('Code valable 5 min', code)
      timeout(300000)
      unsubscribe = room.listen((sdp) => {
        unsubscribe?.()
        timeout(20000)
        pc.setRemoteDescription({ type: 'answer', sdp }).catch(fail)
      }, fail)
    } else {
      const offer = await room.read()
      await pc.setRemoteDescription({ type: 'offer', sdp: offer })
      const answer = await describe(pc, await pc.createAnswer(), controller.signal)
      await room.accept(offer, answer)
    }
    await opened
    if (controller.signal.aborted) return
    if (published) { room.clear(); published = false }
    progress('Comparaison des fichiers…')
    reset()
    const n = await (sending ? sendFiles : receiveFiles)(channel, uid, progress, receive, controller.signal, reset)
    complete = true
    return n
  }
  try {
    return await Promise.race([connect(), failed])
  } finally {
    controller.abort()
    clearTimeout(timer)
    signal.removeEventListener('abort', fail)
    stop()
    unsubscribe?.()
    if (published) room.clear()
    if (channel) {
      channel.onerror = channel.onclose = channel.onmessage = null
      channel.onbufferedamountlow?.()
      channel.close()
    }
    // Laisser SCTP livrer le dernier accusé de réception avant de couper ICE.
    if (complete) setTimeout(() => pc.close(), 500)
    else pc.close()
  }
}
