export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

export function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'taille inconnue'
  const unit = bytes >= 1e9 ? 3 : bytes >= 1e6 ? 2 : bytes >= 1e3 ? 1 : 0
  return (bytes / 1000 ** unit).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' ' + ['o', 'Ko', 'Mo', 'Go'][unit]
}

export function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0
  s = Math.floor(s)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

export function fmtDuration(s) {
  s = Math.round(s || 0)
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60)
  if (h) return `${h} h ${m} min`
  return `${m} min`
}

export const plural = (n, one, many) => `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}`

// Normalise un texte pour comparer (accents, casse, ponctuation, mentions "feat.", "remaster"...)
export function norm(s = '') {
  return String(s)
    .toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae') // « Cœur » vaut « Coeur »
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\b(feat|ft|featuring)\b.*$/g, ' ')
    .replace(/[-–—]\s*(remaster(ed)?|radio edit|version|live|mono|stereo).*$/g, ' ')
    .replace(/&/g, ' et ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export const keyOf = (t) => norm(t.artist?.split(/,|&| x | et /i)[0]) + '|' + norm(t.title)

export function hash(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36)
}

export function shuffleArr(a) {
  a = a.slice()
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[a[i], a[j]] = [a[j], a[i]] }
  return a
}

export function debounce(fn, ms) {
  let t
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms) }
}

export const isMobile = () => matchMedia('(max-width: 899px)').matches
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
// La largeur change en rotation. Le budget des lecteurs dépend de l'appareil.
export const isHandheld = () => isIOS() || /Android/i.test(navigator.userAgent) || !!navigator.userAgentData?.mobile
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true

export function greeting() {
  const h = new Date().getHours()
  if (h < 5) return 'Bonne nuit'
  if (h < 12) return 'Bonjour'
  if (h < 18) return 'Bon après-midi'
  return 'Bonsoir'
}

// Petite distance de Levenshtein, pour le blind test et la correspondance de titres
export function lev(a, b) {
  if (a === b) return 0
  const m = a.length, n = b.length
  if (!m) return n
  if (!n) return m
  let prev = Array.from({ length: n + 1 }, (_, i) => i)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[n]
}

// Redimensionne une image (Blob) en data URL JPEG
export async function imageToDataURL(blob, size = 400, quality = 0.82) {
  try {
    const bmp = await createImageBitmap(blob)
    const r = Math.min(1, size / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * r); c.height = Math.round(bmp.height * r)
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', quality)
  } catch { return '' }
}

export function downloadFile(name, content, type = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1000)
}
