import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Artwork } from '../../components/ui.jsx'
import { toast } from '../../components/toast.js'
import { playList } from '../../lib/player.js'
import { createPlaylist } from '../../lib/store.js'
import { go } from '../../lib/router.js'
import { APP_NAME } from '../../config.js'
import { MONTHS, MONTHS_S, momentOf, funComparison } from './compute.js'
import { useCountUp, useArtistPics } from './hooks.js'
import { prepareShareFile, shareFile } from './share.js'

const DURATION = 7000

// Palettes : c1 / c2 = taches de couleur, c3 = fond
const PAL = [
  ['var(--accent)', '#5b2bff', '#0b0614'],
  ['#1663ff', 'var(--accent)', '#060a1c'],
  ['#8a2be2', '#ff2d87', '#12051f'],
  ['#00c2a8', '#1663ff', '#03121a'],
  ['#ff8a3d', 'var(--accent)', '#1a0806'],
  ['#5b2bff', '#00c2a8', '#08061a'],
  ['#ff2d87', '#ff8a3d', '#1a0512'],
  ['#3d5cff', '#8a2be2', '#05061a']
]

export function Backdrop({ pal }) {
  const [c1, c2, c3] = PAL[pal % PAL.length]
  return (
    <div class="rc-bg" style={{ '--c1': c1, '--c2': c2, '--c3': c3 }}>
      <i class="rc-blob b1" /><i class="rc-blob b2" /><i class="rc-blob b3" />
      <i class="rc-grain" />
      <i class="rc-shade" />
    </div>
  )
}

const fmt = (n) => Math.round(n).toLocaleString('fr-FR')
const mins = (ms) => fmt(ms / 60000)

// ---------- Diapositives ----------
function SIntro({ d, year }) {
  return (
    <div class="rc-slide rc-center">
      <div class="rc-eq" aria-hidden="true"><i /><i /><i /><i /><i /></div>
      <div class="rc-kicker">{APP_NAME} · Récap {year}</div>
      <h1 class="rc-title xl">Ton année {year} en musique</h1>
      <p class="rc-sub">{fmt(d.count)} écoutes passées au crible. Prêt·e ?</p>
      <p class="rc-hint">Touche l’écran pour continuer</p>
    </div>
  )
}

function SMinutes({ d, year }) {
  const v = useCountUp(d.minutes)
  return (
    <div class="rc-slide">
      <div class="rc-kicker">En {year}, tu as écouté</div>
      <div class="rc-huge">{fmt(v)}</div>
      <div class="rc-title">minutes de musique</div>
      <p class="rc-sub">{funComparison(d.minutes)}</p>
      <div class="rc-pills">
        <span>{fmt(d.count)} écoutes</span>
        <span>{d.activeDays} jours d’écoute</span>
        {d.longest > 1 && <span>Série record : {d.longest} jours</span>}
      </div>
    </div>
  )
}

function STopArtist({ d, pic }) {
  const a = d.topArtists[0]
  const pct = Math.round(d.topArtistShare * 100)
  return (
    <div class="rc-slide rc-center">
      <div class="rc-kicker">Ton artiste n°1</div>
      <div class="rc-hero-pic"><Artwork src={pic(a)} round icon="user" eager /></div>
      <h1 class="rc-title xl">{a.name}</h1>
      <p class="rc-sub"><b>{mins(a.ms)} minutes</b> ensemble · {pct}% de ton temps d’écoute</p>
      <div class="rc-pills"><span>{fmt(a.n)} écoutes</span><span>{a.tracks.size} titre{a.tracks.size > 1 ? 's' : ''} différent{a.tracks.size > 1 ? 's' : ''}</span></div>
    </div>
  )
}

function STopArtists({ d, pic }) {
  return (
    <div class="rc-slide">
      <div class="rc-kicker">Tes artistes du moment</div>
      <h2 class="rc-title">Ton top 5</h2>
      <ol class="rc-list">
        {d.topArtists.slice(0, 5).map((a, i) => (
          <li style={{ '--i': i }}>
            <span class="rc-n">{i + 1}</span>
            <Artwork src={pic(a)} round icon="user" />
            <div class="rc-li-txt"><div class="rc-li-t">{a.name}</div><div class="rc-li-s">{mins(a.ms)} min</div></div>
          </li>
        ))}
      </ol>
    </div>
  )
}

function STopTrack({ d }) {
  const t = d.topTracks[0]
  return (
    <div class="rc-slide rc-center">
      <div class="rc-kicker">Ton titre n°1</div>
      <div class="rc-hero-art"><Artwork src={t.track.artwork} eager /></div>
      <h1 class="rc-title">{t.track.title}</h1>
      <p class="rc-sub">{t.track.artist}</p>
      <div class="rc-pills"><span>Écouté {fmt(t.n)} fois</span><span>{mins(t.ms)} min</span></div>
    </div>
  )
}

