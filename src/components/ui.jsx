import { useEffect, useRef, useState, useCallback } from 'preact/hooks'
import ICONS from '../lib/icons.js'
import { href, go } from '../lib/router.js'
import { fmtTime } from '../lib/util.js'
import { current, playing, playNow, excerptOnly, hoverPrep, prepState } from '../lib/player.js'
import { likes, offline } from '../lib/store.js'
import { recentTrack, recentArtist, recentItem } from '../lib/recent.js'
import { openTrackMenu, openItemMenu } from './menus.jsx'

export function Icon({ name, size = 22, class: cls = '', style }) {
  const svg = ICONS[name] || ICONS['music-note']
  return (
    <svg class={'ic ' + cls} style={style} width={size} height={size} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: svg }} />
  )
}

export function IconBtn({ icon, size = 22, label, tip, onClick, class: cls = '', active, disabled, filled, badge }) {
  return (
    <button type="button" class={`icon-btn ${cls} ${active ? 'active' : ''} ${badge ? 'has-badge' : ''}`} aria-label={label} title={tip || label} onClick={onClick} disabled={disabled}>
      <Icon name={filled ? icon + '-fill' : icon} size={size} />
      {badge && <span class="btn-badge">{badge}</span>}
    </button>
  )
}

export function Btn({ icon, children, onClick, kind = 'fill', class: cls = '', disabled, href: h }) {
  const inner = (<>{icon && <Icon name={icon} size={18} />}{children && <span>{children}</span>}</>)
  if (h) return <a class={`btn btn-${kind} ${cls}`} href={h} target="_blank" rel="noopener">{inner}</a>
  return <button type="button" class={`btn btn-${kind} ${cls}`} onClick={onClick} disabled={disabled}>{inner}</button>
}

export function Artwork({ src, size, round, class: cls = '', alt = '', icon = 'music-note', eager }) {
  const [err, setErr] = useState(false)
  useEffect(() => setErr(false), [src])
  return (
    <div class={`art ${round ? 'round' : ''} ${cls}`} style={size ? { width: size, height: size } : null}>
      {src && !err
        ? <img src={src} alt={alt} class={/ytimg\.com\/vi\/.*\/(hq|sd)default/.test(src) ? 'yt-thumb' : null} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setErr(true)} draggable={false} />
        : <div class="art-ph"><Icon name={icon} size={size ? Math.max(16, size * 0.38) : 40} /></div>}
    </div>
  )
}

export function Mosaic({ tracks: list, class: cls = '' }) {
  const arts = [...new Set(list.map((t) => t.artwork).filter(Boolean))].slice(0, 4)
  if (arts.length < 4) return <Artwork src={arts[0]} class={cls} icon="playlist" />
  return (
    <div class={`art mosaic ${cls}`}>
      {arts.map((a) => <img src={a} loading="lazy" alt="" draggable={false} />)}
    </div>
  )
}

export function Spinner({ size = 28 }) {
  return <div class="spinner" style={{ width: size, height: size }} />
}

export function Loading() {
  return <div class="loading-page"><Spinner /></div>
}

export function Empty({ icon = 'music-notes', title, text, children }) {
  return (
    <div class="empty">
      <div class="empty-ic"><Icon name={icon} size={34} /></div>
      {title && <h3>{title}</h3>}
      {text && <p>{text}</p>}
      {children}
    </div>
  )
}

export function ErrorBox({ error, retry }) {
  return (
    <Empty icon="warning" title="Oups, ça n’a pas chargé" text={navigator.onLine ? (error?.message || 'Réessaie dans un instant.') : 'Tu es hors connexion. Ta bibliothèque et tes téléchargements restent disponibles.'}>
      {retry && <Btn kind="tinted" icon="arrows-clockwise" onClick={retry}>Réessayer</Btn>}
    </Empty>
  )
}

export function useAsync(fn, deps) {
  const [state, set] = useState({ loading: true })
  const [n, setN] = useState(0)
  useEffect(() => {
    let alive = true
    set((s) => ({ loading: true, data: s.data }))
    Promise.resolve().then(fn).then(
      (data) => alive && set({ data, loading: false }),
      (error) => alive && set({ error, loading: false })
    )
    return () => { alive = false }
  }, [...deps, n])
  return { ...state, reload: useCallback(() => setN((x) => x + 1), []) }
}

