import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { render } from 'preact'
import { computed, signal } from '@preact/signals'
import { Icon, IconBtn, Artwork, Bars, hoverProps, artSize } from './ui.jsx'
import { openSheet, openTrackMenu, reportBad, menu } from './menus.jsx'
import {
  current, displayedTrack, pendingTrack, playing, pos, dur, loading, mode, modeLabel, shuffleOn, repeat, volume, nowOpen, upNext, queue, qi, prepState, prepQuiet, nextReady,
  heardNow,
  toggle, prepCurrent, playNow, next, prev, seek, setVolume, toggleShuffle, cycleRepeat, jumpTo, removeFromQueue, clearUpNext, moveInQueue,
  audioOnly, toggleAudioOnly, hasDirectAudio, audioNeedsTap, resumeSound, curGaps, curVideo, excerptOnly, retryFull, sleepAt, setSleep } from '../lib/player.js'
import { musicTime, videoTime } from '../lib/sources/segments.js'
import { likes, toggleLike, settings, setSetting, plays, tracks } from '../lib/store.js'
import { isCopy, onAudius, useAudius } from '../lib/audius-find.js'
import { energySaver, setEnergySaver, ytSlot, ytManual, ytUnlock, ytRetryTap, ytContent, ytNeedsTap, ytVisible, ytAd, quotaOutNow, resetHour, fullPlayback } from '../lib/youtube.js'
import { asleep, sleepScreen } from '../lib/night.js'
import { getLyrics } from '../lib/sources/lyrics.js'
import { fmtTime, isMobile, isHandheld } from '../lib/util.js'
import { go, route } from '../lib/router.js'
import { toast } from './toast.js'

export const panel = signal(null) // 'lyrics' | 'queue' | null (dans le lecteur plein écran)
export const sidePanel = signal(null) // ordinateur : 'queue' | 'lyrics' | null (panneau latéral)

// ---------- Barre de progression ----------
export function Scrub({ thin, class: cls = '', children }) {
  const pointer = useRef(null)
  const [drag, setDrag] = useState(null)
  const id = current.value?.id
  const d = pendingTrack.value ? 0 : dur.value || 0
  const v = d ? Math.min(d, drag ?? pos.value) : 0
  const pct = d ? (v / d) * 100 : 0
  const cancel = () => { pointer.current = null; setDrag(null) }
  useLayoutEffect(cancel, [id, !!d])
  const at = e => {
    const r = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))) * d
  }
  return <>
    <div class={`scrub ${thin ? 'thin' : ''} ${drag != null ? 'drag' : ''} ${cls}`}
      onPointerDown={e => {
        if (!d || e.button !== 0 || pointer.current != null) return
        e.currentTarget.setPointerCapture(e.pointerId)
        pointer.current = e.pointerId
        setDrag(at(e))
      }}
      onPointerMove={e => { if (pointer.current === e.pointerId) setDrag(at(e)) }}
      onPointerUp={e => {
        if (pointer.current !== e.pointerId) return
        cancel()
        if (d) seek(at(e))
      }}
      onPointerCancel={cancel} onLostPointerCapture={cancel}
      onContextMenu={e => e.preventDefault()}
      onKeyDown={e => {
        const times = { ArrowLeft: v - 5, ArrowRight: v + 5, Home: 0, End: d }
        if (d && Object.hasOwn(times, e.key)) { e.preventDefault(); e.stopPropagation(); seek(times[e.key]) }
      }}
      role="slider" tabIndex={d ? 0 : -1} aria-disabled={!d} aria-label="Position"
      aria-valuemin={0} aria-valuemax={Math.round(d)} aria-valuenow={Math.round(v)} aria-valuetext={fmtTime(v)}>
      <div class="scrub-track"><div class="scrub-fill" style={{ width: pct + '%' }} /></div>
    </div>
    {children?.(v, d)}
  </>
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

// Sur ordinateur, pas de bouton « Activer le son » : le son revient au premier clic ou à la première touche.
let resumed = null
if (!isHandheld()) for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, (e) => { if (audioNeedsTap.value || ytNeedsTap.value) { resumed = e; resumeSound() } }, true)

