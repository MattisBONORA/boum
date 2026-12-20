import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { render } from 'preact'
import { signal } from '@preact/signals'
import { Icon, IconBtn, Artwork, Bars } from './ui.jsx'
import { openTrackMenu, reportBad, menu } from './menus.jsx'
import {
  current, playing, pos, dur, loading, mode, modeLabel, shuffleOn, repeat, volume, nowOpen, upNext, queue, qi, nextAd,
  heardNow,
  toggle, playNow, next, prev, seek, setVolume, toggleShuffle, cycleRepeat, jumpTo, removeFromQueue, clearUpNext, moveInQueue,
  waiting, readiness, curGaps, curVideo, readyAhead, excerptOnly, sleepAt, setSleep, prepOn, setPrepAds, prepCount, setPrepCount, PREP_CHOICES, prepLabel } from '../lib/player.js'
import { musicTime, videoTime } from '../lib/sources/segments.js'
import { likes, toggleLike, settings, setSetting, plays, tracks } from '../lib/store.js'
import { ytSlot, ytNeedsTap, ytVisible, ytAd, quotaOutNow, resetHour } from '../lib/youtube.js'
import { getLyrics } from '../lib/sources/lyrics.js'
import { fmtTime, isMobile } from '../lib/util.js'
import { go } from '../lib/router.js'
import { toast } from './toast.js'

export const panel = signal(null) // 'lyrics' | 'queue' | null (dans le lecteur plein écran)
export const sidePanel = signal(null) // ordinateur : 'queue' | 'lyrics' | null (panneau latéral)

// ---------- Barre de progression ----------
export function Scrub({ thin, class: cls = '' }) {
  const ref = useRef()
  const [drag, setDrag] = useState(null)
  const d = dur.value || 0
  const v = drag ?? pos.value
  const pct = d ? Math.min(100, (v / d) * 100) : 0
  const at = (e) => {
    const r = ref.current.getBoundingClientRect()
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d
  }
  return (
    <div ref={ref} class={`scrub ${thin ? 'thin' : ''} ${drag != null ? 'drag' : ''} ${cls}`}
      onPointerDown={(e) => { if (!d) return; e.currentTarget.setPointerCapture(e.pointerId); setDrag(at(e)) }}
      onPointerMove={(e) => drag != null && setDrag(at(e))}
      onPointerUp={(e) => { if (drag != null) { seek(at(e)); setDrag(null) } }}
      onPointerCancel={() => setDrag(null)}
      role="slider" aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(d)} aria-valuenow={Math.round(v)}>
      <div class="scrub-track"><div class="scrub-fill" style={{ width: pct + '%' }} /></div>
    </div>
  )
}

function Volume() {
  return (
    <div class="tb-vol">
      <Icon name="speaker-low" size={16} />
      <input type="range" class="range" min="0" max="1" step="0.01" value={volume.value}
        style={{ '--p': volume.value * 100 + '%' }} onInput={(e) => setVolume(+e.target.value)} aria-label="Volume" />
      <Icon name="speaker-high" size={16} />
    </div>
  )
}

function ModePill() {
  if (waiting.value) return <span class="mode-pill wait" title="Sa pub éventuelle passe en coulisses ; la musique d’avant continue en attendant (8 s au plus).">Prêt dans un instant…</span>
  if (!mode.value) return null
  if (mode.value === 'preview' && current.value && readiness(current.value) === 'noquota') {
    return <span class="mode-pill quota" title={`Recherches YouTube épuisées pour aujourd’hui : ce titre jamais écouté joue en extrait. Il passera en entier après ${resetHour()}.`}>Extrait · en entier après {resetHour()}</span>
  }
  if (mode.value === 'preview') return <span class="mode-pill excerpt" title="Ce titre joue en extrait de 30 s (pas de version complète trouvée)">Extrait 30 s</span>
  const full = mode.value !== 'preview'
  return <span class={`mode-pill ${full ? 'full' : ''}`}>{modeLabel.value}</span>
}