export function Section({ title, link, sub, right, children, class: cls = '' }) {
  return (
    <section class={`section ${cls}`}>
      {title && (
        <div class="section-head">
          <div>
            {link ? <a href={link} class="section-title">{title}<Icon name="caret-right-bold" size={16} /></a> : <h2 class="section-title">{title}</h2>}
            {sub && <p class="section-sub">{sub}</p>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  )
}

export function Shelf({ children, class: cls = '' }) {
  const ref = useRef()
  const [edges, setEdges] = useState([false, true])
  const update = () => {
    const el = ref.current
    if (!el) return
    setEdges([el.scrollLeft > 4, el.scrollLeft + el.clientWidth < el.scrollWidth - 4])
  }
  useEffect(() => { update() }, [children])
  const scroll = (dir) => { const el = ref.current; el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' }) }
  return (
    <div class={`shelf-wrap ${cls}`}>
      {edges[0] && <button class="shelf-nav left" onClick={() => scroll(-1)} aria-label="Précédent"><Icon name="caret-left-bold" size={18} /></button>}
      <div class="shelf" ref={ref} onScroll={update}>{children}</div>
      {edges[1] && <button class="shelf-nav right" onClick={() => scroll(1)} aria-label="Suivant"><Icon name="caret-right-bold" size={18} /></button>}
    </div>
  )
}

export function Explicit() { return <span class="explicit" title="Explicite">E</span> }

export function Bars() {
  return <span class={`bars ${playing.value ? '' : 'paused'}`}><i /><i /><i /><i /></span>
}

// ---- Appui long (iPhone) ----
export function useLongPress(cb, ms = 480) {
  const t = useRef()
  const start = useRef()
  const fired = useRef(false)
  return {
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse') return
      fired.current = false
      start.current = [e.clientX, e.clientY]
      const { clientX, clientY } = e
      t.current = setTimeout(() => { fired.current = true; navigator.vibrate?.(8); cb({ clientX, clientY, preventDefault() {} }) }, ms)
    },
    onPointerMove: (e) => { if (start.current && Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > 10) clearTimeout(t.current) },
    onPointerUp: () => clearTimeout(t.current),
    onPointerCancel: () => clearTimeout(t.current),
    onContextMenu: (e) => { e.preventDefault(); clearTimeout(t.current); if (!fired.current) cb(e) },
    onClickCapture: (e) => { if (fired.current) { e.stopPropagation(); e.preventDefault(); fired.current = false } }
  }
}

// Souris posée 1 s sur un titre : il commence à se préparer (ordinateur seulement). Un petit anneau
// pulse autour du curseur pendant que sa pub passe, et devient vert quand il est prêt.
let ring = null
function ringEl() {
  if (!ring) {
    ring = document.createElement('div')
    ring.className = 'prep-cursor'
    document.body.appendChild(ring)
    addEventListener('pointermove', (e) => { ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px' }, { passive: true })
  }
  return ring
}
const ringShow = (c) => { ringEl().className = 'prep-cursor ' + (c || '') }
export function useHoverPrep(t) {
  const tm = useRef(0)
  const iv = useRef(0)
  const stop = () => { clearTimeout(tm.current); clearInterval(iv.current); if (ring) ringShow('') }
  useEffect(() => stop, [])
  return {
    onPointerEnter: (e) => {
      if (e.pointerType !== 'mouse' || !t?.src) return
      stop()
      const r = ringEl()
      r.style.left = e.clientX + 'px'
      r.style.top = e.clientY + 'px'
      tm.current = setTimeout(() => {
        hoverPrep(t)
        iv.current = setInterval(() => {
          const st = prepState(t)
          if (st === 'loading') ringShow('on')
          else if (st === 'ready') { ringShow('on ok'); clearInterval(iv.current); tm.current = setTimeout(() => ringShow(''), 900) }
          else ringShow('')
        }, 250)
      }, 1000)
    },
    onPointerLeave: stop
  }
}

// ---- Ligne de titre ----
export function TrackRow({ track: t, list, index, num, ctx, showArt = true, showAlbum = true, sub }) {
  const cur = current.value
  const isCur = cur && cur.id === t.id
  const lp = useLongPress((e) => openTrackMenu(e, t, { ...ctx, index }))
  // Clic : le titre passe juste après celui en cours, et démarre dès qu'il est prêt (sans pub).
  const onPlay = () => { if (ctx?.recent) recentTrack(t); playNow(t) }
  const hover = useHoverPrep(t)
  const liked = !!likes.value[t.id]
  const off = offline.value.has(t.id)
  return (
    <div class={`trow ${isCur ? 'cur' : ''}`} onClick={onPlay} {...lp} {...hover} role="button" tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onPlay()}>
      {num != null && (
        <div class="trow-num">{isCur ? <Bars /> : <span>{num}</span>}<Icon name="play-fill" size={14} class="trow-hoverplay" /></div>
      )}
      {showArt && num == null && (
        <div class="trow-art">
          <Artwork src={t.artwork} size={46} />
          {isCur && <div class="trow-playing"><Bars /></div>}
        </div>
      )}
      <div class="trow-main">
        <div class="trow-title">
          <span class="ellipsis">{excerptOnly(t) && <span class="x30" title="Jouera en extrait de 30 s">30 s</span>}{t.title}{t.version && <span class="dim"> {t.version}</span>}</span>
          {t.explicit && <Explicit />}
        </div>
        <div class="trow-sub ellipsis">
          {off && <Icon name="arrow-circle-down-fill" size={13} class="trow-off" />}
          {sub ?? (<>{t.artist}{showAlbum && t.album ? ` · ${t.album}` : ''}</>)}
        </div>
      </div>
      {liked && <Icon name="heart-fill" size={14} class="trow-liked" />}
      <div class="trow-dur">{t.duration ? fmtTime(t.duration) : ''}</div>
      <button class="trow-more" aria-label="Plus d’options" onClick={(e) => { e.stopPropagation(); openTrackMenu(e, t, { ...ctx, index }) }}>
        <Icon name="dots-three-bold" size={20} />
      </button>
    </div>
  )
}

export function TrackList({ tracks: list, ctx, numbered, showAlbum = true, limit }) {
  const items = limit ? list.slice(0, limit) : list
  return (
    <div class={`tlist ${numbered ? 'numbered' : ''}`}>
      {items.map((t, i) => <TrackRow key={t.id + ':' + i} track={t} list={list} index={i} num={numbered ? (t.trackNo || i + 1) : null} ctx={ctx} showAlbum={showAlbum} />)}
    </div>
  )
}

// ---- Cartes (album / playlist / titre) ----
export function Card({ item, to, onPlay, sub, kind, wide, recent }) {
  const isTrack = !!item.src
  const lp = useLongPress((e) => (isTrack ? openTrackMenu(e, item) : openItemMenu(e, item, kind)))
  const tapPlays = isTrack && onPlay
  const hover = useHoverPrep(isTrack ? item : null)
  return (
    <a class={`card ${wide ? 'wide' : ''}`} href={tapPlays ? undefined : to} role={tapPlays ? 'button' : undefined} {...lp} {...hover}
      onClick={tapPlays ? (e) => { e.preventDefault(); onPlay() } : recent ? () => recentItem(item, kind) : undefined}>
      <div class="card-art">
        {item.tracks && !item.artwork ? <Mosaic tracks={item.tracks} /> : <Artwork src={item.artwork} icon={kind === 'playlist' ? 'playlist' : 'vinyl-record'} />}
        {onPlay && (
          <button class="card-play" aria-label="Lire" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onPlay() }}>
            <Icon name="play-fill" size={18} />
          </button>
        )}
      </div>
      <div class="card-title ellipsis">{item.title || item.name}{item.explicit && <Explicit />}</div>
      {sub !== false && <div class="card-sub ellipsis">{sub ?? item.artist}</div>}
    </a>
  )
}

export function ArtistCard({ a, recent }) {
  return (
    <a class="artist-card" href={href('artist/' + a.id)} onClick={recent ? () => recentArtist(a) : undefined}>
      <Artwork src={a.picture} round icon="user" />
      <div class="card-title ellipsis">{a.name}</div>
    </a>
  )
}

// Grille "Top" façon Apple Music : colonnes de 4 titres qui défilent horizontalement
export function TrackGrid({ tracks: list, rows = 4, ctx }) {
  const cols = []
  for (let i = 0; i < list.length; i += rows) cols.push(list.slice(i, i + rows).map((t, j) => [t, i + j]))
  return (
    <Shelf class="tgrid-wrap">
      {cols.map((col) => (
        <div class="tgrid-col">
          {col.map(([t, i]) => <TrackRow key={t.id} track={t} list={list} index={i} ctx={ctx} showAlbum={false} />)}
        </div>
      ))}
    </Shelf>
  )
}

export function Segmented({ value, options, onChange }) {
  return (
    <div class="segmented" role="tablist">
      {options.map((o) => (
        <button role="tab" aria-selected={value === o.value} class={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export function PageTitle({ children, right }) {
  return (
    <div class="page-title">
      <h1>{children}</h1>
      {right && <div class="page-title-right">{right}</div>}
    </div>
  )
}

export function BackBar({ title }) {
  return (
    <div class="backbar">
      <button class="backbar-btn" onClick={() => history.length > 1 ? history.back() : go('')} aria-label="Retour">
        <Icon name="caret-left-bold" size={22} />
      </button>
      {title && <span class="backbar-title ellipsis">{title}</span>}
    </div>
  )
}