// Espace : pause ou lecture, partout. Swipe, Blind test et Récap gardent leur propre touche Espace.
// Après un clic à la souris, le bouton cliqué garde le focus : sans ce tri, Espace le recliquerait.
// Atteint avec Tab, un bouton garde son Espace habituel.
let tabbed = false
addEventListener('pointerdown', () => { tabbed = false }, true)
const writing = (el) => el?.isContentEditable || el?.matches?.('textarea, select, input:not([type=range], [type=checkbox], [type=radio], [type=button])')
const ownSpace = (e) => e.key !== ' ' || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || !current.value ||
  ['swipe', 'blindtest', 'recap', 'famille'].includes(route.value.name) || writing(e.target) ||
  (tabbed && e.target.closest?.('button, a, input, summary, [role=button], [role=switch]'))
addEventListener('keydown', (e) => {
  if (e.key === 'Tab') tabbed = true
  if (ownSpace(e)) return
  e.preventDefault() // sinon la page défile, ou le bouton est recliqué
  if (!e.repeat && resumed !== e) toggle()
})
addEventListener('keyup', (e) => { if (!ownSpace(e)) e.preventDefault() })

// Sur mobile, une demande de geste ne doit jamais afficher le clip toute seule.
export function SoundPrompt() {
  if (ytManual.value || ytUnlock.value || !isHandheld()) return null
  if (ytAd.value) return null
  if (!audioNeedsTap.value && !ytNeedsTap.value) return null
  if (ytNeedsTap.value && ytRetryTap.value) return <button class="btn btn-fill sound-prompt" onClick={() => { ytManual.value = true }}>Ouvrir le lecteur pour activer le son</button>
  return <button class="btn btn-fill sound-prompt" onClick={resumeSound}>
    <Icon name="speaker-high-fill" size={20} />Activer le son
  </button>
}

// Reste affiché tant que le titre joue par YouTube : le message, lui, disparaît au bout de 9 s.
function AudiusPill({ t }) {
  if (pendingTrack.value || !onAudius(t)) return null
  return <button class="mode-pill audius-pill" onClick={() => useAudius(t)} title={isCopy(t) ? 'Passer à une copie mise en ligne par un auditeur sur Audius' : 'Passer à la version publiée par l’artiste sur Audius'}>Sur Audius, sans pub</button>
}

// L'attente vient de YouTube : le dire évite de croire à une panne.
function Waiting() {
  const [slow, setSlow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setSlow(true), 3000); return () => clearTimeout(t) }, [current.value?.id])
  return <span class="mode-pill" role="status">{slow && goesOnline() ? 'YouTube fait patienter…' : 'Chargement…'}</span>
}
const goesOnline = () => navigator.onLine && ['deezer', 'youtube'].includes(current.value?.src)

function ModePill() {
  if (pendingTrack.value) return <span class="mode-pill" role="status">En préparation…</span>
  if (ytAd.value) return <span class="mode-pill" role="status">Pub en cours… la musique arrive</span>
  if (loading.value) return <Waiting />
  if (!mode.value) return null
  if (mode.value === 'preview' && quotaOutNow() && current.value && excerptOnly(current.value)) {
    return <span class="mode-pill quota" title={`Recherches YouTube épuisées pour aujourd’hui : ce titre jamais écouté joue en extrait. Il passera en entier après ${resetHour()}.`}>Extrait · en entier après {resetHour()}</span>
  }
  if (mode.value === 'preview' && fullPlayback() && current.value?.src === 'deezer') return <button class="mode-pill excerpt" title="Ce titre joue en extrait de 30 s. Touche pour chercher encore la version complète." onClick={(e) => { e.stopPropagation(); retryFull() }}>Extrait 30 s · Réessayer</button>
  if (mode.value === 'preview') return <span class="mode-pill excerpt" title="Ce titre joue en extrait de 30 s (pas de version complète trouvée)">Extrait 30 s</span>
  const full = mode.value !== 'preview'
  return <span class={`mode-pill ${full ? 'full' : ''}`}>{modeLabel.value}</span>
}

