import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, hoverProps } from '../../components/ui.jsx'
import { toggleLike, likes } from '../../lib/store.js'
import { playNow } from '../../lib/player.js'
import { toast } from '../../components/toast.js'
import { ROUND_SECONDS } from './data.js'

// Disque façon vinyle : pochette floutée qui tourne, anneau = temps restant
export function Disc({ track, revealed, spinning, elapsed = 0, total = ROUND_SECONDS, color }) {
  const C = 2 * Math.PI * 47
  const frac = Math.min(1, Math.max(0, elapsed / total))
  const left = total - elapsed
  return (
    <div class={`bt-disc ${revealed ? 'revealed' : ''} ${spinning && !revealed ? 'spin' : ''}`}>
      <svg class="bt-ring" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="47" class="bt-ring-bg" />
        {!revealed && (
          <circle cx="50" cy="50" r="47" class={`bt-ring-fg ${left < 6 ? 'late' : ''}`} style={{ strokeDasharray: C, strokeDashoffset: C * frac, stroke: color || undefined }} />
        )}
      </svg>
      <div class="bt-disc-art">
        {track?.artwork ? <img src={track.artwork} alt="" draggable={false} /> : <div class="bt-disc-ph"><Icon name="music-notes-fill" size={48} /></div>}
        <div class="bt-grooves" />
        <div class="bt-label"><i /></div>
      </div>
      {!revealed && <div class="bt-time">{Math.max(0, Math.ceil(left))}</div>}
    </div>
  )
}

export function Eq({ on, n = 9 }) {
  return (
    <div class={`bt-eq ${on ? 'on' : ''}`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => <i style={{ animationDelay: `${(i * 137) % 900 / -1000}s` }} />)}
    </div>
  )
}

export function Dots({ results, total, index }) {
  if (total > 30) return null
  return (
    <div class="bt-dots">
      {Array.from({ length: total }, (_, i) => <i class={results[i] || (i === index ? 'cur' : '')} />)}
    </div>
  )
}

export function Choices({ choices, answer, picked, onPick, disabled, hideArtist, showKeys, accent }) {
  return (
    <div class="bt-choices">
      {choices.map((c, i) => {
        const isAns = c.id === answer.id
        const st = picked == null ? '' : isAns ? 'ok' : picked === c.id ? 'ko' : 'dim'
        return (
          <button class={`bt-choice ${st}`} disabled={disabled || picked != null} onClick={() => onPick(c)} style={accent ? { '--bt-c': accent } : null}>
            {showKeys && <span class="bt-key">{i + 1}</span>}
            <span class="bt-choice-txt">
              <span class="bt-choice-title">{c.title}</span>
              {!hideArtist && <span class="bt-choice-artist">{c.artist}</span>}
            </span>
            {st === 'ok' && <Icon name="check-circle-fill" size={22} />}
            {st === 'ko' && <Icon name="x-circle-fill" size={22} />}
          </button>
        )
      })}
    </div>
  )
}

export function RevealActions({ track, onStop }) {
  const liked = !!likes.value[track.id]
  return (
    <div class="bt-reveal-actions">
      <button class={`chip ${liked ? 'on' : ''}`} onClick={() => toast(toggleLike(track) ? 'Ajouté à tes coups de cœur' : 'Retiré des coups de cœur', { icon: 'heart-fill' })}>
        <Icon name={liked ? 'heart-fill' : 'heart'} size={16} />{liked ? 'Coup de cœur' : 'J’aime'}
      </button>
      <button class="chip" {...hoverProps(track)} onClick={() => { onStop?.(); playNow(track); toast('Lecture du titre en entier', { icon: 'play-fill' }) }}>
        <Icon name="play-fill" size={16} />Écouter en entier
      </button>
    </div>
  )
}

export function Gain({ value, label }) {
  if (!value && !label) return null
  return <div class="bt-gain" key={String(value) + label}>{value ? `+${value}` : ''}{label && <small>{label}</small>}</div>
}

// Confettis (canvas, sans bibliothèque)
export function Confetti({ run = true }) {
  const ref = useRef()
  useEffect(() => {
    if (!run || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const c = ref.current
    const ctx = c.getContext('2d')
    const dpr = Math.min(2, devicePixelRatio || 1)
    const W = (c.width = innerWidth * dpr), H = (c.height = innerHeight * dpr)
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff4d5e'
    const cols = [accent, '#ffffff', '#ffb340', '#3d9bff', '#30d39b', '#ff4fa3']
    const P = Array.from({ length: 170 }, () => ({
      x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.35,
      vx: (Math.random() - 0.5) * 22 * dpr, vy: (-Math.random() * 20 - 8) * dpr,
      w: (6 + Math.random() * 7) * dpr, h: (3 + Math.random() * 5) * dpr,
      r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.35, c: cols[(Math.random() * cols.length) | 0]
    }))
    let raf, t0 = performance.now()
    const tick = (now) => {
      const age = (now - t0) / 1000
      ctx.clearRect(0, 0, W, H)
      for (const p of P) {
        p.vy += 0.55 * dpr; p.vx *= 0.985; p.vy *= 0.985
        p.x += p.vx; p.y += p.vy; p.r += p.vr
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r)
        ctx.globalAlpha = Math.max(0, 1 - Math.max(0, age - 2.2) / 1.2)
        ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1)
        ctx.restore()
      }
      if (age < 3.6) raf = requestAnimationFrame(tick)
      else ctx.clearRect(0, 0, W, H)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [run])
  return <canvas class="bt-confetti" ref={ref} aria-hidden="true" />
}

// Horloge de manche : suit le temps de lecture réel de l'extrait
export function useTicker(active, fn, ms = 100) {
  const f = useRef(fn)
  f.current = fn
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => f.current(), ms)
    return () => clearInterval(id)
  }, [active, ms])
}

export function useKeys(handler, deps) {
  useEffect(() => {
    const k = (e) => {
      if (e.target.closest?.('input, textarea')) return
      handler(e)
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, deps)
}

export function TopBar({ onQuit, center, right }) {
  return (
    <div class="bt-top">
      <button class="bt-quit" onClick={onQuit} aria-label="Quitter la partie"><Icon name="x-bold" size={16} /></button>
      <div class="bt-top-center">{center}</div>
      <div class="bt-top-right">{right}</div>
    </div>
  )
}

export function useStableState(init) {
  const [v, set] = useState(init)
  const r = useRef(v)
  r.current = v
  return [v, set, r]
}
