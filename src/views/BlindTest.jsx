import { useEffect, useRef, useState } from 'preact/hooks'
import { PageTitle, Icon, Artwork, Spinner, hoverProps } from '../components/ui.jsx'
import { bt, saveBlindTest, playlistList, playlistTracks, likes, toggleLike } from '../lib/store.js'
import { pause, playList, playNow } from '../lib/player.js'
import { route, go } from '../lib/router.js'
import { plural, debounce } from '../lib/util.js'
import { MODES, MODE_LABEL, THEMES, PLAYER_COLORS, Clip, loadPool, parseSource, myMusic, searchArtists } from './blindtest/data.js'
import { Game } from './blindtest/Game.jsx'
import { PartySetup, PartyGame, Podium } from './blindtest/Party.jsx'
import { Daily, dailyDone, dailyStreak } from './blindtest/Daily.jsx'
import { Confetti } from './blindtest/parts.jsx'
import { FamilyCard, FamilyGame, buildRounds } from './blindtest/Family.jsx'
import { createRoom } from '../lib/sync.js'
import '../styles/blindtest.css'

const defaultPlayers = () => [
  { name: 'Joueur 1', color: PLAYER_COLORS[0] },
  { name: 'Joueur 2', color: PLAYER_COLORS[1] }
]

const fmt = (n) => (n || 0).toLocaleString('fr-FR')

// ---------- Accueil du blind test ----------
function ModeCard({ id, onPick }) {
  const m = MODES[id]
  return (
    <button class="bt-mode" style={{ background: m.grad }} onClick={() => onPick(id)}>
      <span class="bt-mode-ic"><Icon name={m.icon} size={24} /></span>
      <span class="bt-mode-title">{m.label}</span>
      <span class="bt-mode-desc">{m.desc}</span>
      <span class="bt-mode-meta">{m.meta}</span>
    </button>
  )
}

function DailyCard({ onPick }) {
  const d = dailyDone()
  const streak = dailyStreak()
  const label = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <button class="bt-daily-card" onClick={() => onPick('daily')}>
      <span class="bt-daily-ic"><Icon name="calendar-blank" size={26} /><b>{new Date().getDate()}</b></span>
      <span class="bt-daily-txt">
        <span class="bt-daily-k">Défi du jour · {label}</span>
        <span class="bt-daily-t">{d ? (d.correct ? `Trouvé en ${d.tries} essai${d.tries > 1 ? 's' : ''}` : 'Raté pour aujourd’hui') : 'Devine le titre en 1 seconde'}</span>
        <span class="bt-daily-s">{d ? d.grid : 'Le même titre pour tout le monde, 6 essais'}{streak > 0 && ` · série de ${streak} jour${streak > 1 ? 's' : ''}`}</span>
      </span>
      <span class="bt-daily-go">{d ? 'Voir' : 'Jouer'}<Icon name="caret-right-bold" size={16} /></span>
    </button>
  )
}