// Minuteur de sommeil : la musique s'arrête toute seule.
function SleepBtn() {
  const [, tick] = useState(0)
  useEffect(() => {
    if (sleepAt.value <= 0 || !nowOpen.value) return
    const i = setInterval(() => tick(x => x + 1), energySaver.value ? 60000 : 20000)
    return () => clearInterval(i)
  }, [sleepAt.value, nowOpen.value, energySaver.value])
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

const busy = () => loading.value && !ytNeedsTap.value && !audioNeedsTap.value

export function PlayBtn({ size = 28, cls = '' }) {
  return (
    <button class={`icon-btn play-btn ${cls}`} onPointerEnter={prepCurrent} onClick={toggle} aria-label={busy() ? 'Interrompre' : playing.value ? 'Pause' : 'Lecture'} disabled={!current.value}>
      {busy() ? <div class="spinner" style={{ width: size * 0.8, height: size * 0.8 }} /> : <Icon name={playing.value ? 'pause-fill' : 'play-fill'} size={size} />}
    </button>
  )
}

// ---------- Ordinateur : barre de lecture en haut ----------
export function TopBar() {
  const t = displayedTrack.value
  return (
    <header class="topbar">
      <div class="tb-controls">
        <IconBtn icon="shuffle" size={18} label="Aléatoire" active={shuffleOn.value} onClick={toggleShuffle} />
        <IconBtn icon="skip-back-fill" size={22} label="Précédent" onClick={prev} disabled={!t} />
        <PlayBtn size={30} cls="big" />
        <IconBtn icon="skip-forward-fill" size={22} label="Suivant" tip={nextReady.value ? 'Suivant · prêt, sans pub' : 'Suivant'} onClick={() => next()} disabled={!t} class={nextReady.value ? 'ready-next' : ''} />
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
// Réserver le geste horizontal au bandeau et à la pochette. Les commandes,
// la barre de progression et le défilement de la file gardent leurs gestes.
export function useTrackSwipe() {
  const start = useRef(null)
  return {
    onTouchStart(e) {
      start.current = e.touches.length === 1 && !e.target.closest('button') ? e.touches[0] : null
    },
    onTouchCancel() { start.current = null },
    onTouchEnd(e) {
      const first = start.current
      start.current = null
      if (!first || !e.changedTouches.length) return
      const dx = e.changedTouches[0].clientX - first.clientX
      const dy = e.changedTouches[0].clientY - first.clientY
      if (Math.abs(dx) < 55 || Math.abs(dx) < 1.5 * Math.abs(dy)) return
      if (e.cancelable) e.preventDefault()
      if (dx < 0) next()
      else prev()
    }
  }
}

// En éco, le trait avance toutes les 5 secondes : l'écran n'est pas redessiné entre-temps.
const miniPos = computed(() => energySaver.value ? Math.floor(pos.value / 5) * 5 : pos.value)
function MiniProgress() {
  const part = !pendingTrack.value && dur.value ? Math.min(1, miniPos.value / dur.value) : 0
  return <div class="mini-prog"><i style={{ transform: `scaleX(${part.toFixed(4)})` }} /></div>
}

export function MiniPlayer() {
  const swipe = useTrackSwipe()
  const t = displayedTrack.value
  if (!t || asleep.value || (energySaver.value && nowOpen.value)) return null
  return (
    <div class="mini" {...swipe} onClick={() => (nowOpen.value = true)}>
      <Artwork src={t.artwork} />
      <div class="mini-txt">
        <div class="mini-title ellipsis">{!pendingTrack.value && mode.value === 'preview' && <span class="x30">30 s</span>}{t.title}</div>
        <div class="mini-sub ellipsis">{pendingTrack.value ? 'En préparation… · ' : ytAd.value ? 'Pub en cours… · ' : ''}{t.artist}</div>
      </div>
      <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex' }}>
        <PlayBtn size={26} />
        <IconBtn icon="skip-forward-fill" size={24} label="Suivant" tip={nextReady.value ? 'Suivant · prêt, sans pub' : 'Suivant'} onClick={() => next()} class={nextReady.value ? 'ready-next' : ''} />
      </div>
      <MiniProgress />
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
        <button class="np-play" onClick={toggle} aria-label={busy() ? 'Interrompre' : playing.value ? 'Pause' : 'Lecture'}><Icon name={playing.value ? 'pause-fill' : 'play-fill'} size={36} /></button>
        <IconBtn icon="skip-forward-fill" size={26} label="Suivant" tip={nextReady.value ? 'Suivant · prêt, sans pub' : 'Suivant'} onClick={() => next()} class={nextReady.value ? 'ready-next' : ''} />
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
  const t = displayedTrack.value
  const pct = !pendingTrack.value && dur.value ? (pos.value / dur.value) * 100 : 0
  if (!t) return <div class="pip"><span class="dim">Rien en cours</span></div>
  return (
    <div class="pip">
      <Artwork src={t.artwork} size={84} />
      <div class="pip-main">
        <div class="pip-title ellipsis">{t.title}</div>
        <div class="pip-sub ellipsis">{t.artist}</div>
        <div class="pip-ctl">
          <IconBtn icon="skip-back-fill" size={20} label="Précédent" onClick={prev} />
          <button class="pip-play" onClick={toggle} aria-label={busy() ? 'Interrompre' : playing.value ? 'Pause' : 'Lecture'}><Icon name={playing.value ? 'pause-fill' : 'play-fill'} size={24} /></button>
          <IconBtn icon="skip-forward-fill" size={20} label="Suivant" tip={nextReady.value ? 'Suivant · prêt, sans pub' : 'Suivant'} onClick={() => next()} class={nextReady.value ? 'ready-next' : ''} />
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
    <div class="lyrics-wrap">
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
      <div class={`lyrics ${compact ? 'compact' : ''} ${fix ? 'fixing' : ''}`} ref={box} onWheel={() => (userScroll.current = Date.now())} onTouchMove={() => (userScroll.current = Date.now())}>
      <div class="lyrics-pad" />
      {lines.map((l, i) => (
        <p data-i={i} class={i === idx ? 'on' : i < idx ? 'past' : ''} onClick={() => tap(l)}>
          {l.text || '♪'}
        </p>
      ))}
      <div class="lyrics-pad" />
      <div class="lyrics-credit">Paroles : LRCLIB{g.length ? ' · Passages sans musique du clip : SponsorBlock' : ''}</div>
      </div>
    </div>
  )
}

// ---------- File d'attente ----------
function QuotaNote() {
  if (!quotaOutNow()) return null
  return (
    <div class="quota-note">
      <Icon name="info" size={16} />
      <span>Recherches épuisées jusqu’à {resetHour()}. Les titres trouvés par ta famille restent disponibles. Pour un autre titre, colle un lien via « Changer de version ».</span>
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
        <div class="qrow qprev" {...hoverProps(t, 150)} onClick={() => playNow(t)} onContextMenu={(e) => openTrackMenu(e, t)}>
          <Artwork src={t.artwork} size={40} />
          <div class="trow-main"><div class="ellipsis">{t.title}</div><div class="ellipsis dim small">{t.artist}</div></div>
          <QueuePrep track={t} />
          <button class="trow-more" aria-label="Plus d’options" onClick={(e) => { e.stopPropagation(); openTrackMenu(e, t) }}><Icon name="dots-three-bold" size={18} /></button>
        </div>
      ))}
    </div>
  )
}

function QueuePrep({ track }) {
  const state = prepState(track)
  if (state === 'ready') return <span class="prep-pill ok" title="Ce titre est prêt à démarrer">Prêt</span>
  if (state === 'direct') return <span class="prep-pill ok" title="Audio complet disponible">Prêt · direct</span>
  // Survol : la pub passe déjà, mais la pastille arrive avec l'anneau, au bout d'une seconde.
  if (state === 'loading' && prepQuiet(track)) return null
  if (state === 'loading') return <span class="prep-pill wait" title="Préparation en sourdine">Pub en cours</span>
  return null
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
        {/* Audio seul : continuer écran verrouillé, utile seulement sur téléphone */}
        {(isHandheld() || audioOnly.value) && <button class={`chip ${audioOnly.value ? 'on' : ''}`} aria-pressed={audioOnly.value} onClick={toggleAudioOnly}><Icon name="speaker-high" size={16} />Audio seul</button>}
        <button class={`chip ${shuffleOn.value ? 'on' : ''}`} onClick={toggleShuffle}><Icon name="shuffle-bold" size={16} />Aléatoire</button>
        <button class={`chip ${repeat.value !== 'off' ? 'on' : ''}`} onClick={cycleRepeat}><Icon name={repeat.value === 'one' ? 'repeat-once-bold' : 'repeat-bold'} size={16} />{repeat.value === 'one' ? 'Répéter 1' : 'Répéter'}</button>
        <button class={`chip ${settings.value.autoplay ? 'on' : ''}`} onClick={() => { const v = !settings.value.autoplay; setSetting('autoplay', v); toast(v ? 'Lecture auto activée' : 'Lecture auto coupée : pause à la fin du titre') }} title="Activée : le titre suivant démarre tout seul, et des titres du même style s’ajoutent quand la file se termine. Coupée : la musique se met en pause à la fin de chaque titre (ou recommence avec Répéter)."><Icon name="infinity" size={16} />Lecture auto</button>
      </div>
      {audioOnly.value && <p class="dim small">Écran verrouillé · seuls les fichiers et les flux audio complets s’enchaînent. Touche un autre titre pour quitter ce mode.</p>}
      <QuotaNote />
      <div class="queue-head"><span>À suivre</span>{list.length > 0 && <button class="btn-plain btn btn-sm" onClick={clearUpNext}>Effacer</button>}</div>
      {!list.length && <p class="dim queue-empty">{settings.value.autoplay && !audioOnly.value ? 'La lecture automatique enchaînera avec des titres similaires.' : 'Rien à suivre.'}</p>}
      {list.map((t, i) => (
        <div class={(audioOnly.value && !hasDirectAudio(t) ? "qrow dim2" : "qrow") + dg.cls(i)} style={dg.style(i)} {...hoverProps(t, 150)} onClick={() => jumpTo(base + i)} onContextMenu={(e) => openTrackMenu(e, t, { queue: true, index: base + i })}>
          <Artwork src={t.artwork} size={40} />
          <div class="trow-main"><div class="ellipsis">{excerptOnly(t) && <span class="x30">30 s</span>}{t.title}</div><div class="ellipsis dim small">{t.artist}</div></div>
          <QueuePrep track={t} />
          <button class="trow-more" aria-label="Plus d’options" onClick={(e) => { e.stopPropagation(); openTrackMenu(e, t, { queue: true, index: base + i }) }}><Icon name="dots-three-bold" size={18} /></button>
          <span class="qgrip" aria-label="Déplacer" title="Glisser pour changer l’ordre" {...dg.grip(i)}><Icon name="dots-six-vertical" size={18} /></span>
        </div>
      ))}
      </div>
    </div>
  )
}

