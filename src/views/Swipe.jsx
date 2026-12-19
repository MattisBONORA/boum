import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Artwork } from '../components/ui.jsx'
import { openTrackMenu } from '../components/menus.jsx'
import { toast } from '../components/toast.js'
import { playNow, prepareHint, pause, playing, nowOpen, volume } from '../lib/player.js'
import { likes, toggleLike, plays, tracks } from '../lib/store.js'
import * as deezer from '../lib/sources/deezer.js'
import { shuffleArr } from '../lib/util.js'

/*
  Onglet Swipe : un extrait de 30 s par écran, qu'on fait défiler comme sur TikTok.
  - Le fil mélange des titres proches de ce que tu écoutes (radios Deezer de tes artistes
    récents) et les tendances du moment.
  - L'extrait joue sur un lecteur à part : la musique en cours se met en pause quand il démarre,
    et l'extrait s'arrête si tu relances la musique.
  - Si tu restes quelques secondes sur un titre, Boum prépare sa version complète en coulisses :
    « Écouter en entier » démarre alors sans pub.
  - iPhone : il faut toucher l'écran une fois pour avoir le son (règle d'Apple), ensuite ça s'enchaîne.
  - Ordinateur : un cran de molette (ou un geste du pavé tactile) = un titre ; on peut aussi
    glisser à la souris, utiliser les flèches ↑ ↓ ou les boutons à droite.
*/
const FINE = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches

const audio = new Audio()
audio.setAttribute('playsinline', '')
audio.setAttribute('webkit-playsinline', '')
audio.preload = 'auto'
audio.loop = true

const FRESH = 10 * 60e3 // les liens d'extraits Deezer expirent : au-delà, on en redemande un
const DWELL = 8000 // temps passé sur un titre avant de préparer sa version complète

// Artistes que tu écoutes en ce moment, du plus récent au plus ancien.
function recentArtists(n = 8) {
  const out = []
  const ps = plays.value
  for (let i = ps.length - 1; i >= 0 && out.length < n; i--) {
    const a = tracks.value[ps[i].t]?.artistId
    if (a && a.startsWith('dz:') && !out.includes(a)) out.push(a)
  }
  return out
}

async function batch(seen, round, feedArtists) {
  const mine = recentArtists()
  const pool = mine.length ? mine : feedArtists
  const jobs = shuffleArr(pool).slice(0, 2).map((a) => deezer.radioFor(a).catch(() => []))
  if (round % 2 === 0 || !jobs.length) jobs.push(deezer.chart(0).then((c) => c.tracks).catch(() => []))
  const lists = await Promise.all(jobs)
  const out = []
  for (const t of shuffleArr(lists.flat())) {
    if (!t.preview || seen.has(t.id)) continue
    seen.add(t.id)
    out.push({ ...t, _at: Date.now() })
  }
  return out
}

