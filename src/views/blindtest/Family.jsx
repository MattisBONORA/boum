import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Artwork, Spinner, hoverProps } from '../../components/ui.jsx'
import { createRoom, openRooms, watchRoom, watchPlayers, updateRoom, joinRoom, leaveRoom, answerRoom, myUid, isFamilyMember } from '../../lib/sync.js'
import { saveBlindTest, slim, likes, toggleLike } from '../../lib/store.js'
import { playNow } from '../../lib/player.js'
import { pickRounds, makeChoices } from './data.js'
import { Disc, Eq, Choices, TopBar, useTicker, Confetti } from './parts.jsx'

/*
  Blind test en famille, à distance : chacun joue sur son appareil.
  L'hôte crée un salon (code à 4 lettres) et pilote la partie : manche en cours, révélation, fin.
  Tout le monde entend le même extrait au même moment et répond sur son écran ; les scores
  s'affichent en direct. Points : de 1000 (réponse immédiate) à 100 (à la dernière seconde).
*/
export const ROUND_S = 20
const REVEAL_MS = 6000
const COLORS = ['#ff4d5e', '#3d9bff', '#30d39b', '#ffb340', '#c084fc', '#ff7ac6', '#5ee7ff', '#ff8a5c', '#9b87ff', '#8be04e', '#ffd24d', '#e05a9b', '#4dd0c4', '#b0b0b8', '#ff6b3d']
const fmt = (n) => (n || 0).toLocaleString('fr-FR')
const pointsFor = (s) => Math.round(100 + 900 * Math.max(0, 1 - s / ROUND_S))

// Prépare les manches côté hôte : 10 titres dont l'extrait marche, avec 4 choix chacun.
export async function buildRounds(pool, clip, n = 10) {
  const picked = pickRounds(pool, Math.min(pool.length, n + 6))
  const ok = []
  await Promise.all(picked.map(async (t) => { try { await clip.prepare(t); ok.push(t) } catch {} }))
  const rounds = picked.filter((t) => ok.includes(t)).slice(0, n)
  if (rounds.length < 3) throw new Error('Pas assez d’extraits disponibles pour ce thème.')
  return rounds.map((t) => ({ t: slim(t), choices: makeChoices(t, pool).map((c) => ({ id: c.id, title: c.title, artist: c.artist })) }))
}

