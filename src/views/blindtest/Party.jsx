import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Spinner } from '../../components/ui.jsx'
import { pickRounds, makeChoices, mainArtist, speedPoints, ROUND_SECONDS, PLAYER_COLORS, PLAYER_KEYS } from './data.js'
import { Disc, Eq, Dots, Choices, RevealActions, Gain, TopBar, useTicker, useKeys } from './parts.jsx'

const ANSWER_SECONDS = 8

// ---------- Préparation des joueurs ----------
export function PartySetup({ players, setPlayers, onNext, onBack }) {
  const upd = (i, name) => setPlayers(players.map((p, j) => (j === i ? { ...p, name } : p)))
  const add = () => players.length < 4 && setPlayers([...players, { name: `Joueur ${players.length + 1}`, color: PLAYER_COLORS[players.length] }])
  const del = (i) => players.length > 2 && setPlayers(players.filter((_, j) => j !== i).map((p, j) => ({ ...p, color: PLAYER_COLORS[j] })))
  return (
    <div class="bt-setup">
      <button class="bt-back" onClick={onBack}><Icon name="caret-left-bold" size={18} />Modes</button>
      <h2 class="bt-h2">Qui joue ce soir ?</h2>
      <p class="bt-lead">De 2 à 4 joueurs sur cet écran. Chacun a son buzzer : le premier qui appuie répond.{matchMedia('(hover: hover)').matches ? ' Sur ordinateur, utilisez aussi les touches du clavier.' : ''}</p>
      <div class="bt-players">
        {players.map((p, i) => (
          <div class="bt-player" style={{ '--pc': p.color }}>
            <span class="bt-player-dot">{PLAYER_KEYS[i]}</span>
            <input class="input" value={p.name} maxLength={16} onInput={(e) => upd(i, e.target.value)} aria-label={`Prénom du joueur ${i + 1}`} />
            {players.length > 2 && <button class="icon-btn" onClick={() => del(i)} aria-label="Retirer ce joueur"><Icon name="x" size={18} /></button>}
          </div>
        ))}
        {players.length < 4 && <button class="bt-player-add" onClick={add}><Icon name="user-plus" size={20} />Ajouter un joueur</button>}
      </div>
      <button class="bt-next wide" onClick={onNext}>Choisir le thème<Icon name="arrow-right" size={18} /></button>
    </div>
  )
}

