import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Spinner, Artwork } from '../../components/ui.jsx'
import { bt, saveBlindTest } from '../../lib/store.js'
import { playList } from '../../lib/player.js'
import * as deezer from '../../lib/sources/deezer.js'
import { debounce } from '../../lib/util.js'
import { toast } from '../../components/toast.js'
import { dailyTrack, todayKey, DAILY_STEPS, sameTrack } from './data.js'
import { Eq, TopBar, useTicker, Confetti, RevealActions } from './parts.jsx'
import { APP_NAME } from '../../config.js'

const MAX = DAILY_STEPS[DAILY_STEPS.length - 1]

export const dailyDone = () => (bt.value.games || []).find((g) => g.mode === 'daily' && g.theme === todayKey())

export function dailyStreak() {
  const days = new Set((bt.value.games || []).filter((g) => g.mode === 'daily' && g.correct > 0).map((g) => g.theme))
  let n = 0
  const d = new Date()
  if (!days.has(todayKey(d))) d.setDate(d.getDate() - 1)
  while (days.has(todayKey(d))) { n++; d.setDate(d.getDate() - 1) }
  return n
}

function untilTomorrow() {
  const now = new Date(), t = new Date(now)
  t.setHours(24, 0, 0, 0)
  const m = Math.round((t - now) / 60000)
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

function shareText(found, tries, grid) {
  const d = new Date()
  return `${APP_NAME} · Défi du jour ${d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}\n🔊${grid}\n${found ? `Trouvé en ${tries} essai${tries > 1 ? 's' : ''} !` : 'Pas trouvé cette fois…'}`
}

export function Daily({ clip, onQuit }) {
  const done = dailyDone()
  const [track, setTrack] = useState(done?.answer || null)
  const [err, setErr] = useState(null)
  const [tries, setTries] = useState([])
  const [playing, setPlaying] = useState(false)
  const [t, setT] = useState(0)
  const [q, setQ] = useState('')
  const [sugg, setSugg] = useState([])
  const [over, setOver] = useState(done ? { found: done.correct > 0, tries: done.tries, grid: done.grid, fresh: false } : null)
  const step = Math.min(tries.length, DAILY_STEPS.length - 1)
  const allowed = DAILY_STEPS[step]

  useEffect(() => {
    if (done) return
    let alive = true
    dailyTrack().then((tr) => { if (!alive) return; setTrack(tr); return clip.prepare(tr) }).catch((e) => alive && setErr(e))
    return () => { alive = false; clip.stop() }
  }, [])

  const search = useRef(debounce((v) => {
    if (v.trim().length < 2) { setSugg([]); return }
    deezer.searchTracks(v, 6).then(setSugg).catch(() => setSugg([]))
  }, 280)).current

  const play = () => {
    if (!track || over) return
    clip.unlock()
    setPlaying(true)
    setT(0)
    clip.start(track, { from: 0, until: allowed, onStop: () => setPlaying(false) })?.catch?.(() => setPlaying(false))
  }

  const end = (found, nt) => {
    clip.stop()
    setPlaying(false)
    const grid = nt.map((x) => (x.k === 'ok' ? '🟩' : x.k === 'wrong' ? '🟥' : '⬛')).join('') + '⬜'.repeat(Math.max(0, 6 - nt.length))
    saveBlindTest({ mode: 'daily', theme: todayKey(), score: found ? 7 - nt.length : 0, correct: found ? 1 : 0, total: 1, tries: nt.length, grid, answer: { id: track.id, title: track.title, artist: track.artist, artwork: track.artwork, albumId: track.albumId, artistId: track.artistId, src: track.src } })
    setOver({ found, tries: nt.length, grid, fresh: true })
  }

  const advance = (nt) => {
    setTries(nt)
    if (nt.length >= DAILY_STEPS.length) end(false, nt)
  }

  const guess = (s) => {
    const ok = sameTrack(s, track)
    const nt = [...tries, { k: ok ? 'ok' : 'wrong', label: `${s.title} — ${s.artist}` }]
    setQ(''); setSugg([])
    navigator.vibrate?.(ok ? 15 : [30, 40, 30])
    if (ok) { setTries(nt); end(true, nt) } else advance(nt)
  }

  const skip = () => advance([...tries, { k: 'skip', label: 'Passé' }])

  useTicker(playing, () => setT(clip.time), 50)

  const share = async () => {
    const text = shareText(over.found, over.tries, over.grid)
    try {
      if (navigator.share) await navigator.share({ text })
      else { await navigator.clipboard.writeText(text); toast('Résultat copié') }
    } catch {}
  }

  if (err) return <div class="bt-game"><TopBar onQuit={onQuit} /><div class="bt-msg"><Icon name="warning" size={30} /><p>{err.message || 'Défi indisponible'}</p><button class="btn btn-tinted" onClick={onQuit}>Retour</button></div></div>

  if (over) {
    return (
      <div class="bt-game daily-over">
        <TopBar onQuit={onQuit} center={<span class="bt-series"><Icon name="calendar-blank" size={15} />Défi du jour</span>} />
        {over.found && over.fresh && <Confetti />}
        <div class="bt-stage">
          <div class="bt-daily-art"><Artwork src={track?.artwork} /></div>
        </div>
        <div class={`bt-answer ${over.found ? 'ok' : 'ko'}`}>
          <div class="bt-headline">{over.found ? `Trouvé en ${over.tries} essai${over.tries > 1 ? 's' : ''} !` : 'Pas trouvé cette fois'}</div>
          <div class="bt-answer-title">{track?.title}</div>
          <div class="bt-answer-artist">{track?.artist}</div>
        </div>
        <div class="bt-grid-emoji" aria-label="Résultat">{over.grid}</div>
        <div class="bt-reveal">
          {track && <RevealActions track={track} onStop={() => clip.stop()} />}
          <button class="bt-next" onClick={share}><Icon name="share-network" size={18} />Partager mon résultat</button>
          <p class="bt-tip">Prochain défi dans {untilTomorrow()} · série de {dailyStreak()} jour{dailyStreak() > 1 ? 's' : ''}</p>
        </div>
      </div>
    )
  }

  return (
    <div class="bt-game daily">
      <TopBar onQuit={onQuit} center={<span class="bt-series"><Icon name="calendar-blank" size={15} />Défi du jour</span>} right={<span class="bt-round-n">{tries.length + 1}/6</span>} />
      <div class="bt-daily-hero">
        <button class={`bt-daily-play ${playing ? 'on' : ''}`} onClick={play} disabled={!track} aria-label="Écouter l’extrait">
          {!track ? <Spinner /> : <Icon name={playing ? 'waveform-fill' : 'play-fill'} size={40} />}
        </button>
        <Eq on={playing} n={13} />
        <div class="bt-daily-label">{track ? `Écoute ${allowed} seconde${allowed > 1 ? 's' : ''}` : 'Chargement du défi…'}</div>
      </div>

      <div class="bt-segbar" aria-hidden="true">
        {DAILY_STEPS.map((s, k) => {
          const prev = k ? DAILY_STEPS[k - 1] : 0
          return <i class={k <= step ? 'open' : ''} style={{ flexGrow: s - prev }} />
        })}
        <b style={{ width: `${(Math.min(t, allowed) / MAX) * 100}%` }} />
      </div>

      <div class="bt-tries">
        {Array.from({ length: 6 }, (_, k) => {
          const x = tries[k]
          return (
            <div class={`bt-try ${x ? x.k : k === tries.length ? 'cur' : ''}`}>
              {x ? <><Icon name={x.k === 'skip' ? 'skip-forward-fill' : 'x'} size={14} /><span class="ellipsis">{x.label}</span></> : <span />}
            </div>
          )
        })}
      </div>

      <div class="bt-daily-guess">
        <div class="bt-sugg-wrap">
          <input class="input bt-input" value={q} placeholder="Tape un titre ou un artiste…" onInput={(e) => { setQ(e.target.value); search(e.target.value) }} autocomplete="off" spellcheck={false} />
          {sugg.length > 0 && (
            <div class="bt-sugg">
              {sugg.map((s) => (
                <button onClick={() => guess(s)}>
                  <Artwork src={s.artwork} size={36} />
                  <span class="bt-sugg-txt"><span class="ellipsis">{s.title}</span><span class="ellipsis dim">{s.artist}</span></span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button class="btn btn-gray" onClick={skip}>{tries.length >= 5 ? 'Abandonner' : `Passer (+${DAILY_STEPS[step + 1] - allowed} s)`}</button>
      </div>
    </div>
  )
}