export function Swipe() {
  const [items, setItems] = useState([])
  const [cur, setCur] = useState(0)
  const [needTap, setNeedTap] = useState(false)
  const [paused, setPaused] = useState(false)
  const [prog, setProg] = useState(0)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const fails = useRef(0)
  const box = useRef()
  const seen = useRef(new Set())
  const round = useRef(0)
  const dwell = useRef(0)
  const busyRef = useRef(false)
  const curRef = useRef(0)
  const lenRef = useRef(0)
  const drag = useRef(null)
  const dragged = useRef(false)
  curRef.current = cur
  lenRef.current = items.length

  // Passe au titre d'avant (-1) ou d'après (+1).
  const go = (dir) => {
    const el = box.current
    if (!el || !el.clientHeight) return
    const i = Math.max(0, Math.min(lenRef.current - 1, curRef.current + dir))
    el.scrollTo({ top: i * el.clientHeight, behavior: 'smooth' })
  }

  const more = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    let got = 0
    try {
      const feedArtists = [...new Set(items.map((t) => t.artistId).filter(Boolean))]
      const b = await batch(seen.current, round.current++, feedArtists)
      got = b.length
      if (got) setItems((x) => [...x, ...b])
    } finally { busyRef.current = false; setBusy(false) }
    // Catalogue lent ou indisponible : on réessaie deux fois tout seul, puis on propose un bouton.
    if (got) { fails.current = 0; setFailed(false) }
    else if (++fails.current <= 2) setTimeout(more, 2500)
    else setFailed(true)
  }
  const retry = () => { fails.current = 0; setFailed(false); more() }

  // Joue l'extrait du titre i. Appelé directement dans un toucher quand il faut « débloquer » le son.
  const playAt = async (i, inGesture = false) => {
    const t = items[i]
    if (!t) return
    let url = t.preview
    if (!inGesture && Date.now() - (t._at || 0) > FRESH) url = await deezer.freshPreview(t.id).catch(() => t.preview)
    if (audio.getAttribute('src') !== url) audio.src = url
    audio.volume = volume.value // même volume que le reste de Boum
    try {
      await audio.play()
      setNeedTap(false)
      setPaused(false)
      if (playing.value) pause() // la musique en cours s'efface derrière l'extrait
    } catch (e) {
      if (e?.name === 'NotAllowedError') setNeedTap(true)
    }
  }

  useEffect(() => {
    more()
    const tu = () => setProg(audio.duration ? audio.currentTime / audio.duration : 0)
    audio.addEventListener('timeupdate', tu)
    // La musique repart (mini-lecteur, clavier…) : l'extrait se tait.
    const unsub = playing.subscribe((p) => { if (p && !audio.paused) { audio.pause(); setPaused(true) } })
    const unsubVol = volume.subscribe((v) => { audio.volume = v })
    const key = (e) => {
      if (e.target.closest?.('input, textarea')) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); go(e.key === 'ArrowDown' ? 1 : -1) }
      else if (e.key === ' ') { e.preventDefault(); togglePause() }
    }
    addEventListener('keydown', key)
    // Molette / pavé tactile : un geste = un titre (l'inertie d'un même geste ne compte pas).
    const el = box.current
    let acc = 0, last = 0, armed = true
    const wheel = (e) => {
      if (e.ctrlKey || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return
      e.preventDefault()
      const now = Date.now()
      if (now - last > 220) { acc = 0; armed = true }
      last = now
      if (!armed) return
      acc += e.deltaY
      if (Math.abs(acc) >= 25) { go(acc > 0 ? 1 : -1); acc = 0; armed = false }
    }
    el?.addEventListener('wheel', wheel, { passive: false })
    return () => {
      audio.removeEventListener('timeupdate', tu)
      el?.removeEventListener('wheel', wheel)
      unsub()
      unsubVol()
      removeEventListener('keydown', key)
      clearTimeout(dwell.current)
      audio.pause()
      audio.removeAttribute('src')
    }
  }, [])

  // Nouvelle carte à l'écran : son extrait, puis (si tu restes) préparation du titre complet.
  useEffect(() => {
    const t = items[cur]
    if (!t) return
    setProg(0)
    if (!nowOpen.value) playAt(cur)
    clearTimeout(dwell.current)
    dwell.current = setTimeout(() => prepareHint(t), DWELL)
    if (items.length - cur < 6) more()
  }, [cur, items.length > 0])

  // Le grand lecteur s'ouvre par-dessus : on coupe l'extrait.
  useEffect(() => nowOpen.subscribe((o) => { if (o && !audio.paused) { audio.pause(); setPaused(true) } }), [])

  const onScroll = () => {
    const el = box.current
    if (!el || !el.clientHeight) return
    const i = Math.round(el.scrollTop / el.clientHeight)
    if (i !== cur && i >= 0 && i < items.length) setCur(i)
  }

  // Souris : on peut aussi « glisser » comme sur un téléphone.
  const down = (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('button, a, input')) return
    drag.current = { y: e.clientY }
    dragged.current = false
  }
  const move = (e) => {
    if (drag.current && Math.abs(e.clientY - drag.current.y) > 8 && !dragged.current) {
      dragged.current = true
      box.current?.classList.add('dragging')
    }
  }
  const up = (e) => {
    const d = drag.current
    drag.current = null
    box.current?.classList.remove('dragging')
    if (d && Math.abs(e.clientY - d.y) > 50) go(e.clientY < d.y ? 1 : -1)
  }

  function togglePause() {
    if (audio.paused) playAt(cur, true)
    else { audio.pause(); setPaused(true) }
  }

  const full = (t) => {
    audio.pause()
    setPaused(true)
    playNow(t)
    nowOpen.value = true
  }

  return (
    <div class="sw-wrap">
    <div class="swipe" ref={box} onScroll={onScroll} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}>
      {!items.length && (
        <div class="sw-card sw-loading">
          {failed ? (
            <div class="sw-fail">
              <p>Le catalogue ne répond pas pour l’instant.</p>
              <button class="btn btn-fill" onClick={retry}>Réessayer</button>
            </div>
          ) : <div class="spinner" style={{ width: 30, height: 30 }} />}
        </div>
      )}
      {items.map((t, i) => {
        const near = Math.abs(i - cur) <= 2
        const liked = !!likes.value[t.id]
        const on = i === cur
        return (
          <section class={`sw-card ${on ? 'on' : ''}`} key={t.id}>
            {near && <img class="sw-bg" src={t.artwork} alt="" />}
            <div class="sw-shade" />
            <div class="sw-main">
              <div class="sw-art" onClick={() => { if (dragged.current) { dragged.current = false; return } on && togglePause() }} role="button" aria-label={paused ? 'Lecture' : 'Pause'}>
                {near && <Artwork src={t.artwork} eager={on} />}
                {on && paused && !needTap && <div class="sw-paused"><Icon name="play-fill" size={46} /></div>}
              </div>
              <div class="sw-meta">
                <div class="sw-title">{t.title}{t.explicit && <span class="explicit">E</span>}</div>
                <div class="sw-artist">{t.artist}{t.album ? ' · ' + t.album : ''}</div>
              </div>
              <div class="sw-prog"><i style={{ width: (on ? prog * 100 : 0) + '%' }} /></div>
              <div class="sw-actions">
                <button class={`sw-btn ${liked ? 'on' : ''}`} onClick={() => toast(toggleLike(t) ? 'Ajouté à tes coups de cœur' : 'Retiré des coups de cœur', { icon: 'heart-fill' })}>
                  <Icon name={liked ? 'heart-fill' : 'heart'} size={24} /><span>J’aime</span>
                </button>
                <button class="sw-btn" onClick={(e) => openTrackMenu(e, t)}>
                  <Icon name="plus" size={24} /><span>Ajouter</span>
                </button>
                <button class="sw-btn main" onClick={() => full(t)}>
                  <Icon name="play-fill" size={22} /><span>Écouter en entier</span>
                </button>
              </div>
              {i === 0 && (
                <div class="sw-hint">
                  {FINE ? 'Molette, flèches ↑ ↓ ou boutons à droite pour changer de titre' : <><Icon name="caret-up" size={16} /> Fais glisser vers le haut pour le titre suivant</>}
                </div>
              )}
            </div>
          </section>
        )
      })}
      {(busy || failed) && items.length > 0 && (
        <div class="sw-card sw-loading">
          {failed ? <button class="btn btn-fill" onClick={retry}>Charger d’autres titres</button> : <div class="spinner" style={{ width: 26, height: 26 }} />}
        </div>
      )}
    </div>
      {FINE && items.length > 0 && (
        <div class="sw-nav">
          <button aria-label="Titre précédent" title="Titre précédent (↑)" disabled={cur <= 0} onClick={() => go(-1)}><Icon name="caret-up" size={22} /></button>
          <button aria-label="Titre suivant" title="Titre suivant (↓)" onClick={() => go(1)}><Icon name="caret-down" size={22} /></button>
        </div>
      )}
      {needTap && (
        <button class="sw-start" onClick={() => playAt(cur, true)}>
          <Icon name="play-fill" size={26} />Touche pour lancer les extraits
        </button>
      )}
    </div>
  )
}