function STopTracks({ d, year, sample }) {
  const list = d.topTracks.slice(0, 25).map((x) => x.track)
  const play = () => playList(list, 0)
  const save = () => {
    const id = createPlaylist(`Mon Récap ${year}`, list, `Mes ${list.length} titres les plus écoutés en ${year}.`)
    toast('Playlist « Mon Récap ' + year + ' » créée', { icon: 'check-circle-fill' })
    return id
  }
  return (
    <div class="rc-slide">
      <div class="rc-kicker">Ceux que tu n’as pas lâchés</div>
      <h2 class="rc-title">Tes 5 titres</h2>
      <ol class="rc-list">
        {d.topTracks.slice(0, 5).map((x, i) => (
          <li style={{ '--i': i }}>
            <span class="rc-n">{i + 1}</span>
            <Artwork src={x.track.artwork} />
            <div class="rc-li-txt"><div class="rc-li-t">{x.track.title}</div><div class="rc-li-s">{x.track.artist} · {fmt(x.n)} écoutes</div></div>
          </li>
        ))}
      </ol>
      <div class="rc-actions">
        <button class="rc-btn" onClick={play}><Icon name="play-fill" size={18} />Écouter ta playlist du Récap</button>
        {!sample && <button class="rc-btn ghost" onClick={save}><Icon name="plus-bold" size={16} />Créer la playlist</button>}
      </div>
    </div>
  )
}

function SGenres({ d }) {
  const g = d.genres.slice(0, 3)
  const max = g[0]?.share || 1
  return (
    <div class="rc-slide">
      <div class="rc-kicker">Ce qui te fait vibrer</div>
      <h2 class="rc-title">Tes genres</h2>
      <div class="rc-genres">
        {g.map((x, i) => (
          <div class="rc-genre" style={{ '--i': i }}>
            <div class="rc-genre-top"><span>{x.name}</span><b>{Math.round(x.share * 100)}%</b></div>
            <div class="rc-genre-bar"><i style={{ '--w': (x.share / max) * 100 + '%' }} /></div>
          </div>
        ))}
      </div>
      <p class="rc-sub">Le {g[0]?.name} représente {Math.round((g[0]?.share || 0) * 100)}% de tes écoutes classées.</p>
    </div>
  )
}

function Clock({ hours, peak }) {
  const max = Math.max(...hours, 1)
  const cx = 150, cy = 150
  return (
    <svg class="rc-clock" viewBox="0 0 300 300" aria-hidden="true">
      <circle cx={cx} cy={cy} r="46" fill="rgba(255,255,255,.08)" />
      {hours.map((v, h) => {
        const len = 18 + 82 * (v / max)
        const a = (h / 24) * Math.PI * 2 - Math.PI / 2
        const r0 = 54
        return (
          <line x1={cx + Math.cos(a) * r0} y1={cy + Math.sin(a) * r0} x2={cx + Math.cos(a) * (r0 + len)} y2={cy + Math.sin(a) * (r0 + len)}
            stroke={h === peak ? '#fff' : 'rgba(255,255,255,.32)'} stroke-width="8" stroke-linecap="round" style={{ '--i': h }} class="rc-tick" />
        )
      })}
      {[0, 6, 12, 18].map((h) => {
        const a = (h / 24) * Math.PI * 2 - Math.PI / 2
        return <text x={cx + Math.cos(a) * 30} y={cy + Math.sin(a) * 30 + 5} text-anchor="middle" fill="rgba(255,255,255,.6)" font-size="13" font-weight="600">{h}h</text>
      })}
    </svg>
  )
}

function SClock({ d }) {
  return (
    <div class="rc-slide rc-center">
      <div class="rc-kicker">Ton moment préféré</div>
      <Clock hours={d.hours} peak={d.peakHour} />
      <h2 class="rc-title">{d.peakHour} h, ton heure</h2>
      <p class="rc-sub">C’est {momentOf(d.peakHour)} que tu écoutes le plus. {d.nightShare > 0.25 ? 'Les nuits sont longues, mais bien accompagnées.' : d.morningShare > 0.25 ? 'Tu démarres fort tes journées.' : 'Une valeur sûre pour décompresser.'}</p>
    </div>
  )
}