// ---------- Partie ----------
export function PartyGame({ players, theme, pool, clip, onEnd, onQuit }) {
  const rs = useRef(null)
  if (!rs.current) rs.current = pickRounds(pool, Math.min(10, pool.length))
  const total = rs.current.length
  const spares = useRef(pool.filter((t) => !rs.current.includes(t)))
  const [i, setI] = useState(0)
  const [phase, setPhase] = useState('prep') // prep | ready | listen | answer | reveal | error
  const [elapsed, setElapsed] = useState(0)
  const [choices, setChoices] = useState([])
  const [scores, setScores] = useState(() => players.map(() => 0))
  const [locked, setLocked] = useState([])
  const [buzzer, setBuzzer] = useState(null)
  const [answerLeft, setAnswerLeft] = useState(ANSWER_SECONDS)
  const [picked, setPicked] = useState(null)
  const [winner, setWinner] = useState(null)
  const [gain, setGain] = useState(null)
  const [results, setResults] = useState([])
  const [history, setHistory] = useState([])
  const buzzAt = useRef(0)
  const answerT0 = useRef(0)
  const track = rs.current[i]

  const prepare = async (idx) => {
    for (let k = 0; k < 4; k++) {
      const t = rs.current[idx]
      if (!t) return false
      try { await clip.prepare(t); return true } catch { const s = spares.current.shift(); if (!s) return false; rs.current[idx] = s }
    }
    return false
  }

  useEffect(() => {
    let alive = true
    prepare(0).then((ok) => alive && setPhase(ok ? 'ready' : 'error'))
    return () => { alive = false; clip.stop() }
  }, [])

  const begin = (idx) => {
    setI(idx)
    setChoices(makeChoices(rs.current[idx], pool))
    setLocked([]); setBuzzer(null); setPicked(null); setWinner(null); setGain(null); setElapsed(0)
    setPhase('listen')
    clip.start(rs.current[idx])?.catch?.(() => {})
    if (rs.current[idx + 1]) prepare(idx + 1)
  }

  const reveal = (w, g) => {
    setWinner(w)
    setPhase('reveal')
    setResults((r) => [...r, w != null ? 'ok' : 'ko'])
    setHistory((h) => [...h, { track, ok: w != null, gain: g || 0, by: w }])
    if (clip.a.paused && clip.time < ROUND_SECONDS - 1) clip.resume()
  }

  const buzz = (p) => {
    if (phase !== 'listen' || locked.includes(p)) return
    clip.pause()
    buzzAt.current = clip.time
    answerT0.current = Date.now()
    setBuzzer(p)
    setAnswerLeft(ANSWER_SECONDS)
    setPhase('answer')
    navigator.vibrate?.(25)
  }

  const answer = (c) => {
    if (phase !== 'answer') return
    const p = buzzer
    if (c && c.id === track.id) {
      const g = speedPoints(buzzAt.current)
      setScores((s) => s.map((v, j) => (j === p ? v + g : v)))
      setGain({ value: g, label: players[p].name })
      setPicked(c.id)
      reveal(p, g)
      navigator.vibrate?.(12)
    } else {
      const nl = [...locked, p]
      setLocked(nl)
      setBuzzer(null)
      navigator.vibrate?.([30, 40, 30])
      if (nl.length >= players.length) { setPicked(c?.id || 'timeout'); reveal(null) }
      else { setPhase('listen'); clip.resume() }
    }
  }

  const next = () => {
    if (phase !== 'reveal') return
    if (i + 1 >= total) {
      clip.stop()
      onEnd({ mode: 'party', theme, score: Math.max(...scores), correct: results.filter((r) => r === 'ok').length, total, players: players.map((p, j) => ({ ...p, score: scores[j] })), history })
      return
    }
    begin(i + 1)
  }

  useTicker(phase === 'listen' || phase === 'answer' || phase === 'reveal', () => {
    if (phase === 'listen') {
      const t = clip.time
      setElapsed(t)
      if (t >= ROUND_SECONDS - 0.3 || clip.a.ended) { setPicked('timeout'); reveal(null) }
    } else if (phase === 'answer') {
      const left = ANSWER_SECONDS - (Date.now() - answerT0.current) / 1000
      setAnswerLeft(left)
      if (left <= 0) answer(null)
    }
  })

  useKeys((e) => {
    const k = e.key.toUpperCase()
    if ((e.key === 'Enter' || e.key === ' ') && phase === 'ready') { e.preventDefault(); clip.unlock(); begin(0); return }
    if ((e.key === 'Enter' || e.key === ' ') && phase === 'reveal') { e.preventDefault(); next(); return }
    if (phase === 'listen') { const p = PLAYER_KEYS.indexOf(k); if (p >= 0 && p < players.length) buzz(p) }
    if (phase === 'answer' && /^[1-4]$/.test(e.key)) { const c = choices[+e.key - 1]; if (c) answer(c) }
  }, [phase, locked, buzzer, choices, i, scores])

  if (phase === 'error') {
    return <div class="bt-game"><TopBar onQuit={onQuit} /><div class="bt-msg"><Icon name="warning" size={30} /><p>Impossible de charger les extraits.</p><button class="btn btn-tinted" onClick={onQuit}>Retour</button></div></div>
  }

  const sameArtist = choices.length > 1 && choices.every((c) => mainArtist(c.artist) === mainArtist(choices[0].artist))
  const desktop = matchMedia('(hover: hover)').matches
  return (
    <div class={`bt-game party ${phase}`}>
      <TopBar onQuit={onQuit} center={<Dots results={results} total={total} index={i} />}
        right={<span class="bt-round-n">{Math.min(i + 1, total)}/{total}</span>} />

      <div class="bt-scoreboard">
        {players.map((p, j) => (
          <div class={`bt-sb ${winner === j ? 'win' : ''} ${locked.includes(j) && phase !== 'reveal' ? 'locked' : ''}`} style={{ '--pc': p.color }}>
            <i /><span class="ellipsis">{p.name}</span><b>{scores[j].toLocaleString('fr-FR')}</b>
          </div>
        ))}
      </div>

      <div class="bt-stage small">
        <Disc track={track} revealed={phase === 'reveal'} spinning={phase === 'listen'} elapsed={elapsed} color={phase === 'answer' ? players[buzzer]?.color : undefined} />
        {phase === 'reveal' && gain && <Gain value={gain.value} label={gain.label} />}
      </div>

      {phase === 'reveal' ? (
        <div class={`bt-answer ${winner != null ? 'ok' : 'ko'}`}>
          <div class="bt-headline">{winner != null ? `Point pour ${players[winner].name} !` : 'Personne n’a trouvé'}</div>
          <div class="bt-answer-title">{track.title}</div>
          <div class="bt-answer-artist">{track.artist}</div>
        </div>
      ) : phase === 'answer' ? (
        <div class="bt-qline" style={{ '--pc': players[buzzer].color }}>
          <span class="bt-turn">À toi, {players[buzzer].name} !</span>
          <span class="bt-answer-timer">{Math.max(0, Math.ceil(answerLeft))} s</span>
        </div>
      ) : (
        <div class="bt-qline"><Eq on={phase === 'listen'} /><span>{phase === 'ready' ? 'Tout le monde est prêt ?' : 'Buzzez dès que vous savez !'}</span></div>
      )}

      {phase === 'prep' && <div class="bt-center"><Spinner /></div>}
      {phase === 'ready' && <div class="bt-center"><button class="bt-start" onClick={() => { clip.unlock(); begin(0) }}><Icon name="play-fill" size={22} />C’est parti</button><p class="bt-tip">{theme} · {total} manches</p></div>}

      {phase === 'answer' && (
        <div class="bt-answer-sheet" style={{ '--pc': players[buzzer].color }}>
          <Choices choices={choices} answer={track} picked={null} onPick={answer} hideArtist={sameArtist} showKeys={desktop} accent={players[buzzer].color} />
        </div>
      )}

      {phase === 'reveal' && (
        <>
          <Choices choices={choices} answer={track} picked={picked} onPick={() => {}} hideArtist={sameArtist} />
          <div class="bt-reveal">
            <RevealActions track={track} onStop={() => clip.stop()} />
            <button class="bt-next" onClick={next}>{i + 1 >= total ? 'Classement final' : 'Manche suivante'}<Icon name="arrow-right" size={18} /></button>
          </div>
        </>
      )}

      {(phase === 'listen' || phase === 'answer') && (
        <div class={`bt-buzzers n${players.length}`}>
          {players.map((p, j) => (
            <button class={`bt-buzzer ${locked.includes(j) ? 'locked' : ''} ${buzzer === j ? 'active' : ''}`} style={{ '--pc': p.color }}
              disabled={phase !== 'listen' || locked.includes(j)} onPointerDown={(e) => { e.preventDefault(); buzz(j) }}>
              <span class="bt-buzzer-name ellipsis">{p.name}</span>
              {locked.includes(j) ? <Icon name="lock" size={22} /> : <span class="bt-buzzer-key">{desktop ? PLAYER_KEYS[j] : 'BUZZ'}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function Podium({ players }) {
  const sorted = [...players].sort((a, b) => b.score - a.score)
  return (
    <div class="bt-podium">
      {sorted.map((p, i) => (
        <div class={`bt-pod r${i}`} style={{ '--pc': p.color }}>
          <span class="bt-pod-rank">{i === 0 ? <Icon name="crown-fill" size={20} /> : i + 1}</span>
          <span class="bt-pod-name ellipsis">{p.name}</span>
          <b>{p.score.toLocaleString('fr-FR')}</b>
        </div>
      ))}
    </div>
  )
}
