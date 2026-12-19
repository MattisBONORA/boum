import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Spinner } from '../../components/ui.jsx'
import { pickRounds, makeChoices, fuzzy, mainArtist, hintOf, speedPoints, ROUND_SECONDS } from './data.js'
import { Disc, Eq, Dots, Choices, RevealActions, Gain, TopBar, useTicker, useKeys } from './parts.jsx'

// Moteur des modes Classique, Saisie libre et Mort subite
export function Game({ mode, theme, pool, clip, onEnd, onQuit }) {
  const sudden = mode === 'sudden'
  const typing = mode === 'typing'
  const rs = useRef(null)
  if (!rs.current) rs.current = pickRounds(pool, sudden ? pool.length : Math.min(10, pool.length))
  const total = rs.current.length
  const spares = useRef(null)
  if (!spares.current) spares.current = pool.filter((t) => !rs.current.includes(t))

  const [i, setI] = useState(0)
  const [phase, setPhase] = useState('prep') // prep | ready | play | reveal
  const [elapsed, setElapsed] = useState(0)
  const [choices, setChoices] = useState([])
  const [picked, setPicked] = useState(null) // id du choix | 'timeout' | 'skip'
  const [score, setScore] = useState(0)
  const [streak, setStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [results, setResults] = useState([])
  const [history, setHistory] = useState([])
  const [gain, setGain] = useState(null)
  const [found, setFound] = useState({ t: false, a: false })
  const [guess, setGuess] = useState('')
  const [shake, setShake] = useState(0)
  const [blocked, setBlocked] = useState(false)
  const lastOk = useRef(true)
  const input = useRef()
  const track = rs.current[i]

  // remplace un titre sans extrait par un titre de réserve
  const replace = (idx) => {
    const s = spares.current.shift()
    if (s) { rs.current[idx] = s; return true }
    return false
  }

  const prepare = async (idx) => {
    for (let tries = 0; tries < 4; tries++) {
      const t = rs.current[idx]
      if (!t) return false
      try { await clip.prepare(t); return true } catch { if (!replace(idx)) return false }
    }
    return false
  }

  useEffect(() => {
    let alive = true
    prepare(0).then((ok) => { if (!alive) return; if (ok) { setChoices(makeChoices(rs.current[0], pool)); setPhase('ready') } else setPhase('error') })
    return () => { alive = false; clip.stop() }
  }, [])

  const begin = (idx) => {
    const t = rs.current[idx]
    setI(idx)
    setChoices(makeChoices(t, pool))
    setPicked(null)
    setFound({ t: false, a: false })
    setGuess('')
    setGain(null)
    setElapsed(0)
    setPhase('play')
    setBlocked(false)
    const p = clip.start(t)
    p?.catch?.((e) => {
      if (e?.name === 'NotAllowedError') { setBlocked(true); return }
      if (replace(idx)) prepare(idx).then(() => begin(idx))
    })
    if (rs.current[idx + 1]) prepare(idx + 1)
    if (typing) setTimeout(() => input.current?.focus(), 60)
  }

  const finish = () => {
    clip.stop()
    const correct = results.filter((r) => r === 'ok').length
    onEnd({ mode, theme, score: sudden ? correct : score, points: score, correct, total: results.length, bestStreak, history })
  }

  const reveal = (kind, ok, g = 0, half = false) => {
    setPicked(kind)
    setPhase('reveal')
    lastOk.current = ok
    const ns = ok ? streak + 1 : 0
    setStreak(ns)
    setBestStreak((b) => Math.max(b, ns))
    setResults((r) => [...r, ok ? 'ok' : half ? 'half' : 'ko'])
    setHistory((h) => [...h, { track, ok, gain: g }])
    navigator.vibrate?.(ok ? 12 : [30, 40, 30])
  }

  const pick = (c) => {
    if (phase !== 'play') return
    const ok = c.id === track.id
    let g = 0
    if (ok) {
      const mult = 1 + Math.min(Math.max(streak, 0), 5) * 0.1
      g = Math.round(speedPoints(elapsed) * mult)
      setScore((s) => s + g)
      setGain({ value: g, label: streak >= 1 ? `Série x${streak + 1}` : '' })
    } else setGain(null)
    reveal(c.id, ok, g)
  }

  const timeout = () => {
    if (phase !== 'play') return
    if (typing) { reveal('timeout', found.t, 0, found.a); return }
    setGain(null)
    reveal('timeout', false)
  }

  const submit = (e) => {
    e?.preventDefault()
    if (phase !== 'play' || !guess.trim()) return
    const parts = [guess, ...guess.split(/\s+[-–—/|]\s+|\s+par\s+|\s+by\s+/i)].filter(Boolean)
    const tHit = !found.t && parts.some((p) => fuzzy(p, track.title))
    const aHit = !found.a && parts.some((p) => fuzzy(p, mainArtist(track.artist)) || fuzzy(p, track.artist))
    if (!tHit && !aHit) { setShake((s) => s + 1); navigator.vibrate?.(20); return }
    const sp = Math.max(0.15, 1 - elapsed / ROUND_SECONDS)
    const mult = 1 + Math.min(streak, 5) * 0.1
    let g = 0
    if (tHit) g += Math.round(600 * sp * mult)
    if (aHit) g += Math.round(400 * sp * mult)
    const nf = { t: found.t || tHit, a: found.a || aHit }
    setFound(nf)
    setScore((s) => s + g)
    setGain({ value: g, label: tHit && aHit ? 'Titre + artiste' : tHit ? 'Titre trouvé' : 'Artiste trouvé' })
    setGuess('')
    if (nf.t && nf.a) reveal('found', true, g)
  }

  const skip = () => { if (phase === 'play') reveal('skip', found.t, 0, found.a) }

  const next = () => {
    if (phase !== 'reveal') return
    if ((sudden && !lastOk.current) || i + 1 >= total) { finish(); return }
    begin(i + 1)
  }

  useTicker(phase === 'play', () => {
    const t = clip.time
    setElapsed(t)
    if (t >= ROUND_SECONDS - 0.3 || clip.a.ended) timeout()
  })

  useKeys((e) => {
    if ((e.key === 'Enter' || e.key === ' ') && phase === 'ready') { e.preventDefault(); clip.unlock(); begin(0) }
    else if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') && phase === 'reveal') { e.preventDefault(); next() }
    else if (!typing && phase === 'play' && /^[1-4]$/.test(e.key)) { const c = choices[+e.key - 1]; if (c) pick(c) }
  }, [phase, choices, i, elapsed, streak, found])

  if (phase === 'error') {
    return (
      <div class="bt-game">
        <TopBar onQuit={onQuit} />
        <div class="bt-msg"><Icon name="warning" size={30} /><p>Impossible de charger les extraits. Vérifie ta connexion et réessaie.</p><button class="btn btn-tinted" onClick={onQuit}>Retour</button></div>
      </div>
    )
  }

  const sameArtist = choices.length > 1 && choices.every((c) => mainArtist(c.artist) === mainArtist(choices[0].artist))
  const ok = picked != null && lastOk.current
  const headline = phase !== 'reveal' ? '' : ok ? (sudden ? 'Bien joué !' : 'Bravo !') : picked === 'timeout' ? 'Temps écoulé' : typing && found.a ? 'Presque !' : typing && picked === 'skip' ? 'Passé' : sudden ? 'Perdu !' : 'Raté !'
  const lastRound = (sudden && !lastOk.current) || i + 1 >= total

  return (
    <div class={`bt-game ${phase}`}>
      <TopBar onQuit={onQuit}
        center={sudden ? <span class="bt-series"><Icon name="fire-fill" size={16} />Série {results.filter((r) => r === 'ok').length}</span> : <Dots results={results} total={total} index={i} />}
        right={<div class="bt-score"><b>{score.toLocaleString('fr-FR')}</b><span>pts</span></div>} />

      <div class="bt-stage">
        <Disc track={track} revealed={phase === 'reveal'} spinning={phase === 'play'} elapsed={phase === 'play' ? elapsed : 0} />
        {phase === 'reveal' && gain && <Gain value={gain.value} label={gain.label} />}
        {phase === 'play' && gain && typing && <Gain value={gain.value} label={gain.label} />}
      </div>

      {phase === 'reveal' ? (
        <div class={`bt-answer ${ok ? 'ok' : 'ko'}`}>
          <div class="bt-headline">{headline}</div>
          <div class="bt-answer-title">{track.title}</div>
          <div class="bt-answer-artist">{track.artist}</div>
        </div>
      ) : (
        <div class="bt-qline">
          <Eq on={phase === 'play'} />
          <span>{phase === 'prep' ? 'Préparation…' : typing ? 'Tape le titre et l’artiste' : 'Quel est ce titre ?'}</span>
          {streak >= 2 && <span class="bt-streak"><Icon name="fire-fill" size={14} />x{streak}</span>}
        </div>
      )}

      {phase === 'prep' && <div class="bt-center"><Spinner /></div>}
      {phase === 'ready' && (
        <div class="bt-center">
          <button class="bt-start" onClick={() => { clip.unlock(); begin(0) }}><Icon name="play-fill" size={22} />C’est parti</button>
          <p class="bt-tip">{theme} · {sudden ? 'jusqu’à la première erreur' : `${total} manches`}</p>
        </div>
      )}
      {blocked && phase === 'play' && (
        <div class="bt-center"><button class="bt-start" onClick={() => { setBlocked(false); clip.resume() }}><Icon name="speaker-high" size={20} />Activer le son</button></div>
      )}

      {!typing && (phase === 'play' || phase === 'reveal') && (
        <Choices choices={choices} answer={track} picked={phase === 'reveal' ? picked : null} onPick={pick} hideArtist={sameArtist} showKeys={matchMedia('(hover: hover)').matches} />
      )}

      {typing && phase === 'play' && (
        <form class="bt-type" onSubmit={submit}>
          <div class="bt-found">
            <span class={found.t ? 'on' : ''}><Icon name={found.t ? 'check-circle-fill' : 'music-note'} size={15} />Titre</span>
            <span class={found.a ? 'on' : ''}><Icon name={found.a ? 'check-circle-fill' : 'microphone-stage'} size={15} />Artiste</span>
          </div>
          <div class="bt-type-row" key={shake} data-shake={shake ? 1 : 0}>
            <input ref={input} class="input bt-input" value={guess} onInput={(e) => setGuess(e.target.value)} placeholder="Titre, artiste… ou les deux" autocomplete="off" autocapitalize="off" spellcheck={false} enterkeyhint="send" />
            <button class="btn btn-fill" type="submit">Valider</button>
          </div>
          <div class="bt-type-foot">
            {elapsed > 15 && !found.t ? <span class="bt-hint">Indice : {hintOf(track.title)}</span> : <span class="dim2">Les fautes de frappe sont tolérées</span>}
            <button type="button" class="btn btn-plain btn-sm" onClick={skip}>Passer</button>
          </div>
        </form>
      )}

      {phase === 'reveal' && (
        <div class="bt-reveal">
          <RevealActions track={track} onStop={() => clip.stop()} />
          <button class="bt-next" onClick={next}>
            {lastRound ? 'Voir le résultat' : 'Manche suivante'}<Icon name="arrow-right" size={18} />
          </button>
        </div>
      )}
    </div>
  )
}
