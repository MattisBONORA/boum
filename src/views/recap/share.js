import { downloadFile } from '../../lib/util.js'
import { APP_NAME } from '../../config.js'

// Image de partage 1080×1920 (format story) dessinée sur un canvas.
const W = 1080, H = 1920
const FONT = '-apple-system, "SF Pro Display", "Inter Variable", Inter, system-ui, sans-serif'

function loadImg(src) {
  return new Promise((res) => {
    if (!src) return res(null)
    const i = new Image()
    if (!src.startsWith('data:')) i.crossOrigin = 'anonymous'
    const tm = setTimeout(() => res(null), 5000)
    i.onload = () => { clearTimeout(tm); res(i) }
    i.onerror = () => { clearTimeout(tm); res(null) }
    i.src = src
  })
}

function blob(g, x, y, r, color, alpha) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r)
  gr.addColorStop(0, color)
  gr.addColorStop(1, 'rgba(0,0,0,0)')
  g.globalAlpha = alpha
  g.fillStyle = gr
  g.fillRect(x - r, y - r, r * 2, r * 2)
  g.globalAlpha = 1
}

function fit(g, text, maxW) {
  text = String(text || '')
  if (g.measureText(text).width <= maxW) return text
  while (text.length > 1 && g.measureText(text + '…').width > maxW) text = text.slice(0, -1)
  return text.trimEnd() + '…'
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}

function drawCover(g, img, x, y, size, round) {
  const s = Math.min(img.width, img.height)
  g.save()
  if (round) { g.beginPath(); g.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2); g.clip() } else { roundRect(g, x, y, size, size, 28); g.clip() }
  g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, x, y, size, size)
  g.restore()
}

export async function renderShare(d, year, sample, withImages = true) {
  try { await document.fonts?.ready } catch {}
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const g = c.getContext('2d')
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff4d5e'

  g.fillStyle = '#0b0614'
  g.fillRect(0, 0, W, H)
  blob(g, 150, 250, 950, accent, 0.9)
  blob(g, 1000, 850, 900, '#5b2bff', 0.85)
  blob(g, 250, 1750, 900, '#1663ff', 0.65)
  const shade = g.createLinearGradient(0, 0, 0, H)
  shade.addColorStop(0, 'rgba(0,0,0,0.05)')
  shade.addColorStop(0.55, 'rgba(0,0,0,0.25)')
  shade.addColorStop(1, 'rgba(0,0,0,0.6)')
  g.fillStyle = shade
  g.fillRect(0, 0, W, H)

  g.fillStyle = '#fff'
  g.textBaseline = 'alphabetic'
  g.font = `800 56px ${FONT}`
  g.fillText(APP_NAME, 80, 150)
  g.font = `600 40px ${FONT}`
  g.textAlign = 'right'
  g.fillStyle = 'rgba(255,255,255,0.8)'
  g.fillText(`Récap ${year}`, W - 80, 148)
  g.textAlign = 'left'

  const top = d.topArtists[0]
  let y = 230
  if (withImages && top) {
    const img = await loadImg(top.picture || top.artwork)
    if (img) {
      g.save(); g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 60; g.shadowOffsetY = 20
      g.beginPath(); g.arc(W / 2, y + 220, 220, 0, Math.PI * 2); g.fillStyle = '#222'; g.fill(); g.restore()
      drawCover(g, img, W / 2 - 220, y, 440, true)
      y += 500
    } else y += 60
  } else y += 60

  g.textAlign = 'center'
  g.fillStyle = '#fff'
  g.font = `900 190px ${FONT}`
  g.fillText(d.minutes.toLocaleString('fr-FR'), W / 2, y + 150)
  g.font = `600 44px ${FONT}`
  g.fillStyle = 'rgba(255,255,255,0.85)'
  g.fillText('minutes écoutées', W / 2, y + 220)
  g.textAlign = 'left'

  y += 320
  const colW = 440
  const cols = [
    { x: 80, title: 'Top artistes', items: d.topArtists.slice(0, 5).map((a) => a.name) },
    { x: 560, title: 'Top titres', items: d.topTracks.slice(0, 5).map((t) => t.track.title) }
  ]
  for (const col of cols) {
    g.fillStyle = 'rgba(255,255,255,0.7)'
    g.font = `600 36px ${FONT}`
    g.fillText(col.title, col.x, y)
    col.items.forEach((name, i) => {
      g.fillStyle = 'rgba(255,255,255,0.55)'
      g.font = `700 40px ${FONT}`
      g.fillText(String(i + 1), col.x, y + 78 + i * 70)
      g.fillStyle = '#fff'
      g.font = `700 42px ${FONT}`
      g.fillText(fit(g, name, colW - 60), col.x + 50, y + 78 + i * 70)
    })
  }

  y += 78 + 5 * 70 + 40
  const p = d.personality
  if (p) {
    g.fillStyle = 'rgba(255,255,255,0.13)'
    roundRect(g, 80, y, W - 160, 200, 36)
    g.fill()
    g.fillStyle = 'rgba(255,255,255,0.7)'
    g.font = `600 34px ${FONT}`
    g.fillText('Personnalité musicale', 130, y + 72)
    g.fillStyle = '#fff'
    g.font = `800 64px ${FONT}`
    g.fillText(fit(g, p.name, W - 260), 130, y + 152)
  }

  g.textAlign = 'center'
  g.fillStyle = 'rgba(255,255,255,0.7)'
  g.font = `600 34px ${FONT}`
  g.fillText(sample ? 'Aperçu avec des données d’exemple' : `Mon année en musique · ${APP_NAME}`, W / 2, H - 80)
  return c
}

const toBlob = (c) => new Promise((res, rej) => {
  try { c.toBlob((b) => (b ? res(b) : rej(new Error('blob'))), 'image/png') } catch (e) { rej(e) }
})

// Prépare le fichier à l'avance (pour que le partage parte immédiatement au toucher, condition d'iOS)
export async function prepareShareFile(d, year, sample) {
  let blobOut = null
  try { blobOut = await toBlob(await renderShare(d, year, sample, true)) } catch {}
  if (!blobOut) blobOut = await toBlob(await renderShare(d, year, sample, false))
  return new File([blobOut], `recap-${year}.png`, { type: 'image/png' })
}

export async function shareFile(file, year) {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: `Mon Récap ${year}` }); return 'shared' } catch (e) {
      if (e.name === 'AbortError') return 'cancel'
    }
  }
  downloadFile(file.name, file)
  return 'downloaded'
}
