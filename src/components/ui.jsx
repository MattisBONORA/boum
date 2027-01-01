import { useEffect, useRef, useState, useCallback } from 'preact/hooks'
import { effect } from '@preact/signals'
import ICONS from '../lib/icons.js'
import { href, go } from '../lib/router.js'
import { fmtTime, isHandheld } from '../lib/util.js'
import { current, playing, playNow, drawFirst, excerptOnly, hoverEnd, hoverPrep, hoverSeen, pagePrep, prepState } from '../lib/player.js'
import { knownVideo, energySaver, hasRoom, quickFind } from '../lib/youtube.js'
import { likes, offline } from '../lib/store.js'
import { playNext, addToQueue } from '../lib/player.js'
import { toast } from './toast.js'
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

// prep : titre lancé par ce bouton. Le survoler prépare ce titre, comme pour une ligne.
// Une page restée ouverte 0,8 s prépare le titre de son bouton « Lire ». Ordinateur : si un autre titre
// charge à ce moment-là (busy), réessayer tant que la page est ouverte.
export function usePagePrep(t) {
  useEffect(() => {
    if (!t?.id) return
    let wait, tries = 0
    const run = () => { if (pagePrep(t) === 'busy' && ++tries < 30) wait = setTimeout(run, 1500) }
    wait = setTimeout(run, 800)
    return () => clearTimeout(wait)
  }, [t?.id])
}

// shuffle : liste lancée par « Aléatoire ». Le survoler tire l'ordre et prépare le premier titre.
export function Btn({ icon, children, onClick, kind = 'fill', class: cls = '', disabled, href: h, prep, shuffle }) {
  usePagePrep(prep)
  const inner = (<>{icon && <Icon name={icon} size={18} />}{children && <span>{children}</span>}</>)
  if (h) return <a class={`btn btn-${kind} ${cls}`} href={h} target="_blank" rel="noopener">{inner}</a>
  return <button type="button" class={`btn btn-${kind} ${cls}`} {...(shuffle ? shuffleProps(shuffle) : hoverProps(prep))} onClick={onClick} disabled={disabled}>{inner}</button>
}

// Pochettes Deezer à la bonne taille : une vignette de 46 px n'a pas besoin d'une image de 1000 px.
// En mode éco, encore plus petit.
const CDN = /^(https:\/\/[^/]*dzcdn\.net\/.+\/)\d+x\d+-/
export function artSize(src, px, eager) {
  if (!src || !CDN.test(src)) return src
  const eco = energySaver.value
  const n = px && px <= 80 ? 250 : eco ? (eager ? 500 : 250) : eager ? 1000 : 500
  return src.replace(CDN, '$1' + n + 'x' + n + '-')
}

export function Artwork({ src, size, round, class: cls = '', alt = '', icon = 'music-note', eager }) {
  const [err, setErr] = useState(false)
  useEffect(() => setErr(false), [src])
  return (
    <div class={`art ${round ? 'round' : ''} ${cls}`} style={size ? { width: size, height: size } : null}>
      {src && !err
        ? <img src={artSize(src, size, eager)} alt={alt} class={/ytimg\.com\/vi\/.*\/(hq|sd)default/.test(src) ? 'yt-thumb' : null} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setErr(true)} draggable={false} />
        : <div class="art-ph"><Icon name={icon} size={size ? Math.max(16, size * 0.38) : 40} /></div>}
    </div>
  )
}

