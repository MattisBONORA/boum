import { useEffect, useState } from 'preact/hooks'
import { dz } from '../../lib/sources/deezer.js'

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function useCountUp(target, dur = 1700, delay = 250) {
  const [v, setV] = useState(reducedMotion() ? target : 0)
  useEffect(() => {
    if (reducedMotion()) { setV(target); return }
    let raf, t0
    const tm = setTimeout(() => {
      const step = (t) => {
        if (!t0) t0 = t
        const p = Math.min(1, (t - t0) / dur)
        setV(Math.round(target * (1 - Math.pow(1 - p, 4))))
        if (p < 1) raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
    }, delay)
    return () => { clearTimeout(tm); cancelAnimationFrame(raf) }
  }, [target])
  return v
}

// Photos d'artistes manquantes : on les demande à Deezer (une fois par artiste)
const picCache = new Map()
export function useArtistPics(artists, max = 10) {
  const [, force] = useState(0)
  useEffect(() => {
    let alive = true
    const todo = artists.slice(0, max).filter((a) => !a.picture && a.artistId?.startsWith('dz:') && !picCache.has(a.artistId))
    todo.forEach((a) => {
      picCache.set(a.artistId, null)
      dz('/artist/' + a.artistId.slice(3), {}, 24 * 3600e3)
        .then((r) => { picCache.set(a.artistId, r.picture_xl || r.picture_big || null); if (alive) force((x) => x + 1) })
        .catch(() => {})
    })
    return () => { alive = false }
  }, [artists.map((a) => a.key).join('|')])
  return (a) => a?.picture || (a?.artistId && picCache.get(a.artistId)) || a?.artwork || ''
}
