// Passages sans musique des clips (intro parlée, sketch au milieu, fin) d'après SponsorBlock,
// une base gratuite et collaborative (catégorie « music_offtopic », données sous licence
// CC BY-NC-SA 4.0). Sert à sauter ces passages et à recaler les paroles sur le clip.
// On interroge la base avec un bout d'empreinte de l'identifiant (pas l'identifiant lui-même).
const KEY = 'boum-sb'
const MAX = 600
const TTL = 7 * 24 * 3600e3
const mem = new Map()
let disk = null

function read() {
  if (!disk) { try { disk = JSON.parse(localStorage.getItem(KEY) || '{}') } catch { disk = {} } }
  return disk
}
function save(id, segs) {
  const s = read()
  s[id] = { s: segs, at: Date.now() }
  const ks = Object.keys(s)
  if (ks.length > MAX) ks.sort((a, b) => s[a].at - s[b].at).slice(0, ks.length - MAX).forEach((k) => delete s[k])
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch {}
}

async function sha256(text) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

// Déjà connus (sans réseau) : [[début, fin], …], ou null si jamais demandé.
export function knownGaps(id) {
  if (!id) return []
  if (mem.has(id)) return mem.get(id)
  const c = read()[id]
  if (c && Date.now() - c.at < TTL) { mem.set(id, c.s); return c.s }
  return null
}

const inflight = new Map()
export function gaps(id) {
  const k = knownGaps(id)
  if (k) return Promise.resolve(k)
  if (inflight.has(id)) return inflight.get(id)
  const p = (async () => {
    let segs = []
    try {
      const h = (await sha256(id)).slice(0, 4)
      const r = await fetch(`https://sponsor.ajay.app/api/skipSegments/${h}?categories=${encodeURIComponent('["music_offtopic"]')}`)
      if (r.ok) {
        const v = (await r.json()).find((x) => x.videoID === id)
        segs = (v?.segments || [])
          .filter((x) => x.actionType === 'skip' && Array.isArray(x.segment) && x.segment[1] > x.segment[0])
          .map((x) => [+x.segment[0].toFixed(2), +x.segment[1].toFixed(2)])
          .sort((a, b) => a[0] - b[0])
      } else if (r.status !== 404) return [] // service indisponible : on redemandera plus tard
    } catch { return [] }
    mem.set(id, segs)
    save(id, segs)
    return segs
  })().finally(() => inflight.delete(id))
  inflight.set(id, p)
  return p
}

// Fin de l'intro sans musique (0 s'il n'y en a pas).
export const introEnd = (segs) => {
  const s = (segs || []).find((x) => x[0] < 1.5)
  return s ? s[1] : 0
}

// Temps de musique écoulé à la position t de la vidéo : les passages sans musique ne comptent pas.
export function musicTime(segs, t) {
  let off = 0
  for (const [a, b] of segs || []) {
    if (t >= b) off += b - a
    else if (t > a) off += t - a
  }
  return t - off
}

// L'inverse : la position dans la vidéo qui correspond à m secondes de musique.
export function videoTime(segs, m) {
  let t = m
  for (const [a, b] of segs || []) {
    if (t >= a) t += b - a
    else break
  }
  return t
}
