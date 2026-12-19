import { plays, tracks, slim } from './store.js'

// Mes chiffres des 30 derniers jours, partagés avec la famille (Récap de la famille).
export function myStats() {
  const since = Date.now() - 30 * 864e5
  const ps = plays.value.filter((p) => p.ts >= since)
  const byT = {}, byA = {}
  let ms = 0
  for (const p of ps) {
    const t = tracks.value[p.t]
    if (!t) continue
    ms += p.ms || 0
    byT[t.id] = (byT[t.id] || 0) + 1
    const a = String(t.artist || '').split(',')[0].trim()
    if (a) byA[a] = (byA[a] || 0) + (p.ms || 0)
  }
  const topT = Object.entries(byT).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, n]) => ({ ...slim(tracks.value[id]), n }))
  const topA = Object.entries(byA).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, m]) => ({ name, min: Math.round(m / 60000) }))
  return { min: Math.round(ms / 60000), plays: ps.length, topT, topA }
}