function Records() {
  const best = bt.value.best || {}
  const games = (bt.value.games || []).filter((g) => g.mode !== 'daily')
  const list = Object.entries(best)
    .filter(([k]) => !k.startsWith('daily:'))
    .map(([k, v]) => { const [mode, ...th] = k.split(':'); return { mode, theme: th.join(':'), ...v } })
    .sort((a, b) => b.ts - a.ts)
    .slice(0, 8)
  if (!list.length) return null
  return (
    <section class="bt-section">
      <div class="bt-section-head"><h2>Tes records</h2><span class="dim">{plural(games.length, 'partie jouée', 'parties jouées')}</span></div>
      <div class="bt-records">
        {list.map((r) => (
          <div class="bt-record">
            <span class="bt-record-ic" style={{ background: MODES[r.mode]?.grad }}><Icon name={MODES[r.mode]?.icon || 'trophy-fill'} size={18} /></span>
            <span class="bt-record-txt"><span class="ellipsis b">{r.theme || MODE_LABEL[r.mode]}</span><span class="ellipsis dim">{MODE_LABEL[r.mode] || r.mode}</span></span>
            <span class="bt-record-score">{r.mode === 'sudden' ? `${r.score} d’affilée` : `${fmt(r.score)} pts`}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function Home({ preset, onPick, clearPreset, onJoin }) {
  return (
    <div class="bt-home">
      <PageTitle>Blind test</PageTitle>
      {preset && (
        <div class="bt-preset">
          <Icon name="playlist" size={20} />
          <span class="grow">Partie sur {preset.kind === 'artist' ? 'cet artiste' : preset.kind === 'album' ? 'cet album' : 'cette playlist'} · choisis un mode</span>
          <button class="icon-btn" onClick={clearPreset} aria-label="Annuler"><Icon name="x" size={18} /></button>
        </div>
      )}
      {!preset && <DailyCard onPick={onPick} />}
      <FamilyCard onCreate={() => onPick('family')} onJoin={onJoin} />
      <div class="bt-modes">
        {['classic', 'typing', 'party', 'sudden'].map((m) => <ModeCard id={m} onPick={onPick} />)}
      </div>
      <Records />
    </div>
  )
}

// ---------- Choix du thème ----------
function ThemePicker({ mode, onStart, onBack }) {
  const [q, setQ] = useState('')
  const [artists, setArtists] = useState(null)
  const [showArtist, setShowArtist] = useState(false)
  const mine = myMusic().length
  const pls = playlistList.value.map((p) => ({ p, n: playlistTracks(p).filter((t) => t.id.startsWith('dz:')).length })).filter((x) => x.n >= 4)
  const search = useRef(debounce((v) => {
    if (v.trim().length < 2) { setArtists(null); return }
    searchArtists(v).then(setArtists).catch(() => setArtists([]))
  }, 300)).current
  return (
    <div class="bt-themes-wrap">
      <button class="bt-back" onClick={onBack}><Icon name="caret-left-bold" size={18} />Modes</button>
      <h2 class="bt-h2">Choisis un thème</h2>
      <p class="bt-lead">{MODES[mode].label} · {MODES[mode].meta}</p>
      <div class="bt-themes">
        {THEMES.map((t) => (
          <button class="bt-theme" style={{ background: `linear-gradient(140deg, ${t.c[0]}, ${t.c[1]})` }} onClick={() => onStart(t)}>
            <Icon name={t.icon} size={26} />
            <span class="bt-theme-t">{t.label}</span>
            <span class="bt-theme-s">{t.sub}</span>
          </button>
        ))}
        <button class="bt-theme mine" disabled={mine < 8} onClick={() => onStart({ id: 'mine', label: 'Ma musique' })}>
          <Icon name="heart-fill" size={26} />
          <span class="bt-theme-t">Ma musique</span>
          <span class="bt-theme-s">{mine < 8 ? 'Aime ou écoute au moins 8 titres du catalogue' : `${mine} titres de ta bibliothèque`}</span>
        </button>
        <button class={`bt-theme artist ${showArtist ? 'on' : ''}`} onClick={() => setShowArtist(!showArtist)}>
          <Icon name="microphone-stage-fill" size={26} />
          <span class="bt-theme-t">Un artiste</span>
          <span class="bt-theme-s">Spécial fan : uniquement ses titres</span>
        </button>
      </div>
      {showArtist && (
        <div class="bt-artist-search">
          <input class="input" autoFocus placeholder="Nom de l’artiste…" value={q} onInput={(e) => { setQ(e.target.value); search(e.target.value) }} />
          {artists && (
            <div class="bt-artist-list">
              {!artists.length && <p class="dim">Aucun artiste trouvé.</p>}
              {artists.map((a) => (
                <button class="bt-artist" onClick={() => onStart({ kind: 'artist', id: a.id, label: 'Spécial ' + a.name })}>
                  <Artwork src={a.picture} round size={48} icon="user" /><span class="ellipsis">{a.name}</span><Icon name="caret-right" size={16} class="dim2" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {pls.length > 0 && (
        <section class="bt-section">
          <div class="bt-section-head"><h2>Tes playlists</h2></div>
          <div class="chips">
            {pls.map(({ p, n }) => <button class="chip" onClick={() => onStart({ kind: 'playlist', id: p.id, label: p.name })}><Icon name="playlist" size={15} />{p.name}<span class="dim">{n}</span></button>)}
          </div>
        </section>
      )}
    </div>
  )
}

// ---------- Résultats ----------
function Results({ result, onReplay, onThemes, onHome }) {
  const saved = useRef(false)
  const [prevBest] = useState(() => bt.value.best?.[result.mode + ':' + (result.theme || '')]?.score)
  useEffect(() => {
    if (saved.current) return
    saved.current = true
    const { history, ...rest } = result
    saveBlindTest({ ...rest, players: result.players?.map((p) => ({ name: p.name, score: p.score })) })
  }, [])
  const record = result.score > 0 && (prevBest == null || result.score > prevBest)
  const ratio = result.total ? result.correct / result.total : 0
  const party = result.mode === 'party'
  const sudden = result.mode === 'sudden'
  const tracksPlayed = result.history.map((h) => h.track)
  const verdict = party ? 'Classement final' : sudden ? (result.correct >= 10 ? 'Impressionnant !' : result.correct >= 5 ? 'Belle série !' : 'Tu feras mieux !') : ratio >= 0.9 ? 'Incroyable !' : ratio >= 0.7 ? 'Très fort !' : ratio >= 0.5 ? 'Pas mal du tout' : ratio >= 0.3 ? 'Ça vient…' : 'On s’entraîne ?'
  return (
    <div class="bt-results">
      {(record || ratio >= 0.6 || party) && <Confetti />}
      <div class="bt-res-card">
        <div class="bt-res-k">{MODE_LABEL[result.mode]} · {result.theme}</div>
        <div class="bt-res-verdict">{verdict}</div>
        {party ? <Podium players={result.players} /> : (
          <>
            <div class="bt-res-score">{sudden ? result.correct : fmt(result.score)}<small>{sudden ? (result.correct > 1 ? ' bonnes réponses d’affilée' : ' bonne réponse') : ' pts'}</small></div>
            <div class="bt-res-stats">
              <span><b>{result.correct}</b>/{result.total} trouvés</span>
              {!sudden && <span>Meilleure série <b>{result.bestStreak || 0}</b></span>}
            </div>
          </>
        )}
        {!party && (record
          ? <div class="bt-res-record"><Icon name="trophy-fill" size={16} />Nouveau record{prevBest != null ? ` (avant : ${sudden ? prevBest : fmt(prevBest)})` : ''}</div>
          : prevBest != null && <div class="bt-res-best">Record : {sudden ? `${prevBest} d’affilée` : `${fmt(prevBest)} pts`}</div>)}
        <div class="bt-res-actions">
          <button class="bt-next" onClick={onReplay}><Icon name="arrows-clockwise" size={18} />Rejouer</button>
          <button class="btn btn-gray" onClick={onThemes}>Changer de thème</button>
          <button class="btn btn-plain" onClick={onHome}>Autres modes</button>
        </div>
      </div>
      {result.history.length > 0 && (
        <section class="bt-section">
          <div class="bt-section-head"><h2>Les titres de la partie</h2><button class="btn btn-plain btn-sm" {...hoverProps(tracksPlayed[0])} onClick={() => playList(tracksPlayed, 0)}><Icon name="play-fill" size={14} />Tout écouter</button></div>
          <div class="bt-hist">
            {result.history.map((h, i) => {
              const liked = !!likes.value[h.track.id]
              return (
                <div class="bt-hist-row" {...hoverProps(h.track)} onClick={() => playNow(h.track)} role="button">
                  <Artwork src={h.track.artwork} size={46} />
                  <span class="bt-hist-txt"><span class="ellipsis">{h.track.title}</span><span class="ellipsis dim">{h.track.artist}{party && h.by != null ? ` · ${result.players[h.by].name}` : ''}</span></span>
                  <Icon name={h.ok ? 'check-circle-fill' : 'x-circle-fill'} size={20} class={h.ok ? 'bt-ok' : 'bt-ko'} />
                  <button class={`icon-btn ${liked ? 'active' : ''}`} onClick={(e) => { e.stopPropagation(); toggleLike(h.track) }} aria-label="J’aime"><Icon name={liked ? 'heart-fill' : 'heart'} size={20} /></button>
                </div>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}

// ---------- Vue principale ----------
export function BlindTest() {
  const src = route.value.query.source
  const [step, setStep] = useState('home') // home | setup | theme | loading | play | end | daily
  const [mode, setMode] = useState('classic')
  const [preset, setPreset] = useState(() => parseSource(src))
  const [theme, setTheme] = useState(null)
  const [label, setLabel] = useState('')
  const [pool, setPool] = useState(null)
  const [players, setPlayers] = useState(defaultPlayers)
  const [result, setResult] = useState(null)
  const [err, setErr] = useState(null)
  const [gameKey, setGameKey] = useState(0)
  const [room, setRoom] = useState(null)
  const clip = useRef(null)
  if (!clip.current) clip.current = new Clip()

  useEffect(() => () => clip.current.destroy(), [])
  useEffect(() => { setPreset(parseSource(src)) }, [src])
  useEffect(() => { document.querySelector('.content')?.scrollTo({ top: 0 }) }, [step])

  const start = async (th, m = mode) => {
    clip.current.unlock()
    pause()
    setTheme(th)
    setLabel(th.label || '')
    setErr(null)
    setStep('loading')
    try {
      const p = await loadPool(th)
      if (p.tracks.length < 4) throw new Error('Pas assez de titres avec un extrait pour jouer (il en faut au moins 4).')
      if (m === 'family') {
        const rounds = await buildRounds(p.tracks, clip.current)
        const code = await createRoom({ theme: p.label || th.label, rounds })
        setPool(p.tracks)
        setRoom(code)
        setStep('family')
        return
      }
      setPool(p.tracks)
      setLabel(p.label || th.label)
      setMode(m)
      setGameKey((k) => k + 1)
      setStep('play')
    } catch (e) { setErr(e) }
  }

  const pickMode = (m) => {
    clip.current.unlock()
    setMode(m)
    if (m === 'daily') { pause(); setStep('daily'); return }
    if (m === 'party') { setStep('setup'); return }
    if (preset) start(preset, m)
    else setStep('theme')
  }

  const toHome = () => { clip.current.stop(); setStep('home') }
  const replay = () => { setResult(null); setGameKey((k) => k + 1); setStep('play') }
  const onEnd = (r) => { setResult(r); setStep('end') }

  let body
  const join = (code) => { clip.current.unlock(); pause(); setRoom(code); setStep('family') }
  // Arrivé depuis la notification « … lance un blind test » : on entre directement dans la partie.
  const joinCode = route.value.query.join
  useEffect(() => { if (joinCode) join(joinCode) }, [joinCode])
  if (step === 'home') body = <Home preset={preset} onPick={pickMode} onJoin={join} clearPreset={() => { setPreset(null); go('blindtest') }} />
  else if (step === 'family' && room) body = <FamilyGame key={room} code={room} pool={pool} onJoin={join} clip={clip.current} onQuit={() => { setRoom(null); toHome() }} />
  else if (step === 'setup') body = <PartySetup players={players} setPlayers={setPlayers} onBack={toHome} onNext={() => (preset ? start(preset, 'party') : setStep('theme'))} />
  else if (step === 'theme') body = <ThemePicker mode={mode} onStart={(t) => start(t)} onBack={() => setStep(mode === 'party' ? 'setup' : 'home')} />
  else if (step === 'loading') {
    body = (
      <div class="bt-loading">
        {err ? (
          <>
            <Icon name="warning" size={34} />
            <p>{err.message || 'Chargement impossible'}</p>
            <div class="bt-res-actions">
              <button class="bt-next" onClick={() => start(theme)}><Icon name="arrows-clockwise" size={18} />Réessayer</button>
              <button class="btn btn-gray" onClick={() => setStep(preset ? 'home' : 'theme')}>Retour</button>
            </div>
          </>
        ) : (
          <>
            <div class="bt-loading-disc"><Spinner size={40} /></div>
            <p>Préparation de la partie{label ? ` « ${label} »` : ''}…</p>
          </>
        )}
      </div>
    )
  } else if (step === 'play') {
    body = mode === 'party'
      ? <PartyGame key={gameKey} players={players.map((p, i) => ({ ...p, name: p.name.trim() || `Joueur ${i + 1}` }))} theme={label} pool={pool} clip={clip.current} onEnd={onEnd} onQuit={toHome} />
      : <Game key={gameKey} mode={mode} theme={label} pool={pool} clip={clip.current} onEnd={onEnd} onQuit={toHome} />
  } else if (step === 'end' && result) body = <Results result={result} onReplay={replay} onThemes={() => setStep(preset ? 'home' : 'theme')} onHome={toHome} />
  else if (step === 'daily') body = <Daily clip={clip.current} onQuit={toHome} />

  return <div class={`view bt bt-step-${step}`}>{body}</div>
}