// Si tu passes au titre suivant maintenant, y aura-t-il une pub ?
const NX_LABEL = { ok: 'Suivant sans pub', prep: 'Suivant en préparation…', risk: 'Suivant : pub possible' }
const NX_TIP = {
  ok: 'Le titre suivant démarrera tout de suite, sans pub.',
  prep: 'Le titre suivant se prépare en coulisses (sa pub éventuelle passe sans le son). Encore quelques secondes.',
  risk: 'Le titre suivant n’est pas encore prêt : si tu passes maintenant, une pub peut tomber (cachée par l’extrait).'
}
const nxCls = () => (nextAd.value ? ' nx nx-' + nextAd.value : '')
// Badge « +3 » : autant de titres d'affilée prêts sans pub.
const nxBadge = () => (readyAhead.value > 0 ? '+' + readyAhead.value : null)
const nxTip = () => {
  const n = readyAhead.value
  if (n > 1) return `Suivant · ${n} titres prêts d’avance : tu peux passer ${n} fois sans pub.`
  return nextAd.value ? 'Suivant · ' + NX_TIP[nextAd.value] : undefined
}

// Minuteur de sommeil : la musique s'arrête toute seule.
function SleepBtn() {
  const [, tick] = useState(0)
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 20000); return () => clearInterval(i) }, [])
  const s = sleepAt.value
  const left = s > 0 ? Math.max(1, Math.round((s - Date.now()) / 60e3)) : 0
  const open = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    menu.value = {
      x: r.left, y: r.top, head: { title: 'Minuteur de sommeil', sub: s ? (s === -1 ? 'À la fin du titre' : `Arrêt dans ${left} min`) : 'La musique s’arrête toute seule' },
      items: [
        ...[15, 30, 45, 60, 90].map((m) => ({ icon: 'moon', label: `Dans ${m} min`, run: () => setSleep(m) })),
        { icon: 'moon-stars', label: 'À la fin du titre', run: () => setSleep('end') },
        s ? { icon: 'x', label: 'Annuler le minuteur', run: () => setSleep(0) } : null
      ].filter(Boolean)
    }
  }
  return <IconBtn icon={s ? 'moon-stars' : 'moon'} size={22} label="Minuteur de sommeil" active={!!s} badge={s > 0 ? left + '’' : s === -1 ? 'fin' : null} onClick={open} />
}

// Touche la pastille : choisis combien de titres sont préparés à l'avance (avant / après le titre en cours).
export function openPrepMenu(e) {
  const cur = prepCount()
  menu.value = {
    x: e?.clientX ?? innerWidth / 2, y: e?.clientY ?? innerHeight / 2,
    head: { title: 'Titres préparés à l’avance', sub: 'Leur pub passe en coulisses' },
    items: PREP_CHOICES.map((n) => ({
      icon: n === cur ? 'check' : n ? 'lightning' : 'x',
      label: n ? prepLabel(n) : 'Coupée · seul le titre en cours',
      run: () => { setPrepCount(n); toast(n ? `Préparation : ${prepLabel(n)}` : 'Préparation coupée') }
    }))
  }
}
function NextAdPill() {
  if (!prepOn()) return <button class="nx-pill nx-off" onClick={openPrepMenu} title="Choisir combien de titres préparer à l’avance"><i />Préparation coupée</button>
  return <span class="nx-wrap" role="button" title="Choisir combien de titres préparer à l’avance" onClick={openPrepMenu}><NextAdPill0 /></span>
}
function NextAdPill0() {
  if (waiting.value) return <span class="nx-pill nx-prep" title="Le titre se prépare : sa pub éventuelle passe en coulisses. La musique d’avant continue en attendant (8 s au plus)."><i />Prêt dans un instant…</span>
  const s = nextAd.value
  if (!s) return null
  const n = readyAhead.value
  const label = n > 1 ? `+${n} titres prêts, sans pub` : NX_LABEL[s]
  return <span class={`nx-pill nx-${s}`} title={nxTip() || NX_TIP[s]}><i />{label}</span>
}

function PlayBtn({ size = 28, cls = '' }) {
  return (
    <button class={`icon-btn play-btn ${cls}`} onClick={toggle} aria-label={playing.value ? 'Pause' : 'Lecture'} disabled={!current.value}>
      {(loading.value && playing.value) || waiting.value ? <div class="spinner" style={{ width: size * 0.8, height: size * 0.8 }} /> : <Icon name={playing.value ? 'pause-fill' : 'play-fill'} size={size} />}
    </button>
  )
}

