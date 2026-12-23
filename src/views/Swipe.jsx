import { useEffect, useRef, useState } from 'preact/hooks'
import { artSize, Icon, Artwork, hoverProps } from '../components/ui.jsx'
import { openTrackMenu, shareTrack } from '../components/menus.jsx'
import { toast } from '../components/toast.js'
import { playNow, pause, playing, nowOpen, volume } from '../lib/player.js'
import { likes, toggleLike } from '../lib/store.js'
import { pickSeeds, feedback, nudge, disliked } from '../lib/taste.js'
import * as deezer from '../lib/sources/deezer.js'
import { go as openPage } from '../lib/router.js'
import { shuffleArr, debounce, norm } from '../lib/util.js'

/*
  Onglet Swipe : un extrait de 30 s par écran, qu'on fait défiler comme sur TikTok.
  - La pochette remplit l'écran et se fond dans ses couleurs ; les actions sont à droite, sous le pouce.
  - Toucher = pause, toucher deux fois = J'aime, glisser sur la barre du bas = avancer dans l'extrait.
  - Le fil mélange des titres proches de ce que tu écoutes (radios Deezer de tes artistes
    récents) et les tendances du moment.
  - L'extrait joue sur un lecteur à part : la musique en cours se met en pause quand il démarre,
    et l'extrait s'arrête si tu relances la musique.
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

// Un fil = un mélange : proche de tes goûts (radio d'un artiste que tu aimes), pépites de niche
// (artistes voisins peu connus, moins de 150 000 fans) et un peu de tendances pour explorer.
// Les artistes zappés plusieurs fois ne reviennent plus ; jamais deux fois le même artiste d'affilée.
// emit(liste) est appelé dès qu'une source répond : on n'attend pas la plus lente.
async function batch(seen, round, feedArtists, emit) {
  let seeds = pickSeeds(3)
  if (!seeds.length) seeds = shuffleArr(feedArtists).slice(0, 2)
  const jobs = []
  if (seeds[0]) jobs.push(deezer.radioFor(seeds[0]).then((l) => shuffleArr(l).slice(0, 8).map((t) => ({ t, k: 'proche' }))).catch(() => []))
  for (const sd of seeds) {
    jobs.push(deezer.related(sd).then(async (rel) => {
      const ok = rel.filter((x) => !disliked(x.id))
      // Les moins connus d'abord : sous 150 000 fans, sinon les 3 voisins qui ont le moins de fans.
      let niche = ok.filter((x) => (x.fans || 0) < 150000)
      if (niche.length < 2) niche = ok.slice().sort((a, b) => (a.fans || 0) - (b.fans || 0)).slice(0, 3)
      const pick = shuffleArr(niche).slice(0, 3)
      const tops = await Promise.all(pick.map((x) => deezer.artistTop(x.id, 4).catch(() => [])))
      return tops.flatMap((l) => shuffleArr(l).slice(0, 2)).map((t) => ({ t, k: niche.some((x) => x.id === t.artistId) ? 'niche' : 'proche' }))
    }).catch(() => []))
  }
  // Exploration : une radio thématique Deezer au hasard (genres, ambiances, années) à chaque fois,
  // et le classement d'un genre au hasard une fois sur deux.
  // (deux radios si on ne connaît pas encore tes goûts)
  for (let r = 0; r < (seeds.length ? 1 : 2); r++) {
    jobs.push(deezer.radios().then((rs) => deezer.radioTracks(rs[Math.floor(Math.random() * rs.length)].id)).then((l) => shuffleArr(l).slice(0, 10).map((t) => ({ t, k: 'explore' }))).catch(() => []))
  }
  if (round % 2 === 0 || !seeds.length) {
    jobs.push(deezer.genres().then((g) => deezer.chart(round === 0 ? 0 : g[Math.floor(Math.random() * g.length)].id)).then((c) => shuffleArr(c.tracks).slice(0, 8).map((t) => ({ t, k: 'tendance' }))).catch(() => []))
  }
  const old = seenBefore()
  let total = 0
  const again = [] // déjà vus une autre fois : seulement si rien de neuf n'arrive
  await Promise.all(jobs.map((j) => j.then((part) => {
    const out = []
    for (const { t, k } of shuffleArr(part)) {
      if (!t.preview || seen.has(t.id) || disliked(t.artistId)) continue
      if (old.has(t.id)) { again.push({ ...t, _at: Date.now(), _k: k }); continue }
      seen.add(t.id)
      remember(t.id)
      out.push({ ...t, _at: Date.now(), _k: k })
    }
    total += out.length
    if (out.length) emit(out)
  })))
  if (!total && again.length) {
    const back = shuffleArr(again).filter((t) => !seen.has(t.id)).slice(0, 15)
    back.forEach((t) => seen.add(t.id))
    if (back.length) emit(back)
    total = back.length
  }
  return total
}

// Ajoute des titres au fil en évitant deux fois le même artiste d'affilée.
function mix(list, add) {
  const res = list.slice()
  const rest = add.slice()
  while (rest.length) {
    const i = rest.findIndex((t) => t.artistId !== res[res.length - 1]?.artistId)
    res.push(rest.splice(i < 0 ? 0 : i, 1)[0])
  }
  return res
}

const KIND = { proche: 'Pour toi', niche: 'Pépite à découvrir', tendance: 'Tendance', explore: 'Exploration' }

// Avancement de l'extrait, écrit directement dans la page : le fil n'est pas redessiné à chaque mesure.
function Progress() {
  const bar = useRef(), line = useRef(), held = useRef(false)
  const show = (x) => { if (line.current) line.current.style.transform = `scaleX(${x})` }
  useEffect(() => {
    const tick = () => { if (!held.current) show(audio.duration ? audio.currentTime / audio.duration : 0) }
    tick()
    audio.addEventListener('timeupdate', tick)
    return () => audio.removeEventListener('timeupdate', tick)
  }, [])
  const at = (e) => { const r = bar.current.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) }
  const move = (e) => { if (held.current) show(at(e)) }
  const end = (e) => {
    if (!held.current) return
    held.current = false
    bar.current.classList.remove('held')
    if (e.type === 'pointerup' && audio.duration) audio.currentTime = at(e) * audio.duration
  }
  return (
    <div class="sw-prog" ref={bar} onPointerDown={(e) => { e.stopPropagation(); held.current = true; bar.current.classList.add('held'); bar.current.setPointerCapture(e.pointerId); move(e) }}
      onPointerMove={move} onPointerUp={end} onPointerCancel={end}><i ref={line} /></div>
  )
}

// Titres déjà montrés (gardés d'une fois sur l'autre) : Swipe ne les remontre plus.
const SEEN_KEY = 'boum-swipe-seen'
let seenCache = null
function seenBefore() {
  if (!seenCache) { try { seenCache = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')) } catch { seenCache = new Set() } }
  return seenCache
}
const saveSeen = debounce(() => { try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seenBefore()].slice(-4000))) } catch {} }, 1500)
function remember(id) { seenBefore().add(id); saveSeen() }

// Ordinateur : les côtés servent. À gauche l'artiste et ses titres les plus écoutés, à droite la suite du fil.
// Artiste, J'aime, Ajouter, Partager : sur la pochette au téléphone, à côté d'elle sur ordinateur.
function Rail({ t, near = true, out, onLike }) {
  const liked = !!likes.value[t.id]
  return (
    <div class={'sw-rail' + (out ? ' out' : '')}>
      {t.artistId && <button class="sw-face" aria-label={'Voir ' + t.artist} onClick={() => openPage('artist/' + t.artistId)}>
        <Artwork src={near ? t.artistPicture || t.artwork : null} size={50} round icon="user" />
      </button>}
      <button class={`sw-btn ${liked ? 'on' : ''}`} aria-pressed={liked} onClick={() => onLike(t)}>
        <Icon name="heart-fill" size={34} /><span>J’aime</span>
      </button>
      <button class="sw-btn" onClick={(e) => openTrackMenu(e, t)}>
        <Icon name="plus-bold" size={30} /><span>Ajouter</span>
      </button>
      <button class="sw-btn" onClick={() => shareTrack(t)}>
        <Icon name="share-network" size={31} /><span>Partager</span>
      </button>
    </div>
  )
}
// Ni le titre affiché, ni deux fois le même : une compilation suffit à faire un doublon.
const others = (list, t) => {
  const seen = new Set([norm(t.title)])
  return list.filter((x) => { const k = norm(x.title); return !seen.has(k) && seen.add(k) }).slice(0, 5)
}
function ArtistSide({ t, onPlay }) {
  const [info, setInfo] = useState(null)
  useEffect(() => {
    setInfo(null)
    let live = true
    // On laisse passer un défilement rapide avant d'interroger le catalogue.
    const timer = setTimeout(async () => {
      const [a, top] = await Promise.all([deezer.artistCard(t.artistId).catch(() => null), deezer.artistTop(t.artistId, 12).catch(() => [])])
      if (live) setInfo({ a, top: others(top, t) })
    }, 350)
    return () => { live = false; clearTimeout(timer) }
  }, [t.id])
  return (
    <aside class="sw-side left" aria-label="L’artiste">
      <button class="sw-who" onClick={() => openPage('artist/' + t.artistId)}>
        <Artwork src={info?.a?.picture || t.artistPicture || t.artwork} size={132} round icon="user" eager />
        <b>{t.artist.split(',')[0]}</b>
        <span>{info?.a?.fans ? info.a.fans.toLocaleString('fr-FR') + ' fans' : '\u00a0'}</span>
      </button>
      <h3>Ses titres les plus écoutés</h3>
      <div class="sw-list">
        {info ? info.top.map((x) => (
          <button key={x.id} class="sw-item" {...hoverProps(x)} onClick={() => onPlay(x)} aria-label={'Écouter ' + x.title}>
            <Artwork src={x.artwork} size={48} /><span><b>{x.title}</b><small>{x.album}</small></span><Icon name="play-fill" size={16} />
          </button>
        )) : [0, 1, 2, 3, 4].map((k) => <div key={k} class="sw-item ghost"><i /><span /></div>)}
      </div>
    </aside>
  )
}
const NextSide = ({ items, cur, onGo }) => (
  <aside class="sw-side right" aria-label="La suite">
    <h3>La suite</h3>
    <div class="sw-list big">
      {items.slice(cur + 1, cur + 6).map((x, k) => (
        <button key={x.id} class="sw-item" onClick={() => onGo(cur + 1 + k)} aria-label={'Aller à ' + x.title}>
          <Artwork src={x.artwork} size={64} /><span><b>{x.title}</b><small>{x.artist}</small>{x._k !== 'proche' && KIND[x._k] && <em>{KIND[x._k]}</em>}</span>
        </button>
      ))}
    </div>
  </aside>
)

export function Swipe() {
  const [items, setItems] = useState([])
  const [cur, setCur] = useState(0)
  const [needTap, setNeedTap] = useState(false)
  const [paused, setPaused] = useState(false)
  const [burst, setBurst] = useState(null) // cœur du double appui : { x, y, n }
  const lastTap = useRef(0)
  const tapTimer = useRef()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const fails = useRef(0)
  const box = useRef()
  const seen = useRef(new Set())
  const round = useRef(0)
  const busyRef = useRef(false)
  const acted = useRef(new Set()) // titres aimés ou lancés en entier (déjà comptés)
  const shownAt = useRef({ i: 0, at: Date.now() })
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
    jump(curRef.current + dir)
  }
  const jump = (to) => {
    const el = box.current
    if (!el || !el.clientHeight) return
    const i = Math.max(0, Math.min(lenRef.current - 1, to))
    el.scrollTo({ top: i * el.clientHeight, behavior: 'smooth' })
  }

  const more = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    let got = 0
    try {
      const feedArtists = [...new Set(items.map((t) => t.artistId).filter(Boolean))]
      got = await batch(seen.current, round.current++, feedArtists, (part) => setItems((x) => mix(x, part)))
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
    const el = box.current?.parentElement // les côtés font défiler aussi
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
      clearTimeout(tapTimer.current)
      el?.removeEventListener('wheel', wheel)
      unsub()
      unsubVol()
      removeEventListener('keydown', key)
      audio.pause()
      audio.removeAttribute('src')
    }
  }, [])

  useEffect(() => {
    // La carte qu'on quitte : le temps passé dessus apprend tes goûts (zappée vite = moins de cet artiste).
    const prev = shownAt.current
    const pt = items[prev.i]
    if (pt && prev.i !== cur && !acted.current.has(pt.id)) feedback(pt, (Date.now() - prev.at) / 1000)
    shownAt.current = { i: cur, at: Date.now() }
    const t = items[cur]
    if (!t) return
    clearTimeout(tapTimer.current)
    setBurst(null)
    if (!nowOpen.value) playAt(cur)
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
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('button, a, input, .sw-prog')) return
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

  const like = (t, quiet) => {
    const now = toggleLike(t)
    acted.current.add(t.id)
    nudge(t, now ? 3 : -2)
    if (!quiet) toast(now ? 'Ajouté à tes coups de cœur' : 'Retiré des coups de cœur', { icon: 'heart-fill' })
  }

  // Un appui = pause, deux appuis = J'aime (jamais l'inverse). Relancer le son se fait tout de suite :
  // l'iPhone l'exige pendant le toucher. La pause attend un instant de savoir si un second appui arrive.
  const tap = (e, t) => {
    if (dragged.current) { dragged.current = false; return }
    const now = Date.now()
    if (now - lastTap.current < 320) {
      lastTap.current = 0
      clearTimeout(tapTimer.current)
      const r = e.currentTarget.getBoundingClientRect()
      setBurst({ x: e.clientX - r.left, y: e.clientY - r.top, n: now })
      if (!likes.value[t.id]) like(t, true)
      return
    }
    lastTap.current = now
    if (audio.paused) togglePause()
    else tapTimer.current = setTimeout(togglePause, 320)
  }

  const full = (t) => {
    acted.current.add(t.id)
    nudge(t, 4)
    audio.pause()
    setPaused(true)
    playNow(t)
    nowOpen.value = true
  }

  return (
    <div class={'sw-wrap' + (FINE ? ' fine' : '')}>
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
        const on = i === cur
        return (
          <section class={`sw-card ${on ? 'on' : ''}`} key={t.id}>
            {near && <img class="sw-bg" src={artSize(t.artwork, 60)} alt="" />}
            <div class={'sw-stage' + (on && paused ? ' still' : '')}>
              <div class="sw-cover">{near && <Artwork src={t.artwork} eager={on || i === cur + 1} />}</div>
              <div class="sw-shade" />
              <button class="sw-tap" tabIndex={on ? 0 : -1} aria-label={paused ? 'Lecture' : 'Pause'} onClick={(e) => { if (on) tap(e, t) }} />
              {on && paused && !needTap && <div class="sw-paused"><Icon name="play-fill" size={40} /></div>}
              {on && burst && <div class="sw-burst" key={burst.n} style={{ left: burst.x, top: burst.y }}><Icon name="heart-fill" size={110} /></div>}
              <Rail t={t} near={near} onLike={like} />
              <div class="sw-main">
                {i === 0 && (
                  <div class="sw-hint">
                    {FINE ? 'Molette ou flèches ↑ ↓ pour changer de titre' : <><Icon name="caret-up" size={16} /> Glisse vers le haut pour la suite</>}
                  </div>
                )}
                {KIND[t._k] && <span class={`sw-kind ${t._k}`}>{KIND[t._k]}</span>}
                <div class="sw-title">{t.title}{t.explicit && <span class="explicit">E</span>}</div>
                <div class="sw-artist">{t.artist}{t.album && t.album !== t.title ? ' · ' + t.album : ''}</div>
                <button class="sw-full" {...hoverProps(t)} onClick={() => full(t)}>
                  <Icon name="play-fill" size={18} />Écouter en entier
                </button>
              </div>
              {on ? <Progress key={t.id} /> : <div class="sw-prog"><i /></div>}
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
      {FINE && items[cur] && <>
        {items[cur].artistId && <ArtistSide key={items[cur].id} t={items[cur]} onPlay={full} />}
        <NextSide items={items} cur={cur} onGo={jump} />
      </>}
      {FINE && items[cur] && (
        <div class="sw-dock">
          <div class="sw-nav">
            <button aria-label="Titre précédent" title="Titre précédent (↑)" disabled={cur <= 0} onClick={() => go(-1)}><Icon name="caret-up" size={22} /></button>
            <button aria-label="Titre suivant" title="Titre suivant (↓)" onClick={() => go(1)}><Icon name="caret-down" size={22} /></button>
          </div>
          <Rail key={items[cur].id} t={items[cur]} out onLike={like} />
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