function SMonths({ d, year }) {
  const max = Math.max(...d.months, 1)
  return (
    <div class="rc-slide">
      <div class="rc-kicker">Ton mois le plus intense</div>
      <h2 class="rc-title xl">{MONTHS[d.peakMonth]}</h2>
      <p class="rc-sub">{mins(d.months[d.peakMonth])} minutes rien qu’en {MONTHS[d.peakMonth].toLowerCase()} {year}.</p>
      <div class="rc-months">
        {d.months.map((v, m) => (
          <div class={`rc-month ${m === d.peakMonth ? 'peak' : ''}`} style={{ '--i': m }}>
            <i style={{ '--h': Math.max(3, (v / max) * 100) + '%' }} /><small>{MONTHS_S[m]}</small>
          </div>
        ))}
      </div>
    </div>
  )
}

function SDiscover({ d }) {
  const a = useCountUp(d.distinctArtists, 1400)
  const t = useCountUp(d.distinctTracks, 1400, 400)
  const n = useCountUp(d.newArtists, 1400, 550)
  return (
    <div class="rc-slide">
      <div class="rc-kicker">Toujours curieux·se</div>
      <h2 class="rc-title">Tes découvertes</h2>
      <div class="rc-trio">
        <div><b>{fmt(a)}</b><span>artistes différents</span></div>
        <div><b>{fmt(t)}</b><span>titres différents</span></div>
        <div><b>{fmt(n)}</b><span>nouveaux artistes</span></div>
      </div>
      {d.firstTrack && (
        <div class="rc-first">
          <Artwork src={d.firstTrack.artwork} size={56} />
          <div><div class="rc-li-s">Ton premier son de l’année</div><div class="rc-li-t">{d.firstTrack.title}</div><div class="rc-li-s">{d.firstTrack.artist}</div></div>
        </div>
      )}
    </div>
  )
}

function SPersona({ d }) {
  const p = d.personality
  return (
    <div class="rc-slide rc-center">
      <div class="rc-kicker">Ta personnalité musicale</div>
      <div class="rc-badge"><Icon name={p.icon} size={64} /></div>
      <h1 class="rc-title xl">{p.name}</h1>
      <p class="rc-sub">{p.text}</p>
      <div class="rc-pills">{p.traits.map((t) => <span>{t}</span>)}</div>
    </div>
  )
}

function SBlind({ d }) {
  const g = d.games
  const acc = g.total ? Math.round((g.correct / g.total) * 100) : 0
  return (
    <div class="rc-slide">
      <div class="rc-kicker">Blind test</div>
      <h2 class="rc-title">L’oreille absolue ?</h2>
      <div class="rc-trio">
        <div><b>{fmt(g.n)}</b><span>partie{g.n > 1 ? 's' : ''} jouée{g.n > 1 ? 's' : ''}</span></div>
        <div><b>{fmt(g.best)}</b><span>meilleur score</span></div>
        <div><b>{acc}%</b><span>de bonnes réponses</span></div>
      </div>
      <p class="rc-sub">{acc >= 70 ? 'Impressionnant. Tes potes n’ont aucune chance.' : acc >= 45 ? 'Pas mal du tout. Encore quelques parties et tu seras imbattable.' : 'L’important, c’est de participer. Et de réécouter.'}</p>
    </div>
  )
}

function SSummary({ d, year, sample, pic, onReplay, onClose }) {
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    prepareShareFile(d, year, sample).then((f) => alive && setFile(f)).catch(() => {})
    return () => { alive = false }
  }, [])
  const share = async () => {
    setBusy(true)
    try {
      const f = file || await prepareShareFile(d, year, sample)
      const r = await shareFile(f, year)
      if (r === 'downloaded') toast('Image enregistrée')
    } catch { toast('Partage impossible') }
    setBusy(false)
  }
  const a0 = d.topArtists[0]
  return (
    <div class="rc-slide rc-center">
      <div class="rc-card">
        <div class="rc-card-head">
          <Artwork src={pic(a0)} round icon="user" size={76} />
          <div><div class="rc-li-s">Récap {year}</div><div class="rc-card-min">{fmt(d.minutes)} <span>min</span></div></div>
        </div>
        <div class="rc-card-cols">
          <div><div class="rc-li-s">Top artistes</div><ol>{d.topArtists.slice(0, 5).map((a) => <li>{a.name}</li>)}</ol></div>
          <div><div class="rc-li-s">Top titres</div><ol>{d.topTracks.slice(0, 5).map((x) => <li>{x.track.title}</li>)}</ol></div>
        </div>
        <div class="rc-card-foot"><Icon name={d.personality.icon} size={20} /><span>{d.personality.name}</span><em>{APP_NAME}</em></div>
      </div>
      <div class="rc-actions">
        <button class="rc-btn" onClick={share} disabled={busy}><Icon name="share-network" size={18} />{busy ? 'Préparation…' : 'Partager'}</button>
        <button class="rc-btn ghost" onClick={onReplay}><Icon name="arrows-clockwise" size={18} />Revoir</button>
        {!sample && <button class="rc-btn ghost" onClick={() => go('stats')}><Icon name="chart-bar" size={18} />Mes stats</button>}
      </div>
      <button class="rc-link" onClick={onClose}>Fermer</button>
    </div>
  )
}