// ---------- Ordinateur : barre de lecture en haut ----------
export function TopBar() {
  const t = current.value
  return (
    <header class="topbar">
      <div class="tb-controls">
        <IconBtn icon="shuffle" size={18} label="Aléatoire" active={shuffleOn.value} onClick={toggleShuffle} />
        <IconBtn icon="skip-back-fill" size={22} label="Précédent" onClick={prev} disabled={!t} />
        <PlayBtn size={30} cls="big" />
        <IconBtn icon="skip-forward-fill" size={22} label="Suivant" tip={nxTip()} class={nxCls()} badge={nxBadge()} onClick={() => next()} disabled={!t} />
        <IconBtn icon={repeat.value === 'one' ? 'repeat-once' : 'repeat'} size={18} label="Répéter" active={repeat.value !== 'off'} onClick={cycleRepeat} />
      </div>
      <div class="tb-lcd">
        {t ? (
          <>
            <div onClick={() => (nowOpen.value = true)}><Artwork src={t.artwork} /></div>
            <div class="tb-lcd-mid" onClick={() => (nowOpen.value = true)}>
              <div class="tb-lcd-title ellipsis">{t.title}{t.explicit && <span class="explicit">E</span>}</div>
              <div class="tb-lcd-sub ellipsis">{t.artist}{t.album ? ' — ' + t.album : ''} <ModePill /></div>
            </div>
            <div class="tb-progress"><Scrub thin /></div>
          </>
        ) : (
          <div class="tb-lcd-mid"><div class="tb-lcd-empty"><Icon name="music-notes" size={18} /> Choisis un titre pour commencer</div></div>
        )}
      </div>
      <div class="tb-right">
        <Volume />
        {pipSupported() && <IconBtn icon="picture-in-picture" size={20} label="Mini-lecteur flottant" tip="Mini-lecteur flottant, toujours visible" onClick={openMiniPlayer} />}
        <IconBtn icon="quotes" size={20} label="Paroles" active={sidePanel.value === 'lyrics'} onClick={() => (sidePanel.value = sidePanel.value === 'lyrics' ? null : 'lyrics')} />
        <IconBtn icon="list" size={20} label="File d’attente" active={sidePanel.value === 'queue'} onClick={() => (sidePanel.value = sidePanel.value === 'queue' ? null : 'queue')} />
      </div>
    </header>
  )
}

export function SidePanel() {
  const p = sidePanel.value
  if (!p) return null
  return (
    <aside class="side-panel">
      <div class="side-panel-head">
        <h3>{p === 'queue' ? 'À suivre' : 'Paroles'}</h3>
        <IconBtn icon="x-bold" size={16} label="Fermer" onClick={() => (sidePanel.value = null)} />
      </div>
      <div class="side-panel-body">{p === 'queue' ? <Queue /> : <Lyrics compact />}</div>
    </aside>
  )
}

// ---------- Mobile : mini-lecteur ----------
export function MiniPlayer() {
  const t = current.value
  if (!t) return null
  const pct = dur.value ? (pos.value / dur.value) * 100 : 0
  return (
    <div class="mini" onClick={() => (nowOpen.value = true)}>
      <Artwork src={t.artwork} />
      <div class="mini-txt">
        <div class="mini-title ellipsis">{mode.value === 'preview' && <span class="x30">30 s</span>}{t.title}</div>
        <div class="mini-sub ellipsis">{t.artist}</div>
      </div>
      <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex' }}>
        <PlayBtn size={26} />
        <IconBtn icon="skip-forward-fill" size={24} label="Suivant" tip={nxTip()} class={nxCls()} badge={nxBadge()} onClick={() => next()} />
      </div>
      <div class="mini-prog"><i style={{ width: pct + '%' }} /></div>
    </div>
  )
}

// ---------- Paroles ----------
// Décalage réglé à la main (bouton « Recaler »), par vidéo (ou par titre hors YouTube), synchronisé.
const lyricsKey = (t) => (curVideo.value ? 'v:' + curVideo.value : t?.id)
function saveOffset(t, o) {
  const all = { ...(settings.value.lyricsOffsets || {}) }
  if (Math.abs(o) < 0.15) delete all[lyricsKey(t)]
  else all[lyricsKey(t)] = +o.toFixed(2)
  setSetting('lyricsOffsets', all)
}