// ---------- Lecteur plein écran ----------
function NowBackground({ art: full }) {
  const art = artSize(full, 60) // très floutée : une petite image suffit
  return (
    <div class="np-bg">
      {art && <><img src={art} class="np-blob a" alt="" /><img src={art} class="np-blob b" alt="" /><img src={art} class="np-blob c" alt="" /></>}
      <div class="np-shade" />
    </div>
  )
}

// Ce lecteur est démonté dès sa fermeture. La file et ses images ne
// sont créées que sur demande. Seul Scrub suit la position du morceau.
function EcoPlayer({ track, swipe }) {
  const [queueOpen, setQueueOpen] = useState(false)
  const firstY = useRef(null)
  const close = () => { nowOpen.value = false }
  return <section class="np open eco-player" aria-label="Lecteur éco">
    <div class="eco-head"
      onTouchStart={e => { firstY.current = e.touches[0].clientY }}
      onTouchEnd={e => { if (firstY.current != null && e.changedTouches[0].clientY - firstY.current > 70) close() }}>
      <IconBtn icon="caret-down-bold" label="Réduire le lecteur" onClick={close} />
      <button class="eco-exit" onClick={() => setEnergySaver(false)} aria-label="Quitter le mode éco">
        <Icon name="lightning-fill" size={16} />Éco <span>· Quitter</span>
      </button>
      <IconBtn icon="dots-three-bold" label="Options du titre" onClick={e => openTrackMenu(e, track)} />
    </div>
    {queueOpen ? <div class="np-panel"><Queue /></div> :
      <div class="eco-cover" {...swipe}><Artwork src={track.artwork} eager /></div>}
    <div class="eco-info" {...swipe}>
      <h2 class="ellipsis">{track.title}</h2>
      <div class="ellipsis">{track.artist}</div>
    </div>
    <div class="np-scrub">
      <Scrub>{(time, duration) => <div class="np-times">
        <span>{fmtTime(time)}</span><span class="np-mid"><ModePill /><AudiusPill t={track} /></span><span>−{fmtTime(Math.max(0, (duration || track.duration || 0) - time))}</span>
      </div>}</Scrub>
    </div>
    <div class="np-controls">
      <IconBtn icon="skip-back-fill" size={32} label="Précédent" onClick={prev} class="np-skip" />
      <PlayBtn size={38} cls="eco-play" />
      <IconBtn icon="skip-forward-fill" size={32} label="Suivant" onClick={() => next()} class="np-skip" />
    </div>
    <div class="eco-foot">
    <button class="eco-queue" aria-expanded={queueOpen} onClick={() => setQueueOpen(!queueOpen)}>
      <Icon name={queueOpen ? 'caret-down-bold' : 'queue'} size={19} />{queueOpen ? 'Retour au titre' : 'À suivre'}
    </button>
    <button class="eco-night" onClick={sleepScreen}><Icon name="moon" size={19} />Écran noir</button>
    </div>
  </section>
}