function buildSlides(d) {
  const s = [{ C: SIntro }, { C: SMinutes }]
  if (d.topArtists.length) s.push({ C: STopArtist })
  if (d.topArtists.length >= 3) s.push({ C: STopArtists })
  if (d.topTracks.length) s.push({ C: STopTrack })
  if (d.topTracks.length >= 3) s.push({ C: STopTracks, interactive: true })
  if (d.genres.length >= 2) s.push({ C: SGenres })
  s.push({ C: SClock }, { C: SMonths }, { C: SDiscover }, { C: SPersona })
  if (d.games.n > 0) s.push({ C: SBlind })
  s.push({ C: SSummary, last: true })
  return s
}

// ---------- Lecteur de story ----------
export function Story({ d, year, sample, onClose }) {
  const slides = useRef(buildSlides(d)).current
  const [i, setI] = useState(0)
  const [paused, setPaused] = useState(false)
  const fill = useRef()
  const elapsed = useRef(0)
  const hold = useRef(null)
  const held = useRef(false)
  const pic = useArtistPics(d.topArtists, 6)
  const last = slides.length - 1

  const goTo = (n) => { elapsed.current = 0; setI(Math.max(0, Math.min(last, n))) }

  useEffect(() => {
    let raf, prev = performance.now()
    const tick = (now) => {
      const dt = now - prev
      prev = now
      if (!paused && !document.hidden && i < last) {
        elapsed.current += dt
        if (elapsed.current >= DURATION) { goTo(i + 1); return }
      }
      if (fill.current) fill.current.style.width = (i === last ? 100 : Math.min(100, (elapsed.current / DURATION) * 100)) + '%'
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [i, paused])

  useEffect(() => {
    const k = (e) => {
      if (e.key === 'ArrowRight') goTo(i + 1)
      else if (e.key === 'ArrowLeft') goTo(i - 1)
      else if (e.key === 'Escape') onClose()
      else if (e.key === ' ') { e.preventDefault(); setPaused((p) => !p) }
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [i])

  const isUi = (e) => e.target.closest('button, a, input')
  const onDown = (e) => {
    if (isUi(e)) return
    held.current = false
    hold.current = setTimeout(() => { held.current = true; setPaused(true) }, 220)
  }
  const onUp = (e) => {
    if (isUi(e)) return
    clearTimeout(hold.current)
    if (held.current) { held.current = false; setPaused(false); return }
    const r = e.currentTarget.getBoundingClientRect()
    if (e.clientX - r.left < r.width * 0.3) goTo(i - 1)
    else goTo(i + 1)
  }

  const S = slides[i]
  return (
    <>
      <div class="rc-frame" onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { clearTimeout(hold.current); setPaused(false) }}
        onContextMenu={(e) => e.preventDefault()}>
        <Backdrop pal={i} />
        <div class="rc-progress">
          {slides.map((_, k) => <span class={k < i ? 'done' : ''}><i ref={k === i ? fill : null} /></span>)}
        </div>
        <div class="rc-top">
          <div class="rc-brand">{APP_NAME} <span>Récap {year}</span></div>
          <button class="rc-iconbtn" onClick={() => setPaused((p) => !p)} aria-label={paused ? 'Reprendre' : 'Pause'}><Icon name={paused ? 'play-fill' : 'pause-fill'} size={16} /></button>
          <button class="rc-iconbtn" onClick={onClose} aria-label="Fermer"><Icon name="x-bold" size={16} /></button>
        </div>
        {sample && <div class="rc-sample"><Icon name="eye" size={14} />Aperçu avec des données d’exemple</div>}
        <S.C key={i} d={d} year={year} sample={sample} pic={pic} onReplay={() => goTo(0)} onClose={onClose} />
      </div>
      <div class="rc-navs" aria-hidden="false">
        <button class="rc-nav" onClick={() => goTo(i - 1)} disabled={i === 0} aria-label="Précédent"><Icon name="caret-left-bold" size={20} /></button>
        <button class="rc-nav" onClick={() => goTo(i + 1)} disabled={i === last} aria-label="Suivant"><Icon name="caret-right-bold" size={20} /></button>
      </div>
    </>
  )
}