export function Mosaic({ tracks: list, class: cls = '' }) {
  const arts = [...new Set(list.map((t) => t.artwork).filter(Boolean))].slice(0, 4)
  if (arts.length < 4) return <Artwork src={arts[0]} class={cls} icon="playlist" />
  return (
    <div class={`art mosaic ${cls}`}>
      {arts.map((a) => <img src={artSize(a)} loading="lazy" alt="" draggable={false} />)}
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

// Les messages techniques du navigateur (en anglais) n'aident personne : on ne montre que les nôtres.
const readable = (m) => (m && !/fetch|import|module|network|undefined|null|JSON|unexpected|https?:|is not|load failed|abort/i.test(m) ? m : '')

export function ErrorBox({ error, retry }) {
  return (
    <Empty icon="warning" title="Oups, ça n’a pas chargé" text={navigator.onLine ? (readable(error?.message) || 'La connexion a eu un raté. Réessaie dans un instant.') : 'Tu es hors connexion. Ta bibliothèque et tes téléchargements restent disponibles.'}>
      {retry && <Btn kind="tinted" icon="arrows-clockwise" onClick={retry}>Réessayer</Btn>}
      {!navigator.onLine && offline.value.size > 0 && <a class="btn btn-tinted" href={href('library/downloads')}><Icon name="arrow-circle-down" size={18} />Mes titres téléchargés</a>}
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
  // Ouvert sans réseau : la page se remplit toute seule quand il revient.
  useEffect(() => {
    if (!state.error) return
    const again = () => setN((x) => x + 1)
    addEventListener('online', again)
    return () => removeEventListener('online', again)
  }, [state.error])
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

// Une seconde sur la même ligne, y compris dans la file. Le curseur et
// la pastille orange partagent le même état, sans minuterie de surveillance.
let ring, target, delay, early, hide, stopWatching, seen = false
// Dernier mouvement de la souris ou de la page : posée sur un titre, la souris l'a choisi.
let movedAt = 0, atX = 0, atY = 0
addEventListener('scroll', () => { movedAt = performance.now() }, { capture: true, passive: true })
function stopHover() {
  clearTimeout(delay)
  clearTimeout(early)
  clearTimeout(hide)
  stopWatching?.()
  target = stopWatching = null
  hoverEnd(seen)
  seen = false
  ring?.remove()
  removeEventListener('pointermove', moveRing)
}
function moveRing(e) {
  if (!target?.isConnected || !target.contains(e.target)) return stopHover()
  if (Math.hypot(e.clientX - atX, e.clientY - atY) > 3) { movedAt = performance.now(); atX = e.clientX; atY = e.clientY }
  ring.style.left = e.clientX + 'px'
  ring.style.top = e.clientY + 'px'
}
// prepMs : quand commencer à préparer au plus tard ; plus tôt (60 ms) si la souris s'est arrêtée sur le titre et
// qu'un lecteur est vide. Sinon, un titre à peine frôlé faisait oublier un titre déjà prêt.
// L'anneau, lui, n'apparaît qu'au bout de 1 s.
// Avant 1 s, jamais de recherche YouTube (quota) : la vidéo est déjà connue, ou trouvée sans recherche (quickFind).
function startHover(e, t, prepMs) {
  if (e.pointerType !== 'mouse' || e.buttons || isHandheld()) return
  stopHover()
  target = e.currentTarget
  ring ||= document.createElement('div')
  moveRing(e)
  addEventListener('pointermove', moveRing, { passive: true })
  const here = () => target?.isConnected && target.dataset.prepId === t.id && !document.hidden
  let started = false
  if (prepMs < 1000 && (t.src === 'youtube' || t.src === 'deezer' || knownVideo(t))) {
    const from = performance.now()
    const look = () => {
      if (!here()) return stopHover()
      const now = performance.now()
      if (now - from < prepMs - 5 && (now - movedAt < 50 || !hasRoom())) { early = setTimeout(look, 25); return }
      if (t.src === 'youtube' || knownVideo(t)) { started = true; hoverPrep(t); return }
      // Titre jamais lancé : sa vidéo se cherche dans la famille et sur la chaîne de l'artiste, sans dépenser de recherche YouTube.
      quickFind(t).then((id) => {
        if (!id || started || !here()) return
        started = true
        hoverPrep(t, seen)
      })
    }
    early = setTimeout(look, 60)
  }
  delay = setTimeout(() => {
    if (!here()) return stopHover()
    seen = true
    if (started) hoverSeen(t)
    else hoverPrep(t, true)
    stopWatching = effect(() => {
      const state = prepState(t)
      const pending = state === 'loading'
      const ready = state === 'ready' || state === 'direct'
      clearTimeout(hide)
      if (!pending && !ready) { ring.remove(); return }
      ring.className = 'prep-cursor on' + (ready ? ' ok' : '')
      if (!ring.isConnected) document.body.appendChild(ring)
      if (ready) hide = setTimeout(stopHover, 900)
    })
  }, 1000)
}
for (const event of ['blur', 'hashchange', 'pagehide', 'pointerdown']) addEventListener(event, stopHover)
document.addEventListener('visibilitychange', () => { if (document.hidden) stopHover() })
export function hoverProps(t, prepMs = 200) {
  if (!t?.src) return {}
  return {
    'data-prep-id': t.id,
    onPointerEnter: e => startHover(e, t, prepMs),
    onPointerLeave: e => { if (target === e.currentTarget) stopHover() }
  }
}

function shuffleProps(list) {
  return {
    onPointerEnter: e => {
      const t = !isHandheld() && e.pointerType === 'mouse' && drawFirst(list)
      if (!t?.src) return
      e.currentTarget.dataset.prepId = t.id
      startHover(e, t, 200)
    },
    onPointerLeave: e => { if (target === e.currentTarget) stopHover() }
  }
}

// Balayage d'une ligne (écran tactile) : vers la droite « Lire ensuite », vers la gauche « À la fin de la file ».
const TOUCH = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches
const SWIPE_AT = 72
function swLayer(row, v, armed) {
  let l = row.querySelector(':scope > .trow-sw')
  if (!l) { l = document.createElement('div'); row.appendChild(l) }
  const right = v > 0
  l.className = 'trow-sw ' + (right ? 'r' : 'l') + (armed ? ' armed' : '')
  l.style.width = Math.abs(v) + 'px'
  l.textContent = right ? 'Lire ensuite' : 'À la fin'
}
function swReset(row) {
  row.style.transition = 'transform .25s var(--spring, ease)'
  row.style.transform = ''
  setTimeout(() => { row.style.transition = ''; row.classList.remove('swiping'); row.querySelector(':scope > .trow-sw')?.remove() }, 260)
}
function useSwipe(t, on) {
  const st = useRef(null)
  if (!on || !TOUCH) return {}
  return {
    onTouchStart: (e) => { const p = e.touches[0]; st.current = { x: p.clientX, y: p.clientY, dx: 0, on: false, row: e.currentTarget } },
    onTouchMove: (e) => {
      const s = st.current
      if (!s) return
      const p = e.touches[0]
      const dx = p.clientX - s.x, dy = p.clientY - s.y
      if (!s.on) {
        // Descendre un peu de travers ne doit pas emporter la ligne : il faut un geste franchement horizontal.
        if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx) * 0.7) { st.current = null; return }
        if (Math.abs(dx) < 12) return
        s.on = true
        s.row.classList.add('swiping')
      }
      s.dx = dx
      const a = Math.abs(dx), v = Math.sign(dx) * (a < 110 ? a : 110 + (a - 110) * 0.3)
      const armed = a > SWIPE_AT
      if (armed && !s.armed) navigator.vibrate?.(8)
      s.armed = armed
      s.row.style.transform = 'translateX(' + v + 'px)'
      swLayer(s.row, v, armed)
    },
    onTouchEnd: () => {
      const s = st.current
      st.current = null
      if (!s?.on) return
      s.row.dataset.swiped = '1'
      setTimeout(() => { delete s.row.dataset.swiped }, 400)
      swReset(s.row)
      if (Math.abs(s.dx) <= SWIPE_AT) return
      if (s.dx > 0) { playNext(t); toast('Lu ensuite : ' + t.title, { icon: 'queue' }) }
      else { addToQueue(t); toast('À la fin de la file : ' + t.title, { icon: 'list' }) }
    },
    onTouchCancel: () => { const s = st.current; st.current = null; if (s?.on) swReset(s.row) }
  }
}

// ---- Ligne de titre ----
export function TrackRow({ track: t, list, index, num, ctx, showArt = true, showAlbum = true, sub, swipe = true, by }) {
  const cur = current.value
  const isCur = cur && cur.id === t.id
  const lp = useLongPress((e) => openTrackMenu(e, t, { ...ctx, index }))
  // Clic : le titre passe juste après celui en cours, et démarre dès qu'il est prêt (sans pub).
  const onPlay = () => { if (ctx?.recent) recentTrack(t); playNow(t) }
  const hover = hoverProps(t)
  const sw = useSwipe(t, swipe)
  const liked = !!likes.value[t.id]
  const off = offline.value.has(t.id)
  // Dans un album, l'artiste n'est rappelé que s'il change (invité, compilation).
  const quiet = by && sub == null && !off && t.src !== 'soundcloud' && t.artist === by
  return (
    <div class={`trow ${isCur ? 'cur' : ''}${sw.onTouchStart ? ' can-swipe' : ''}`} onClick={(e) => { if (!e.currentTarget.dataset.swiped) onPlay() }} {...lp} {...hover} {...sw} role="button" tabIndex={0}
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
        {!quiet && <div class="trow-sub ellipsis">
          {off && <Icon name="arrow-circle-down-fill" size={13} class="trow-off" />}
          {t.src === 'soundcloud' && 'SoundCloud · '}{sub ?? (<>{t.artist}{showAlbum && t.album ? ` · ${t.album}` : ''}</>)}
        </div>}
      </div>
      {liked && <Icon name="heart-fill" size={14} class="trow-liked" />}
      <div class="trow-dur">{t.duration ? fmtTime(t.duration) : ''}</div>
      <button class="trow-more" aria-label="Plus d’options" onClick={(e) => { e.stopPropagation(); openTrackMenu(e, t, { ...ctx, index }) }}>
        <Icon name="dots-three-bold" size={20} />
      </button>
    </div>
  )
}

export function TrackList({ tracks: list, ctx, numbered, showAlbum = true, limit, by }) {
  const items = limit ? list.slice(0, limit) : list
  return (
    <div class={`tlist ${numbered ? 'numbered' : ''}`}>
      {items.map((t, i) => <TrackRow key={t.id + ':' + i} track={t} list={list} index={i} num={numbered ? (t.trackNo || i + 1) : null} ctx={ctx} showAlbum={showAlbum} by={by} />)}
    </div>
  )
}

// ---- Cartes (album / playlist / titre) ----
export function Card({ item, to, onPlay, sub, kind, wide, recent }) {
  const isTrack = !!item.src
  const lp = useLongPress((e) => (isTrack ? openTrackMenu(e, item) : openItemMenu(e, item, kind)))
  const tapPlays = isTrack && onPlay
  const hover = hoverProps(isTrack ? item : null)
  return (
    <a class={`card ${wide ? 'wide' : ''}`} href={tapPlays ? undefined : to} role={tapPlays ? 'button' : undefined} {...lp} {...hover}
      onClick={tapPlays ? (e) => { e.preventDefault(); onPlay() } : recent ? () => recentItem(item, kind) : undefined}>
      <div class="card-art">
        {item.tracks && !item.artwork ? <Mosaic tracks={item.tracks} /> : <Artwork src={item.artwork} icon={kind === 'playlist' ? 'playlist' : 'vinyl-record'} />}
        {onPlay && (
          <button class="card-play" aria-label="Lire" {...hoverProps(isTrack ? null : item.tracks?.[0])} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onPlay() }}>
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
          {col.map(([t, i]) => <TrackRow key={t.id} track={t} list={list} index={i} ctx={ctx} showAlbum={false} swipe={false} />)}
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

// Comme dans Apple Music : la barre est transparente en haut de la page, puis devient
// floutée quand on défile. Le titre y apparaît une fois celui de la page passé.
export function BackBar({ title }) {
  const bar = useRef()
  useEffect(() => {
    const box = bar.current?.closest('.content')
    if (!box) return
    const follow = () => {
      const y = box.scrollTop
      bar.current?.classList.toggle('stuck', y > 24)
      bar.current?.classList.toggle('titled', y > 300)
    }
    follow()
    box.addEventListener('scroll', follow, { passive: true })
    return () => box.removeEventListener('scroll', follow)
  }, [])
  return (
    <div class="backbar" ref={bar}>
      <button class="backbar-btn" onClick={() => history.length > 1 ? history.back() : go('')} aria-label="Retour">
        <Icon name="caret-left-bold" size={22} />
      </button>
      {title && <span class="backbar-title ellipsis">{title}</span>}
    </div>
  )
}