// ---------- Karaoké : paroles en grand, plein écran ----------
export const karaoke = signal(false)
function openKaraoke() {
  karaoke.value = true
  try { document.documentElement.requestFullscreen?.() } catch {}
}
function closeKaraoke() {
  karaoke.value = false
  try { if (document.fullscreenElement) document.exitFullscreen() } catch {}
}
export function Karaoke() {
  const t = current.value
  const [data, setData] = useState(undefined)
  useEffect(() => {
    if (!t) return
    let alive = true
    setData(undefined)
    getLyrics(t).then((d) => alive && setData(d))
    return () => { alive = false }
  }, [t?.id])
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') closeKaraoke() }
    const fs = () => { if (!document.fullscreenElement && karaoke.value) karaoke.value = false }
    addEventListener('keydown', k)
    document.addEventListener('fullscreenchange', fs)
    return () => { removeEventListener('keydown', k); document.removeEventListener('fullscreenchange', fs) }
  }, [])
  if (!karaoke.value || !t) return null
  const lines = data?.synced
  const off = (settings.value.lyricsOffsets || {})[lyricsKey(t)] || 0
  const p = musicTime(curGaps.value, pos.value) - off + 0.25
  let idx = -1
  if (lines) for (let i = 0; i < lines.length; i++) { if (lines[i].t <= p) idx = i; else break }
  // Progression dans la ligne en cours (barre sous la ligne)
  const cur = lines?.[idx], nxt = lines?.[idx + 1]
  const prog = cur && nxt ? Math.min(1, Math.max(0, (p - cur.t) / Math.max(0.5, nxt.t - cur.t))) : 0
  return (
    <div class="karaoke">
      <div class="karaoke-bg" style={{ backgroundImage: `url("${t.artwork}")` }} />
      <button class="karaoke-close" onClick={closeKaraoke} aria-label="Fermer"><Icon name="x-bold" size={18} /></button>
      <div class="karaoke-head"><Artwork src={t.artwork} size={52} /><div><b>{t.title}</b><span>{t.artist}</span></div></div>
      {!lines ? (
        <div class="karaoke-msg">{data === undefined ? 'Chargement des paroles…' : 'Pas de paroles synchronisées pour ce titre'}</div>
      ) : (
        <div class="karaoke-lines">
          <p class="k-prev">{lines[idx - 1]?.text || ''}</p>
          <p class="k-cur" key={idx}>{idx < 0 ? '♪' : cur.text || '♪'}<i style={{ width: prog * 100 + '%' }} /></p>
          <p class="k-next">{nxt?.text || ''}</p>
          <p class="k-next2">{lines[idx + 2]?.text || ''}</p>
        </div>
      )}
      <div class="karaoke-ctl">
        <IconBtn icon="skip-back-fill" size={26} label="Précédent" onClick={prev} />
        <button class="np-play" onClick={toggle} aria-label={playing.value ? 'Pause' : 'Lecture'}><Icon name={playing.value ? 'pause-fill' : 'play-fill'} size={36} /></button>
        <IconBtn icon="skip-forward-fill" size={26} label="Suivant" onClick={() => next()} />
      </div>
    </div>
  )
}

// ---------- Mini-lecteur flottant (ordinateur, Chrome/Edge) ----------
// Une petite fenêtre toujours au-dessus des autres : titre, pochette, lecture/pause, suivant.
export const pipSupported = () => typeof window !== 'undefined' && 'documentPictureInPicture' in window
let pipWin = null
export async function openMiniPlayer() {
  if (!pipSupported()) { toast('Le mini-lecteur flottant marche dans Chrome ou Edge sur ordinateur'); return }
  if (pipWin && !pipWin.closed) { pipWin.focus(); return }
  try {
    pipWin = await window.documentPictureInPicture.requestWindow({ width: 340, height: 132 })
  } catch { return }
  for (const n of document.querySelectorAll('link[rel="stylesheet"], style')) pipWin.document.head.appendChild(n.cloneNode(true))
  pipWin.document.documentElement.style.cssText = document.documentElement.style.cssText
  pipWin.document.body.className = 'pip-body'
  const root = pipWin.document.createElement('div')
  pipWin.document.body.appendChild(root)
  render(<MiniPip />, root)
  pipWin.addEventListener('pagehide', () => { render(null, root); pipWin = null })
}
function MiniPip() {
  const t = current.value
  const pct = dur.value ? (pos.value / dur.value) * 100 : 0
  if (!t) return <div class="pip"><span class="dim">Rien en cours</span></div>
  return (
    <div class="pip">
      <Artwork src={t.artwork} size={84} />
      <div class="pip-main">
        <div class="pip-title ellipsis">{t.title}</div>
        <div class="pip-sub ellipsis">{t.artist}</div>
        <div class="pip-ctl">
          <IconBtn icon="skip-back-fill" size={20} label="Précédent" onClick={prev} />
          <button class="pip-play" onClick={toggle} aria-label={playing.value ? 'Pause' : 'Lecture'}><Icon name={playing.value ? 'pause-fill' : 'play-fill'} size={24} /></button>
          <IconBtn icon="skip-forward-fill" size={20} label="Suivant" onClick={() => next()} badge={nxBadge()} />
        </div>
        <div class="pip-prog"><i style={{ width: pct + '%' }} /></div>
      </div>
    </div>
  )
}