export function NowPlaying() {
  const swipe = useTrackSwipe()
  const open = nowOpen.value
  const t = displayedTrack.value
  const [dragY, setDragY] = useState(0)
  const start = useRef(null)
  const slotRef = useRef()
  const isYt = mode.value === 'yt' && ytVisible.value
  const mobile = isMobile()
  const eco = energySaver.value
  const showClip = !eco && isYt && !pendingTrack.value && !ytAd.value && !(mobile && panel.value) &&
    (ytManual.value || (ytContent.value && !!settings.value.ytVideo))
  useLayoutEffect(() => {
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
  if (eco) return open && !asleep.value ? <EcoPlayer track={t} swipe={swipe} /> : null
  const liked = !!likes.value[t.id]
  const pnl = panel.value
  const desktopPanel = open && !mobile ? (pnl || 'lyrics') : null
  const onDown = (e) => { if (!mobile) return; start.current = e.clientY }
  const onMove = (e) => { if (start.current != null) setDragY(Math.max(0, e.clientY - start.current)) }
  const onUp = () => { if (start.current != null) { if (dragY > 120) nowOpen.value = false; setDragY(0); start.current = null } }
  const compact = open && mobile && pnl
  return (
    <div class={`np ${open ? 'open' : ''} ${compact ? 'compact' : ''} ${playing.value ? 'is-playing' : 'is-paused'}`}
      style={dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : null} aria-hidden={!open}>
      <NowBackground art={t.artwork} />
      <div class="np-inner">
        <div class="np-top" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div class="np-grab" />
          {mobile && <button class="chip np-background" onClick={() => openSheet('background')}><Icon name="speaker-high" size={15} />Arrière-plan</button>}
          {!mobile && <button class="chip np-settings" onClick={() => openSheet('trackSettings')}><Icon name="sliders-horizontal" size={17} />Réglages</button>}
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
                <div class="np-art" {...swipe}><Artwork key={t.id} src={t.artwork} eager /></div>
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
              <Scrub>{(time, duration) =>
              <div class="np-times"><span>{fmtTime(time)}</span><span class="np-mid"><ModePill /><AudiusPill t={t} />{!pendingTrack.value && mode.value === 'yt' && t.src !== 'youtube' && <button class="bad-ver" onClick={() => reportBad(t)} title="Remix, live, fausse version… : Boum passe à une autre version de ce titre">Mauvaise version ?</button>}</span><span>-{fmtTime(pendingTrack.value ? t.duration : Math.max(0, duration - time))}</span></div>}
              </Scrub>
            </div>
            <div class="np-controls">
              <IconBtn icon="shuffle-bold" size={20} label="Aléatoire" active={shuffleOn.value} onClick={toggleShuffle} class="np-side" />
              <IconBtn icon="skip-back-fill" size={38} label="Précédent" onClick={prev} class="np-skip" />
              <button class="np-play" onClick={toggle} aria-label={busy() ? 'Interrompre' : playing.value ? 'Pause' : 'Lecture'}>
                {busy() ? <div class="spinner" /> : <Icon name={playing.value ? 'pause-fill' : 'play-fill'} size={50} />}
              </button>
              <IconBtn icon="skip-forward-fill" size={38} label="Suivant" tip={nextReady.value ? 'Suivant · prêt, sans pub' : 'Suivant'} onClick={() => next()} class={'np-skip' + (nextReady.value ? ' ready-next' : '')} />
              <IconBtn icon={repeat.value === 'one' ? 'repeat-once-bold' : 'repeat-bold'} size={20} label="Répéter" active={repeat.value !== 'off'} onClick={cycleRepeat} class="np-side" />
            </div>
            {!mobile && <div class="np-vol"><Volume /></div>}
            <div class="np-bottom">
              <IconBtn icon={pnl === 'lyrics' ? 'quotes-fill' : 'quotes'} size={22} label="Paroles" active={pnl === 'lyrics'} onClick={() => (panel.value = pnl === 'lyrics' ? null : 'lyrics')} />
              <SleepBtn />
              {mobile && <IconBtn icon="sliders-horizontal" size={22} label="Réglages du morceau" onClick={() => openSheet('trackSettings')} />}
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