// ---------- Sur l'accueil du blind test ----------
export function FamilyCard({ onCreate, onJoin }) {
  if (!isFamilyMember()) return null
  const rooms = openRooms.value
  return (
    <section class="bt-fam">
      <div class="bt-fam-head">
        <span class="bt-fam-ic"><Icon name="users" size={24} /></span>
        <span class="bt-fam-txt"><b>En famille, à distance</b><span>Chacun sur son téléphone, les mêmes extraits au même moment, les scores en direct.</span></span>
        <button class="bt-next" onClick={onCreate}><Icon name="plus" size={18} />Créer une partie</button>
      </div>
      {rooms.length > 0 && (
        <div class="bt-fam-rooms">
          {rooms.map((r) => (
            <div class="bt-fam-room">
              <span class="bt-fam-code">{r.code}</span>
              <span class="bt-fam-rtxt"><b class="ellipsis">{r.theme}</b><span class="dim small">{r.host === myUid() ? 'Ta partie' : `Lancée par ${r.hostName}`} · {r.status === 'lobby' ? 'en attente des joueurs' : `manche ${r.round + 1}/${r.rounds?.length || 10}`}</span></span>
              <button class="btn btn-white btn-sm" onClick={() => onJoin(r.code, r.host === myUid())}>{r.host === myUid() ? 'Revenir' : 'Rejoindre'}</button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

// ---------- La partie ----------
export function FamilyGame({ code, clip, onQuit, onJoin, pool }) {
  const [room, setRoom] = useState(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const newCode = useRef(null)
  const [players, setPlayers] = useState([])
  const [picked, setPicked] = useState(null)
  const [elapsed, setElapsed] = useState(0)
  const [gain, setGain] = useState(null)
  const t0 = useRef(0)
  const startedRound = useRef(-1)
  const saved = useRef(false)
  const me = myUid()
  const host = room?.host === me
  const r = room?.round ?? -1
  const round = room?.rounds?.[r]
  const listen = room?.status === 'play' && room?.phase === 'listen'

  useEffect(() => {
    let u1, u2, alive = true
    watchRoom(code, setRoom).then((u) => (alive ? (u1 = u) : u()))
    watchPlayers(code, setPlayers).then((u) => (alive ? (u2 = u) : u()))
    joinRoom(code).catch(() => {})
    return () => { alive = false; u1?.(); u2?.(); clip.stop() }
  }, [code])

  // Préchargement de tous les extraits dès l'arrivée dans le salon
  useEffect(() => {
    if (!room?.rounds) return
    room.rounds.forEach((x) => clip.prepare(x.t).catch(() => {}))
  }, [room?.rounds?.length])

  // Nouvelle manche : on lance l'extrait
  useEffect(() => {
    if (!listen || !round || startedRound.current === r) return
    startedRound.current = r
    setPicked(players.find((p) => p.uid === me)?.answers?.[r]?.id || null)
    setGain(null)
    setElapsed(0)
    t0.current = performance.now()
    clip.start(round.t, { from: 0, until: ROUND_S }).catch(() => {})
  }, [listen, r])

  useEffect(() => { if (room?.phase === 'reveal' || room?.status === 'end') clip.stop() }, [room?.phase, room?.status])
  useTicker(listen, () => setElapsed((performance.now() - t0.current) / 1000), 100)

  // L'hôte fait avancer la partie
  const answered = players.filter((p) => p.answers?.[r]).length
  useEffect(() => {
    if (!host || room?.status !== 'play') return
    let id
    if (room.phase === 'listen') {
      const all = players.length > 0 && answered >= players.length
      const left = ROUND_S * 1000 + 600 - (Date.now() - (room.at || Date.now()))
      id = setTimeout(() => updateRoom(code, { phase: 'reveal' }), all ? 900 : Math.max(0, left))
    } else if (room.phase === 'reveal') {
      id = setTimeout(() => {
        if (r + 1 < room.rounds.length) updateRoom(code, { round: r + 1, phase: 'listen', at: Date.now() })
        else updateRoom(code, { status: 'end', phase: 'end' })
      }, REVEAL_MS)
    }
    return () => clearTimeout(id)
  }, [host, room?.status, room?.phase, r, answered, players.length])

  const pick = (c) => {
    if (picked || !listen) return
    const s = (performance.now() - t0.current) / 1000
    const ok = c.id === round.t.id
    const pts = ok ? pointsFor(s) : 0
    setPicked(c.id)
    setGain(ok ? pts : 0)
    const mine = players.find((p) => p.uid === me)
    answerRoom(code, r, { id: c.id, ok, pts, s: Math.round(s * 10) / 10 }, (mine?.score || 0) + pts).catch(() => {})
  }

  // Un nouveau salon garde les scores précédents intacts. Seul l’hôte
  // publie le lien de revanche, chacun rejoint depuis ses résultats.
  const rematch = async () => {
    if (busy) return
    clip.unlock()
    if (room.rematch) return onJoin(room.rematch)
    if (!host) return
    setBusy(true)
    setError('')
    try {
      if (!newCode.current) {
        const tracks = pool?.length ? pool : room.rounds.map(x => x.t)
        const rounds = await buildRounds(tracks, clip, room.rounds.length)
        newCode.current = await createRoom({ theme: room.theme, rounds })
      }
      await updateRoom(code, { rematch: newCode.current })
      onJoin(newCode.current)
    } catch {
      setError('Impossible de préparer la revanche. Vérifie ta connexion et réessaie.')
      setBusy(false)
    }
  }

  const quit = () => {
    clip.stop()
    if (host && room?.status !== 'end') updateRoom(code, { status: 'end', phase: 'end', closed: true }).catch(() => {})
    else if (room?.status === 'lobby') leaveRoom(code)
    onQuit()
  }

  const colorOf = (uid) => COLORS[Math.max(0, [...players].sort((a, b) => (a.at || 0) - (b.at || 0)).findIndex((p) => p.uid === uid)) % COLORS.length]
  const ranked = [...players].sort((a, b) => (b.score || 0) - (a.score || 0))

  // Fin de partie : on garde la partie dans l'historique du blind test
  useEffect(() => {
    if (room?.status !== 'end' || room?.closed || saved.current || !room?.rounds) return
    const mine = players.find((p) => p.uid === me)
    if (!mine) return
    saved.current = true
    const ans = Object.values(mine.answers || {})
    saveBlindTest({ mode: 'family', theme: room.theme, score: mine.score || 0, correct: ans.filter((a) => a.ok).length, total: room.rounds.length, players: ranked.map((p) => ({ name: p.name, score: p.score || 0 })) })
  }, [room?.status, players])

  if (room === undefined) return <div class="bt-loading"><div class="bt-loading-disc"><Spinner size={40} /></div><p>Connexion au salon {code}…</p></div>
  if (room === null || (room.closed && room.status === 'end')) return (
    <div class="bt-loading">
      <Icon name="warning" size={34} />
      <p>{room === null ? 'Ce salon n’existe plus.' : 'L’hôte a arrêté la partie.'}</p>
      <button class="bt-next" onClick={onQuit}>Retour</button>
    </div>
  )

  const Scores = ({ big }) => (
    <div class={`bt-fam-scores ${big ? 'big' : ''}`}>
      {ranked.map((p, i) => {
        const a = p.answers?.[r]
        return (
          <div class={`bt-fam-score ${p.uid === me ? 'me' : ''}`} style={{ '--pc': colorOf(p.uid) }}>
            <span class="bt-fam-rank">{i + 1}</span>
            <span class="bt-fam-av">{(p.name || '?').slice(0, 1).toUpperCase()}</span>
            <span class="bt-fam-pname ellipsis">{p.name}</span>
            {room.status === 'play' && (room.phase === 'reveal'
              ? <span class={`bt-fam-ans ${a?.ok ? 'ok' : 'ko'}`}>{a ? (a.ok ? `+${a.pts}` : '✗') : '—'}</span>
              : <span class="bt-fam-ans">{a ? <Icon name="check" size={14} /> : <span class="bt-fam-wait" />}</span>)}
            <b>{fmt(p.score)}</b>
          </div>
        )
      })}
    </div>
  )

  // Salon d'attente
  if (room.status === 'lobby') return (
    <div class="bt-fam-lobby">
      <TopBar onQuit={quit} center={<span>Blind test en famille</span>} />
      <div class="bt-fam-k">Code du salon</div>
      <div class="bt-fam-bigcode">{code}</div>
      <p class="bt-lead">{room.theme} · {room.rounds.length} manches de {ROUND_S} s</p>
      <p class="dim">La famille voit la partie dans Blind test → « Rejoindre ».</p>
      <h3 class="bt-h3">{players.length} joueur{players.length > 1 ? 's' : ''} dans le salon</h3>
      <div class="bt-fam-players">
        {players.map((p) => <span class="bt-fam-chip" style={{ '--pc': colorOf(p.uid) }}><span class="bt-fam-av">{(p.name || '?').slice(0, 1).toUpperCase()}</span>{p.name}{p.uid === room.host && <Icon name="crown-fill" size={14} />}</span>)}
      </div>
      {host
        ? <button class="bt-next wide" onClick={() => updateRoom(code, { status: 'play', round: 0, phase: 'listen', at: Date.now() })}><Icon name="play-fill" size={18} />Lancer la partie</button>
        : <p class="bt-fam-waiting"><Eq on n={5} />En attente du lancement par {room.hostName}…</p>}
    </div>
  )

  // Fin
  if (room.status === 'end') {
    const mine = players.find((p) => p.uid === me)
    return (
      <div class="bt-results">
        {ranked[0]?.uid === me && <Confetti />}
        <div class="bt-res-card">
          <div class="bt-res-k">En famille · {room.theme}</div>
          <div class="bt-res-verdict">{ranked[0]?.uid === me ? 'Tu as gagné !' : `${ranked[0]?.name || '?'} gagne !`}</div>
          <Scores big />
          {mine && <div class="bt-res-stats"><span><b>{Object.values(mine.answers || {}).filter((a) => a.ok).length}</b>/{room.rounds.length} trouvés</span></div>}
          {!host && !room.rematch && <p>Reste ici pour rejoindre la revanche dès que l’hôte la propose.</p>}
          {error && <p role="alert">{error}</p>}
          <div class="bt-res-actions">
            {(host || room.rematch) && <button class="bt-next" disabled={busy} onClick={rematch}>{busy ? 'Préparation…' : room.rematch ? 'Rejoindre la revanche' : 'Revanche'}</button>}
            <button class="btn btn-gray" disabled={busy} onClick={onQuit}>Terminer</button>
          </div>
        </div>
        <section class="bt-section">
          <div class="bt-section-head"><h2>Les titres de la partie</h2></div>
          <div class="bt-hist">
            {room.rounds.map((x, i) => {
              const ok = mine?.answers?.[i]?.ok
              const liked = !!likes.value[x.t.id]
              return (
                <div class="bt-hist-row" {...hoverProps(x.t)} onClick={() => playNow(x.t)} role="button">
                  <Artwork src={x.t.artwork} size={46} />
                  <span class="bt-hist-txt"><span class="ellipsis">{x.t.title}</span><span class="ellipsis dim">{x.t.artist}</span></span>
                  <Icon name={ok ? 'check-circle-fill' : 'x-circle-fill'} size={20} class={ok ? 'bt-ok' : 'bt-ko'} />
                  <button class={`icon-btn ${liked ? 'active' : ''}`} onClick={(e) => { e.stopPropagation(); toggleLike(x.t) }} aria-label="J’aime"><Icon name={liked ? 'heart-fill' : 'heart'} size={20} /></button>
                </div>
              )
            })}
          </div>
        </section>
      </div>
    )
  }

  // Manche en cours ou révélation
  const reveal = room.phase === 'reveal'
  const showPick = reveal ? (players.find((p) => p.uid === me)?.answers?.[r]?.id || picked || '') : picked
  return (
    <div class="bt-game bt-fam-game">
      <TopBar onQuit={quit} center={<span>Manche {r + 1}/{room.rounds.length}</span>} right={<span class="bt-fam-code sm">{code}</span>} />
      <div class="bt-fam-stage">
        <div class="bt-fam-left">
          <Disc track={round.t} revealed={reveal} spinning={listen} elapsed={elapsed} total={ROUND_S} />
          {reveal && <div class="bt-fam-answer"><b>{round.t.title}</b><span>{round.t.artist}</span></div>}
          {!reveal && gain != null && <div class={`bt-fam-gain ${gain ? 'ok' : 'ko'}`}>{gain ? `+${gain}` : 'Raté'}</div>}
          <Choices hideArtist={!reveal && (startedRound.current !== r || elapsed < 6)} choices={round.choices} answer={round.t} picked={reveal ? showPick || '__none__' : showPick} onPick={pick} disabled={!listen || !!picked} />
          {!reveal && <p class="dim small center">{answered}/{players.length} ont répondu</p>}
        </div>
        <Scores />
      </div>
    </div>
  )
}