function Lyrics({ compact }) {
  const t = current.value
  const [data, setData] = useState(undefined)
  const [fix, setFix] = useState(false)
  const box = useRef()
  const userScroll = useRef(0)
  useEffect(() => {
    if (!t) return
    let alive = true
    setData(undefined)
    getLyrics(t).then((d) => alive && setData(d))
    return () => { alive = false }
  }, [t?.id])
  const lines = data?.synced
  const g = curGaps.value
  const off = (settings.value.lyricsOffsets || {})[lyricsKey(t)] || 0
  // Temps de la chanson : sans les passages parlés du clip, et avec le décalage réglé à la main.
  const song = musicTime(g, pos.value)
  const p = song - off + 0.25
  let idx = -1
  if (lines) for (let i = 0; i < lines.length; i++) { if (lines[i].t <= p) idx = i; else break }
  useEffect(() => {
    if (idx < 0 || !box.current || Date.now() - userScroll.current < 3500) return
    const el = box.current.querySelector(`[data-i="${idx}"]`)
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [idx])
  if (!t) return null
  if (data === undefined) return <div class="lyrics-msg"><div class="spinner" style={{ width: 24, height: 24 }} /></div>
  if (!data || (!data.synced && !data.plain)) return <div class="lyrics-msg">{data?.instrumental ? 'Instrumental ♪' : 'Paroles indisponibles pour ce titre'}</div>
  if (!lines) return <div class={`lyrics plain ${compact ? 'compact' : ''}`}>{data.plain.split('\n').map((l) => <p>{l || '\u00a0'}</p>)}</div>
  const tap = (l) => {
    userScroll.current = 0
    if (fix) {
      // La ligne que tu entends maintenant commence ici : on en déduit le décalage.
      saveOffset(t, song - l.t)
      setFix(false)
      toast('Paroles recalées', { icon: 'check-circle-fill' })
    } else seek(videoTime(g, l.t + off))
  }
  return (
    <div class={`lyrics ${compact ? 'compact' : ''} ${fix ? 'fixing' : ''}`} ref={box} onWheel={() => (userScroll.current = Date.now())} onTouchMove={() => (userScroll.current = Date.now())}>
      <div class="lyrics-tools">
        {fix ? (
          <>
            <span class="lyrics-hint">Touche la ligne que tu entends</span>
            <button class="chip" onClick={() => setFix(false)}>Annuler</button>
          </>
        ) : (
          <>
            <button class="chip" onClick={() => openKaraoke()} title="Paroles en grand, pour chanter"><Icon name="microphone" size={15} />Karaoké</button>
            <button class="chip" onClick={() => setFix(true)} title="Les paroles sont en avance ou en retard ? Touche ensuite la ligne que tu entends."><Icon name="clock-clockwise" size={15} />Recaler</button>
            {off !== 0 && <button class="chip on" onClick={() => saveOffset(t, 0)} title="Revenir au calage d’origine">{(off > 0 ? '+' : '') + off.toFixed(1).replace('.', ',')} s<Icon name="x" size={13} /></button>}
          </>
        )}
      </div>
      <div class="lyrics-pad" />
      {lines.map((l, i) => (
        <p data-i={i} class={i === idx ? 'on' : i < idx ? 'past' : ''} onClick={() => tap(l)}>
          {l.text || '♪'}
        </p>
      ))}
      <div class="lyrics-pad" />
      <div class="lyrics-credit">Paroles : LRCLIB{g.length ? ' · Passages sans musique du clip : SponsorBlock' : ''}</div>
    </div>
  )
}

// ---------- File d'attente ----------
const QDOT_TIP = { ok: 'Prêt : démarrera tout de suite, sans pub', prep: 'En préparation (sa pub éventuelle passe en coulisses)' }
function QDot({ t }) {
  const r = readiness(t)
  if (r === 'noquota') return <i class="q-dot nx-off" title={`Pas encore de vidéo : recherches YouTube épuisées, ce titre jouera en extrait jusqu’à ${resetHour()}`} />
  if (r !== 'ok' && r !== 'prep') return null
  return <i class={`q-dot nx-${r}`} title={QDOT_TIP[r]} />
}

function QuotaNote() {
  if (!quotaOutNow()) return null
  return (
    <div class="quota-note">
      <Icon name="info" size={16} />
      <span>Recherches YouTube épuisées pour aujourd’hui : les titres jamais écoutés (pastille grise) jouent en extrait jusqu’à {resetHour()}. Ceux déjà trouvés jouent en entier.</span>
    </div>
  )
}

// Glisser la poignée pour changer l'ordre de « À suivre » (souris ou doigt).
function useQueueDrag(base, n) {
  const [d, setD] = useState(null)
  const ref = useRef(null)
  ref.current = d
  const end = (apply) => {
    const s = ref.current
    ref.current = null
    setD(null)
    if (apply && s && s.to !== s.from) moveInQueue(base + s.from, base + s.to)
  }
  const grip = (i) => ({
    onClick: (e) => e.stopPropagation(),
    onPointerDown: (e) => {
      e.preventDefault()
      e.stopPropagation()
      const row = e.currentTarget.closest('.qrow')
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
      const s = { from: i, to: i, dy: 0, y0: e.clientY, h: row.offsetHeight || 54 }
      ref.current = s
      setD(s)
    },
    onPointerMove: (e) => {
      const s = ref.current
      if (!s) return
      const dy = e.clientY - s.y0
      const to = Math.max(0, Math.min(n - 1, s.from + Math.round(dy / s.h)))
      const ns = { ...s, dy, to }
      ref.current = ns
      setD(ns)
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false)
  })
  const cls = (i) => (d ? (i === d.from ? ' dragging' : ' shifting') : '')
  const style = (i) => {
    if (!d) return undefined
    if (i === d.from) return { transform: `translateY(${d.dy}px)` }
    if (d.from < d.to && i > d.from && i <= d.to) return { transform: `translateY(${-d.h}px)` }
    if (d.from > d.to && i >= d.to && i < d.from) return { transform: `translateY(${d.h}px)` }
    return undefined
  }
  return { grip, cls, style }
}

// Historique (comme Apple Music) : tout ce qui a été écouté, au-dessus de la file. Le panneau s'ouvre
// sur la file ; on fait défiler vers le haut pour remonter dans l'historique.
function QueueHistory() {
  const cur = current.value
  // Écoutes enregistrées (tous appareils) + titres lancés pendant cette session, même sautés tout de suite.
  const last = new Map()
  const add = (t, ts) => { if (t && t.id !== cur?.id && !(last.get(t.id)?.ts >= ts)) last.set(t.id, { t, ts }) }
  for (const p of plays.value.slice(-400)) add(tracks.value[p.t], p.ts || 0)
  for (const h of heardNow.value) add(h.t, h.ts)
  const out = [...last.values()].sort((a, b) => a.ts - b.ts).slice(-150).map((x) => x.t)
  if (!out.length) return null
  return (
    <div class="queue-history">
      <div class="queue-head"><span>Historique</span></div>
      {out.map((t) => (
        <div class="qrow qprev" onClick={() => playNow(t)} onContextMenu={(e) => openTrackMenu(e, t)}>
          <Artwork src={t.artwork} size={40} />
          <div class="trow-main"><div class="ellipsis">{t.title}</div><div class="ellipsis dim small">{t.artist}</div></div>
          <button class="trow-more" aria-label="Plus d’options" onClick={(e) => { e.stopPropagation(); openTrackMenu(e, t) }}><Icon name="dots-three-bold" size={18} /></button>
        </div>
      ))}
    </div>
  )
}

function Queue() {
  const list = upNext.value
  const base = qi.value + 1
  const dg = useQueueDrag(base, list.length)
  // À l'ouverture : la file en haut du panneau, l'historique juste au-dessus (on remonte pour le voir).
  const main = useRef(null)
  const [minH, setMinH] = useState(0)
  useLayoutEffect(() => {
    const sc = main.current?.closest('.np-panel, .side-panel-body')
    if (sc) setMinH(sc.clientHeight)
  }, [])
  useLayoutEffect(() => {
    const el = main.current
    const sc = el?.closest('.np-panel, .side-panel-body')
    if (sc && minH) sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top
  }, [minH])
  return (
    <div class="queue">
      <QueueHistory />
      <div class="queue-main" ref={main} style={minH ? { minHeight: minH + 'px' } : undefined}>
      <div class="queue-tools">
        <button class={`chip ${shuffleOn.value ? 'on' : ''}`} onClick={toggleShuffle}><Icon name="shuffle-bold" size={16} />Aléatoire</button>
        <button class={`chip ${repeat.value !== 'off' ? 'on' : ''}`} onClick={cycleRepeat}><Icon name={repeat.value === 'one' ? 'repeat-once-bold' : 'repeat-bold'} size={16} />{repeat.value === 'one' ? 'Répéter 1' : 'Répéter'}</button>
        <button class={`chip ${settings.value.autoplay ? 'on' : ''}`} onClick={() => { const v = !settings.value.autoplay; setSetting('autoplay', v); toast(v ? 'Lecture auto activée' : 'Lecture auto coupée : pause à la fin du titre') }} title="Activée : le titre suivant démarre tout seul, et des titres du même style s’ajoutent quand la file se termine. Coupée : la musique se met en pause à la fin de chaque titre (ou recommence avec Répéter)."><Icon name="infinity" size={16} />Lecture auto</button>
      </div>
      <QuotaNote />
      <div class="queue-head"><span>À suivre</span>{list.length > 0 && <button class="btn-plain btn btn-sm" onClick={clearUpNext}>Effacer</button>}</div>
      {!list.length && <p class="dim queue-empty">{settings.value.autoplay ? 'La lecture automatique enchaînera avec des titres similaires.' : 'Rien à suivre.'}</p>}
      {list.map((t, i) => (
        <div class={"qrow" + dg.cls(i)} style={dg.style(i)} onClick={() => jumpTo(base + i)} onContextMenu={(e) => openTrackMenu(e, t, { queue: true, index: base + i })}>
          <Artwork src={t.artwork} size={40} />
          <div class="trow-main"><div class="ellipsis">{excerptOnly(t) && <span class="x30">30 s</span>}{t.title}</div><div class="ellipsis dim small">{t.artist}</div></div>
          <QDot t={t} />
          <button class="trow-more" aria-label="Plus d’options" onClick={(e) => { e.stopPropagation(); openTrackMenu(e, t, { queue: true, index: base + i }) }}><Icon name="dots-three-bold" size={18} /></button>
          <span class="qgrip" aria-label="Déplacer" title="Glisser pour changer l’ordre" {...dg.grip(i)}><Icon name="dots-six-vertical" size={18} /></span>
        </div>
      ))}
      </div>
    </div>
  )
}

// ---------- Lecteur plein écran ----------
function NowBackground({ art }) {
  return (
    <div class="np-bg">
      {art && <><img src={art} class="np-blob a" alt="" /><img src={art} class="np-blob b" alt="" /><img src={art} class="np-blob c" alt="" /></>}
      <div class="np-shade" />
    </div>
  )
}

export function NowPlaying() {
  const open = nowOpen.value
  const t = current.value
  const [dragY, setDragY] = useState(0)
  const start = useRef(null)
  const slotRef = useRef()
  const isYt = mode.value === 'yt' && ytVisible.value
  // Le clip ne s'affiche que si on l'a demandé (Réglages) ou pour le premier toucher sur iPhone ; jamais pendant une pub.
  const showClip = isYt && !ytAd.value && (ytNeedsTap.value || !!settings.value.ytVideo)
  useEffect(() => {
    if (open && showClip && slotRef.current) ytSlot.value = slotRef.current
    else ytSlot.value = null
  }, [open, showClip, panel.value])
  useEffect(() => {
    if (!open) return
    const k = (e) => { if (e.key === 'Escape') nowOpen.value = false }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [open])
  useEffect(() => { if (!open) setDragY(0) }, [open])
  if (!t) return null
  const liked = !!likes.value[t.id]
  const mobile = isMobile()
  const pnl = panel.value
  const desktopPanel = !mobile ? (pnl || 'lyrics') : null
  const onDown = (e) => { if (!mobile) return; start.current = e.clientY }
  const onMove = (e) => { if (start.current != null) setDragY(Math.max(0, e.clientY - start.current)) }
  const onUp = () => { if (start.current != null) { if (dragY > 120) nowOpen.value = false; setDragY(0); start.current = null } }
  const compact = mobile && pnl
  return (
    <div class={`np ${open ? 'open' : ''} ${compact ? 'compact' : ''} ${playing.value ? 'is-playing' : 'is-paused'}`}
      style={dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : null} aria-hidden={!open}>
      <NowBackground art={t.artwork} />
      <div class="np-inner">
        <div class="np-top" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div class="np-grab" />
          <button class="np-close" onClick={() => (nowOpen.value = false)} aria-label="Fermer"><Icon name="caret-down-bold" size={22} /></button>
        </div>
        <div class="np-body">
          <div class="np-left">
            <div class={`np-art-wrap ${showClip ? 'video' : ''}`}>
              {showClip ? (
                <div class="yt-slot" ref={slotRef}>
                  {ytNeedsTap.value && <div class="yt-tap"><Icon name="hand-tap" size={22} /> Touche la vidéo pour lancer</div>}
                </div>
              ) : (
                <div class="np-art"><Artwork src={t.artwork} eager /></div>
              )}
            </div>
            {compact && (
              <div class="np-mini-head">
                <Artwork src={t.artwork} size={54} />
                <div class="np-title-block"><div class="np-title ellipsis">{t.title}</div><div class="np-artist ellipsis">{t.artist}</div></div>
              </div>
            )}
            <div class="np-meta">
              <div class="np-title-block">
                <div class="np-title ellipsis">{t.title}{t.explicit && <span class="explicit">E</span>}</div>
                <button class="np-artist ellipsis" onClick={() => { if (t.artistId && !t.artistId.startsWith('lib:')) { nowOpen.value = false; go('artist/' + t.artistId) } }}>{t.artist}</button>
              </div>
              <button class={`np-circle ${liked ? 'on' : ''}`} onClick={() => toast(toggleLike(t) ? 'Ajouté à tes coups de cœur' : 'Retiré des coups de cœur', { icon: 'heart-fill' })} aria-label="J’aime">
                <Icon name={liked ? 'heart-fill' : 'heart'} size={20} />
              </button>
              <button class="np-circle" onClick={(e) => openTrackMenu(e, t)} aria-label="Plus"><Icon name="dots-three-bold" size={20} /></button>
            </div>
            <div class="np-scrub">
              <Scrub />
              <div class="np-times"><span>{fmtTime(pos.value)}</span><span class="np-mid"><ModePill />{mode.value === 'yt' && t.src !== 'youtube' && <button class="bad-ver" onClick={() => reportBad(t)} title="Remix, live, fausse version… : Boum passe à une autre version de ce titre">Mauvaise version ?</button>}</span><span>-{fmtTime(Math.max(0, (dur.value || 0) - pos.value))}</span></div>
            </div>
            <div class="np-controls">
              <IconBtn icon="shuffle-bold" size={20} label="Aléatoire" active={shuffleOn.value} onClick={toggleShuffle} class="np-side" />
              <IconBtn icon="skip-back-fill" size={38} label="Précédent" onClick={prev} class="np-skip" />
              <button class="np-play" onClick={toggle} aria-label={playing.value ? 'Pause' : 'Lecture'}>
                <Icon name={playing.value ? 'pause-fill' : 'play-fill'} size={50} />
              </button>
              <IconBtn icon="skip-forward-fill" size={38} label="Suivant" tip={nxTip()} onClick={() => next()} class={'np-skip' + nxCls()} badge={nxBadge()} />
              <IconBtn icon={repeat.value === 'one' ? 'repeat-once-bold' : 'repeat-bold'} size={20} label="Répéter" active={repeat.value !== 'off'} onClick={cycleRepeat} class="np-side" />
            </div>
            {!mobile && <div class="np-vol"><Volume /></div>}
            <div class="np-bottom">
              <IconBtn icon={pnl === 'lyrics' ? 'quotes-fill' : 'quotes'} size={22} label="Paroles" active={pnl === 'lyrics'} onClick={() => (panel.value = pnl === 'lyrics' ? null : 'lyrics')} />
              <NextAdPill />
              <SleepBtn />
              <IconBtn icon={pnl === 'queue' ? 'queue-fill' : 'queue'} size={22} label="File d’attente" active={pnl === 'queue'} onClick={() => (panel.value = pnl === 'queue' ? null : 'queue')} />
            </div>
          </div>
          {(compact || desktopPanel) && (
            <div class="np-panel">{(mobile ? pnl : desktopPanel) === 'queue' ? <Queue /> : <Lyrics />}</div>
          )}
        </div>
      </div>
    </div>
  )
}
