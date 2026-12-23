import { isBrave } from '../lib/brave.js'
import { HelpSheet } from './help.jsx'
import { onAudius, useAudius } from '../lib/audius-find.js'
import { MobileHandoff } from './mobile-handoff.jsx'
import { QueueHandoff } from './queue-handoff.jsx'
import { MixSettings } from './mix.jsx'
import { signal } from '@preact/signals'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Artwork } from './ui.jsx'
import { toasts, toast, closeToast } from './toast.js'
import { go, href, href as routeHref } from '../lib/router.js'
import { nowOpen, playNext, addToQueue, playList, playNow, removeFromQueue, current, pendingTrack, replay } from '../lib/player.js'
import { ytExtVer, pipActive, pipAvailable, showMiniPlayerButton, ytContent, ytEnabled, searchesOut, searchVideos, pickVideo, reportBadVersion, undoBadVersion } from '../lib/youtube.js'
import {
  toggleLike, likes, isInLibrary, addToLibrary, removeFromLibrary, playlistList, addToPlaylist, createPlaylist,
  removeFromPlaylist, offline, deletePlaylist, toggleAlbum, isAlbumSaved, playlists, tracks, canDeleteShared
} from '../lib/store.js'
import { attachFile } from '../lib/sources/local.js'
import { canDownload, download, removeDownload } from '../lib/downloads.js'
import { family, isFamilyMember, people, sendTrack, myUid } from '../lib/sync.js'
import { search as searchAudio } from '../lib/sources/audius.js'
import { directAudio } from '../lib/mobile-audio.js'
import { lockedTracks, freeTracks, loadFree, playLocked, STYLES } from '../lib/lockscreen.js'
import { backgroundAudio, setBackgroundAudio, videoOf, usePhoneAudio, audioOnly, toggleAudioOnly, hasDirectAudio, handoff, audioMatch, selectAudioMatch, localId, pos, mode, curVideo } from '../lib/player.js'
import { slim, getBlob } from '../lib/store.js'
import { platformLinks, parseLink } from '../lib/sources/links.js'
import { isHandheld, isMobile, fmtTime, downloadFile } from '../lib/util.js'

export const menu = signal(null)
export const sheet = signal(null)

export const openSheet = (type, props = {}) => { menu.value = null; sheet.value = { type, ...props } }
export const closeSheet = () => { sheet.value = null }

function chooseFile(t) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'audio/*,.mp3,.m4a,.flac,.wav,.ogg,.opus,.aac'
  input.onchange = async () => {
    if (!input.files?.length) return
    try {
      await attachFile(t, input.files[0])
      toast('Fichier associé · disponible écran verrouillé')
      if (current.value?.id === t.id) replay()
    } catch (e) { toast(e.message) }
  }
  input.click()
}

export function openTrackMenu(e, t, ctx = {}) {
  e?.preventDefault?.()
  const liked = !!likes.value[t.id]
  const inLib = isInLibrary(t.id)
  const off = offline.value.has(t.id)
  const items = [
    { icon: 'queue', label: 'Lire ensuite', run: () => { playNext(t); toast('Lu ensuite') } },
    { icon: 'list', label: 'Ajouter à la file', run: () => { addToQueue(t); toast('Ajouté à la file d’attente') } },
    { sep: true },
    { icon: 'playlist', label: 'Ajouter à une playlist…', run: () => openSheet('addToPlaylist', { tracks: [t] }) },
    { icon: liked ? 'heart-fill' : 'heart', label: liked ? 'Je n’aime plus' : 'J’aime', run: () => toast(toggleLike(t) ? 'Ajouté à tes coups de cœur' : 'Retiré des coups de cœur', { icon: 'heart-fill' }) },
    !inLib && t.src !== 'local' && { icon: 'plus', label: 'Ajouter à la bibliothèque', run: () => { addToLibrary(t); toast('Ajouté à la bibliothèque') } },
    canDownload(t) && !off && { icon: 'arrow-circle-down', label: 'Télécharger', run: () => download(t) },
    !off && ['deezer', 'youtube'].includes(t.src) && { icon: 'upload-simple', label: 'Associer mon fichier audio…', run: () => chooseFile(t) },
    off && { icon: 'trash', label: canDownload(t) ? 'Supprimer le téléchargement' : 'Supprimer le fichier de cet appareil', danger: true, run: () => removeDownload(t) },
    inLib && t.src !== 'local' && { icon: 'trash', label: 'Retirer de la bibliothèque', danger: true, run: () => { removeFromLibrary(t); toast('Retiré de la bibliothèque') } },
    ctx.playlistId && playlists.value[ctx.playlistId] && { icon: 'x', label: 'Retirer de cette playlist', danger: true, run: () => removeFromPlaylist(ctx.playlistId, ctx.index) },
    ctx.queue && { icon: 'x', label: 'Retirer de la file', run: () => removeFromQueue(ctx.index) },
    { sep: true },
    t.albumId?.startsWith('dz:') && { icon: 'vinyl-record', label: 'Aller à l’album', run: () => go('album/' + t.albumId) },
    t.artistId && !t.artistId.startsWith('lib:') && { icon: 'user', label: 'Aller à l’artiste', run: () => go('artist/' + t.artistId) },
    onAudius(t) && { icon: 'music-notes', label: 'Écouter la version Audius', run: () => { useAudius(t); if (current.value?.id !== t.id) playNow(t) } },
    { icon: 'arrow-square-out', label: 'Ouvrir dans…', run: () => openSheet('openIn', { track: t }) },
    !['local', 'audius', 'youtube', 'jamendo', 'archive', 'soundcloud'].includes(t.src) && { icon: 'warning', label: 'Mauvaise version (remix, live…)', run: () => reportBad(t) },
    String((tracks.value[t.id] || t).ytBad || '') && { icon: 'arrow-u-up-left', label: 'Annuler « Mauvaise version »', run: () => { undoBadVersion(t); toast('Version d’origine remise', { icon: 'check-circle-fill' }); if (current.value?.id === t.id) replay() } },
    !['local', 'audius', 'youtube', 'jamendo', 'archive', 'soundcloud'].includes(t.src) && { icon: 'youtube-logo', label: 'Changer de version…', run: () => openSheet('ytPick', { track: t }) },
    isFamilyMember() && people.value.length > 1 && { icon: 'paper-plane-tilt', label: 'Envoyer à quelqu’un de la famille', run: () => openSheet('sendTo', { track: t }) },
    { icon: 'share-network', label: 'Partager', run: () => shareTrack(t) }
  ].filter(Boolean)
  menu.value = { x: e?.clientX ?? innerWidth / 2, y: e?.clientY ?? innerHeight / 2, head: { art: t.artwork, title: t.title, sub: t.artist }, items }
}

export function openItemMenu(e, item, kind) {
  e?.preventDefault?.()
  const items = []
  if (kind === 'album') {
    const saved = isAlbumSaved(item.id)
    items.push({ icon: 'vinyl-record', label: 'Ouvrir l’album', run: () => go('album/' + item.id) })
    if (item.id.startsWith('dz:')) items.push({ icon: saved ? 'check' : 'plus', label: saved ? 'Retirer de la bibliothèque' : 'Ajouter à la bibliothèque', run: () => toast(toggleAlbum(item) ? 'Album ajouté' : 'Album retiré') })
    if (item.artistId) items.push({ icon: 'user', label: 'Aller à l’artiste', run: () => go('artist/' + item.artistId) })
  } else if (kind === 'playlist') {
    items.push({ icon: 'playlist', label: 'Ouvrir', run: () => go('playlist/' + item.id) })
    if (playlists.value[item.id] && canDeleteShared(playlists.value[item.id], family.value.state === 'admin')) items.push({ icon: 'trash', label: 'Supprimer la playlist', danger: true, run: () => confirmDeletePlaylist(item) })
  } else return
  menu.value = { x: e?.clientX ?? innerWidth / 2, y: e?.clientY ?? innerHeight / 2, head: { art: item.artwork, title: item.title || item.name, sub: item.artist || item.by || '' }, items }
}

export function confirmDeletePlaylist(p) {
  openSheet('confirm', {
    title: `Supprimer « ${p.name || p.title} » ?`, text: p.shared ? 'Elle sera supprimée pour toute la famille.' : 'Les titres resteront dans ta bibliothèque.', ok: 'Supprimer', danger: true,
    onOk: () => { deletePlaylist(p.id); go('library/playlists'); toast('Playlist supprimée') }
  })
}

export async function shareTrack(t) {
  const text = `${t.title} — ${t.artist}`
  const url = t.link || platformLinks(t)[1].url
  try {
    if (navigator.share) await navigator.share({ title: text, text, url })
    else { await navigator.clipboard.writeText(`${text} ${url}`); toast('Lien copié') }
  } catch {}
}

// ---------------- Rendu ----------------
function Menu() {
  const m = menu.value
  const ref = useRef()
  const [pos, setPos] = useState(null)
  const mobile = isMobile()
  useEffect(() => {
    if (!m || mobile || !ref.current) { setPos(null); return }
    // Taille réelle (offset*) : pendant l'animation d'ouverture le menu est réduit, getBoundingClientRect le croirait plus petit.
    const r = { width: ref.current.offsetWidth, height: ref.current.offsetHeight }
    let x = Math.min(m.x, innerWidth - r.width - 12), y = m.y
    if (y + r.height > innerHeight - 12) y = Math.max(12, innerHeight - r.height - 12)
    setPos({ left: Math.max(12, x), top: y })
  }, [m])
  useEffect(() => {
    if (!m) return
    const k = (e) => e.key === 'Escape' && (menu.value = null)
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [m])
  if (!m) return null
  const close = () => (menu.value = null)
  return (
    <div class={`menu-layer ${mobile ? 'sheet-mode' : ''}`} onClick={close} onContextMenu={(e) => { e.preventDefault(); close() }}>
      <div class="menu" ref={ref} style={mobile ? null : pos || { left: m.x, top: m.y, visibility: 'hidden' }} onClick={(e) => e.stopPropagation()}>
        {m.head && (
          <div class="menu-head">
            <Artwork src={m.head.art} size={44} />
            <div class="menu-head-txt"><div class="ellipsis b">{m.head.title}</div><div class="ellipsis dim">{m.head.sub}</div></div>
          </div>
        )}
        <div class="menu-items">
          {m.items.map((it) => it.sep
            ? <div class="menu-sep" />
            : (
              <button class={`menu-item ${it.danger ? 'danger' : ''}`} onClick={() => { close(); it.run() }}>
                <span>{it.label}</span><Icon name={it.icon} size={19} />
              </button>
            ))}
        </div>
        {mobile && <button class="menu-cancel" onClick={close}>Annuler</button>}
      </div>
    </div>
  )
}

function AddToPlaylist({ tracks: list }) {
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const add = (id, n) => { addToPlaylist(id, list); toast(`Ajouté à « ${n} »`, { icon: 'check-circle-fill' }); closeSheet() }
  return (
    <>
      <h3 class="sheet-title">Ajouter à une playlist</h3>
      {creating ? (
        <form class="sheet-form" onSubmit={(e) => { e.preventDefault(); const id = createPlaylist(name.trim() || 'Nouvelle playlist', list); toast('Playlist créée', { icon: 'check-circle-fill' }); closeSheet(); go('playlist/' + id) }}>
          <input class="input" autoFocus placeholder="Nom de la playlist" value={name} onInput={(e) => setName(e.target.value)} />
          <button class="btn btn-fill" type="submit">Créer</button>
        </form>
      ) : (
        <button class="pl-pick new" onClick={() => setCreating(true)}>
          <div class="pl-pick-ic"><Icon name="plus-bold" size={22} /></div><span>Nouvelle playlist…</span>
        </button>
      )}
      <div class="pl-pick-list">
        {playlistList.value.map((p) => (
          <button class="pl-pick" onClick={() => add(p.id, p.name)}>
            <PlaylistThumb p={p} />
            <div class="pl-pick-txt"><div class="ellipsis">{p.name}</div><div class="dim">{p.items.length} titre{p.items.length > 1 ? 's' : ''}</div></div>
          </button>
        ))}
      </div>
    </>
  )
}

export function PlaylistThumb({ p, size = 48 }) {
  return <Artwork src={p.cover || p.artwork} size={size} icon="playlist" />
}

function LocalFileLink({ id, track }) {
  const [file, setFile] = useState(null)
  useEffect(() => {
    let mounted = true
    getBlob(id).then((blob) => {
      if (!mounted || !blob) return
      const type = blob.type.split(';')[0]
      const ext = { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac' }[type] || 'audio'
      const name = (track.artist + ' - ' + track.title).replace(/[^a-zA-Z0-9À-ž ._-]/g, '_').slice(0, 100)
      setFile(new File([blob], name + '.' + ext, { type }))
    }).catch(() => {})
    return () => { mounted = false }
  }, [id])
  if (!file) return null
  const files = [file]
  const share = navigator.canShare?.({ files })
  return <button class="openin-btn" onClick={async () => {
    if (!share) { downloadFile(file.name, file); return }
    try { await navigator.share({ files }); handoff(); closeSheet() }
    catch (e) { if (e.name !== 'AbortError') downloadFile(file.name, file) }
  }}><Icon name="export" size={20} /><span>{share ? 'Envoyer le fichier vers VLC ou une autre app' : 'Enregistrer pour lire dans VLC'}</span></button>
}

// Réglages du morceau : mixage et arrière-plan, sans quitter le grand lecteur.
function TrackSettings({ tab = 'mix' }) {
  const [on, setOn] = useState(tab)
  const t = current.value
  if (!t) return null
  return <>
    <h3 class="sheet-title">Réglages du morceau</h3>
    <div class="sheet-track"><Artwork src={t.artwork} size={48} /><div><div class="b ellipsis">{t.title}</div><div class="dim ellipsis">{t.artist}</div></div></div>
    <div class="segmented ts-tabs" role="tablist">
      {[['mix', 'Mixage'], ['background', 'Arrière-plan']].map(([id, name]) =>
        <button key={id} role="tab" aria-selected={on === id} class={on === id ? 'on' : ''} onClick={() => setOn(id)}>{name}</button>)}
    </div>
    {on === 'mix' ? <MixSettings compact /> : <Background embedded />}
    {mode.value === 'yt' && <button class="ts-ads" onClick={() => { closeSheet(); nowOpen.value = false; go('settings') }}>
      <i class={ytExtVer.value || isBrave.value ? 'on' : ''} /><span>{ytExtVer.value ? 'Passe-pubs actif · ' + ytExtVer.value : isBrave.value ? 'Pubs bloquées par Brave' : 'Passe-pubs non détecté · les pubs durent en entier'}</span><Icon name="caret-right" size={14} class="dim2" />
    </button>}
  </>
}

// Une file qui continue écran verrouillé : fichiers et musique libre, jamais de vidéo.
const lockedGo = (genre) => { if (playLocked(genre)) { closeSheet(); toast('Tu peux éteindre ton écran', { icon: 'lock' }) } }

function LockedListening() {
  const n = lockedTracks().length
  if (!n) return <StylePick />
  return <button class="openin-btn bg-choice" onClick={() => lockedGo()}>
    <Icon name="lock" size={22} /><span><b>Écouter mes titres sans YouTube</b><small>{n} titre{n > 1 ? 's' : ''} : tes fichiers, tes téléchargements et tes titres libres.</small></span>
  </button>
}

// Musique libre d'Audius, dans un style choisi : jamais un mélange au hasard.
function StylePick() {
  useEffect(() => { loadFree() }, [])
  return <div class="style-pick">
    <b>Écouter sans YouTube</b>
    <small>Choisis un style. Ce sont des artistes libres, souvent peu connus.</small>
    <div class="chips">{STYLES.map(([name, genre]) => <button class="chip" key={genre} disabled={!freeTracks.value[genre]?.length} onClick={() => lockedGo(genre)}>{name}</button>)}</div>
  </div>
}

function BackgroundState({ ok, children }) {
  return <p class={'bg-state' + (ok ? ' ok' : '')}><Icon name={ok ? 'check-circle-fill' : 'warning'} size={24} /><span>{children}</span></p>
}

// Trois idées seulement : est-ce que ça continue, sinon que toucher, et le reste replié.
function Background({ embedded }) {
  const t = current.value
  const [more, setMore] = useState(false)
  const [results, setResults] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!t) return null
  const id = t.src === 'soundcloud' ? null : curVideo.value || videoOf(t)
  const local = localId(t)
  const match = audioMatch(t)
  const direct = ['file', 'stream', 'native'].includes(mode.value) || hasDirectAudio(t)
  const phone = isHandheld()
  const canSwitch = mode.value === 'yt' && !!directAudio(id)
  const lookup = async () => {
    setBusy(true)
    setError('')
    try { setResults({ id: t.id, list: await searchAudio(t.artist + ' ' + t.title, 5) }) }
    catch { setError('Audius est indisponible pour le moment.') }
    finally { setBusy(false) }
  }
  const vid = /^[a-zA-Z0-9_-]{11}$/.test(id || '') ? id : null
  const time = mode.value === 'yt' ? Math.floor(pos.value) : 0
  const href = vid && 'https://www.youtube.com/watch?v=' + vid + (time > 0 ? '&t=' + time + 's' : '')
  const links = platformLinks({ ...t, yt: vid, link: t.src === 'soundcloud' ? t.link : t.src === 'deezer' && /^dz:\d+$/.test(t.id) ? 'https://www.deezer.com/track/' + t.id.slice(3) : '' })
  const leave = () => { handoff(); closeSheet() }
  return <>
    {!embedded && <><h3 class="sheet-title">Arrière-plan</h3>
    <div class="sheet-track"><Artwork src={t.artwork} size={48} /><div><div class="b ellipsis">{t.title}</div><div class="dim ellipsis">{t.artist}</div></div></div></>}
    <BackgroundState ok={!phone || direct}>{!phone
      ? <><b>Rien à faire.</b> La musique continue derrière tes autres fenêtres. Garde juste Boum ouvert.</>
      : direct ? <><b>Ce titre continue écran éteint.</b> Rien à faire.</>
      : canSwitch ? <><b>Ce titre peut continuer écran éteint.</b> Touche le premier bouton.</>
      : <><b>Ce titre s’arrête quand tu éteins l’écran.</b> Le téléphone coupe les vidéos YouTube.</>}</BackgroundState>
    {phone && <div class="openin bg-choices">
      {canSwitch && <button class="openin-btn bg-choice" onClick={() => { usePhoneAudio(); closeSheet() }}><Icon name="speaker-high" size={22} /><span><b>Continuer en audio à {fmtTime(time)}</b><small>Ce titre seulement. Écran éteint possible.</small></span></button>}
      <h4>{direct || canSwitch ? 'Pour toute ta file' : 'Pour écouter écran éteint, choisis'}</h4>
      <QueueHandoff />
      <LockedListening />
    </div>}
    <details class="bg-more" onToggle={(e) => setMore(e.currentTarget.open)}><summary>Autres options</summary><div class="openin">
      {phone && more && !!lockedTracks().length && <StylePick />}
      {phone && <button class="openin-btn" aria-pressed={backgroundAudio.value} onClick={() => setBackgroundAudio(!backgroundAudio.value)}>
        <Icon name={backgroundAudio.value ? 'check-circle-fill' : 'speaker-high'} size={20} />
        <span>Priorité à l’arrière-plan · {backgroundAudio.value ? 'activée' : 'désactivée'}</span>
      </button>}
      {phone && <p class="dim small">Boum choisit le lecteur audio du téléphone dès qu’il le peut, sans égaliseur.</p>}
      {phone && !local && href && <MobileHandoff key={t.id} track={t} url={href} />}
      {mode.value === 'yt' && pipAvailable.value && ytContent.value && !pipActive.value && <>
        <button class="openin-btn" onClick={() => { showMiniPlayerButton(); closeSheet() }}><Icon name="play-circle-fill" size={20} /><span>Utiliser la mini-fenêtre</span></button>
        <p class="dim small">Touche ensuite « Mini-fenêtre » en haut de l’écran pour changer d’app. Le verrouillage peut interrompre la vidéo.</p>
      </>}
      {direct && <button class="openin-btn" onClick={() => { toggleAudioOnly(); closeSheet() }}><Icon name="speaker-high" size={20} /><span>{audioOnly.value ? 'Quitter le mode Audio seul' : 'Enchaîner en audio seul'}</span></button>}
      {local && <LocalFileLink key={local} id={local} track={t} />}
      {!local && ['deezer', 'youtube', 'soundcloud'].includes(t.src) && <>
        <button class="openin-btn" onClick={() => { closeSheet(); chooseFile(t) }}><Icon name="upload-simple" size={20} /><span>Associer mon fichier audio</span></button>
        {phone && <p class="dim small">Tu as des MP3 ? Importe-les dans <a class="link" href={routeHref('library')} onClick={() => { closeSheet(); nowOpen.value = false }}>Bibliothèque</a> : Boum les lit à la place de YouTube.</p>}
        {match
          ? <button class="openin-btn" onClick={() => { selectAudioMatch(t, null); closeSheet() }}>Retirer la version Audius</button>
          : <button class="openin-btn" disabled={busy} onClick={lookup}><Icon name="magnifying-glass" size={20} /><span>{busy ? 'Recherche…' : 'Chercher sur Audius · sans crédit'}</span></button>}
        {error && <p class="dim small">{error}</p>}
        {!match && results?.id === t.id && <>
          <p class="small">{results.list.length ? 'Touche une version pour la lire et la garder sur ton compte.' : 'Aucune version disponible sur Audius.'}</p>
          {results.list.map((r) => <button class="pl-pick" key={r.id} onClick={() => { selectAudioMatch(t, r.id); closeSheet() }}>
            <Artwork src={r.artwork} size={40} /><div class="pl-pick-txt"><div class="ellipsis">{r.title}</div><div class="dim ellipsis">{r.artist} · {fmtTime(r.duration)}</div></div>
          </button>)}
        </>}
      </>}
      {!local && <>
        <p class="dim small">Continuer ce titre dans une autre app :</p>
        {href && <a class="openin-btn youtube" href={href} target="_blank" rel="noopener noreferrer" onClick={leave}><Icon name="youtube-logo" size={20} /><span>Ouvrir sur YouTube{time > 0 ? ' à ' + fmtTime(time) : ''}</span></a>}
        {links.filter((l) => ['apple', 'spotify', 'youtube', 'deezer'].includes(l.id) || (t.src === 'soundcloud' && l.id === 'soundcloud')).map((l) =>
          <a class={`openin-btn ${l.id}`} key={l.id} href={l.url} target="_blank" rel="noopener noreferrer" onClick={leave}><Icon name={l.icon} size={20} /><span>{l.url.includes('/search') ? 'Chercher dans ' : 'Ouvrir dans '}{l.name}</span></a>)}
      </>}
    </div></details>
  </>
}

function OpenIn({ track: t }) {
  const links = platformLinks({ ...t, yt: videoOf(t) })
  const open = async (l) => {
    let url = l.url
    if (l.resolve) { const exact = await l.resolve(); if (exact) url = exact }
    window.open(url, '_blank', 'noopener')
  }
  return (
    <>
      <div class="sheet-track"><Artwork src={t.artwork} size={56} /><div><div class="b ellipsis">{t.title}</div><div class="dim ellipsis">{t.artist}</div></div></div>
      <div class="openin">
        {links.map((l) => (
          <button class={`openin-btn ${l.id}`} onClick={() => open(l)}>
            <Icon name={l.icon} size={22} /><span>{l.name}</span><Icon name="arrow-square-out" size={16} class="dim" />
          </button>
        ))}
      </div>
    </>
  )
}

function Prompt({ title, value = '', placeholder, ok = 'OK', onSubmit, multiline, text }) {
  const [v, setV] = useState(value)
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(v); closeSheet() }}>
      <h3 class="sheet-title">{title}</h3>
      {text && <p class="dim sheet-text">{text}</p>}
      {multiline
        ? <textarea class="input" rows={4} autoFocus placeholder={placeholder} value={v} onInput={(e) => setV(e.target.value)} />
        : <input class="input" autoFocus placeholder={placeholder} value={v} onInput={(e) => setV(e.target.value)} />}
      <div class="sheet-actions">
        <button type="button" class="btn btn-gray" onClick={closeSheet}>Annuler</button>
        <button type="submit" class="btn btn-fill">{ok}</button>
      </div>
    </form>
  )
}

function Confirm({ title, text, ok = 'OK', danger, onOk }) {
  return (
    <>
      <h3 class="sheet-title">{title}</h3>
      {text && <p class="dim sheet-text">{text}</p>}
      <div class="sheet-actions">
        <button class="btn btn-gray" onClick={closeSheet}>Annuler</button>
        <button class={`btn ${danger ? 'btn-danger' : 'btn-fill'}`} onClick={() => { closeSheet(); onOk() }}>{ok}</button>
      </div>
    </>
  )
}

// Mauvaise version (fausse « exclu », version IA, live…) : on choisit la bonne vidéo YouTube,
// ou on colle un lien. Le choix est gardé et synchronisé.
function YtPick({ track: t }) {
  const [list, setList] = useState([])
  const [err, setErr] = useState('')
  const [link, setLink] = useState('')
  const cur = videoOf(t)
  const search = () => {
    setErr('')
    setList(null)
    searchVideos(t).then((results) => { setList(results); if (!results.length) setErr('Aucune vidéo trouvée.') }).catch((e) => { setErr(e.message); setList([]) })
  }
  const choose = (id) => {
    pickVideo(t, id)
    closeSheet()
    toast('Version changée', { icon: 'check-circle-fill' })
    if (current.value?.id === t.id) replay()
  }
  const paste = (e) => {
    e.preventDefault()
    const l = parseLink(link.trim())
    if (l?.type === 'youtube') choose(l.id)
    else toast('Ce n’est pas un lien YouTube')
  }
  return (
    <>
      <h3 class="sheet-title">Choisir la version</h3>
      <div class="sheet-track"><Artwork src={t.artwork} size={56} /><div><div class="b ellipsis">{t.title}</div><div class="dim ellipsis">{t.artist}{t.duration ? ' · ' + fmtTime(t.duration) : ''}</div></div></div>
      {list === null
        ? <div class="yt-pick-wait"><div class="spinner" /></div>
        : (
          <div class="pl-pick-list yt-pick-list">
            {err && <p class="dim sheet-text">{err}</p>}
            {!list.length && <p class="dim sheet-text">Colle un lien YouTube pour partager cette version avec la famille sans utiliser de crédit.</p>}
            {!list.length && ytEnabled() && !searchesOut() && <button class="btn btn-tinted btn-sm" onClick={search}>Chercher des versions · 1 recherche</button>}
            {list.map((c) => (
              <button class={`pl-pick yt-pick ${c.id === cur ? 'on' : ''}`} onClick={() => choose(c.id)}>
                <img class="yt-pick-img" src={`https://i.ytimg.com/vi/${c.id}/mqdefault.jpg`} alt="" loading="lazy" />
                <div class="pl-pick-txt">
                  <div class="yt-pick-title">{c.title}</div>
                  <div class="dim ellipsis">{c.channel}{c.dur ? ' · ' + fmtTime(c.dur) : ''}</div>
                  {(c.official || c.durOk || c.fake) && (
                    <div class="yt-pick-tags">
                      {c.official && <span class="good">Chaîne officielle</span>}
                      {c.durOk && <span class="good">Même durée</span>}
                      {c.fake && <span class="bad">Fausse version ?</span>}
                    </div>
                  )}
                </div>
                {c.id === cur && <Icon name="check-bold" size={18} />}
              </button>
            ))}
          </div>
        )}
      <form class="sheet-form yt-pick-form" onSubmit={paste}>
        <input class="input" placeholder="Ou colle un lien YouTube" value={link} onInput={(e) => setLink(e.target.value)} />
        <button type="submit" class="btn btn-fill" disabled={!link.trim()}>OK</button>
      </form>
    </>
  )
}

// Envoyer un titre à quelqu'un de la famille (avec sa vidéo : il l'écoute en entier sans recherche).
function SendTo({ track: t }) {
  const list = people.value.filter((p) => p.uid !== myUid())
  const send = async (p) => {
    const v = videoOf(t)
    try {
      await sendTrack(p.uid, { ...slim(t), ...(v && v !== '-' ? { yt: v, ytv: 2 } : {}) })
      toast(`Envoyé à ${p.name}`, { icon: 'paper-plane-tilt' })
      closeSheet()
    } catch { toast('Envoi impossible pour le moment') }
  }
  return (
    <>
      <h3 class="sheet-title">Envoyer « {t.title} » à…</h3>
      <div class="prof-list">
        {list.map((p) => (
          <button class="prof-row" onClick={() => send(p)}>
            <span class="prof-av">{(p.name || '?').slice(0, 1).toUpperCase()}</span>
            <span class="prof-txt"><b>{p.name || 'Sans prénom'}</b></span>
            <Icon name="paper-plane-tilt" size={18} class="dim2" />
          </button>
        ))}
      </div>
    </>
  )
}

const SHEETS = { help: HelpSheet, trackSettings: TrackSettings, background: Background, addToPlaylist: AddToPlaylist, openIn: OpenIn, prompt: Prompt, confirm: Confirm, ytPick: YtPick, sendTo: SendTo }
export const registerSheet = (type, comp) => { SHEETS[type] = comp }

function Sheet() {
  const s = sheet.value
  useEffect(() => {
    if (!s) return
    const k = (e) => e.key === 'Escape' && closeSheet()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [s])
  if (!s) return null
  const C = SHEETS[s.type]
  return (
    <div class="sheet-layer" onClick={closeSheet}>
      <div class={`sheet ${s.wide ? 'wide' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div class="sheet-grab" />
        <button class="sheet-close" onClick={closeSheet} aria-label="Fermer"><Icon name="x-bold" size={16} /></button>
        <C {...s} />
      </div>
    </div>
  )
}

function Toasts() {
  return (
    <div class="toasts" aria-live="polite">
      {pendingTrack.value && !toasts.value.length && (
        <div class="toast"><span>« {pendingTrack.value.title} » sera joué dès la fin de la pub.</span></div>
      )}
      {toasts.value.map((t) => (
        t.action
          ? <button class="toast toast-action" key={t.id} onClick={() => { closeToast(t.id); t.action.run() }}>{t.icon && <Icon name={t.icon} size={18} />}<span>{t.msg}</span><b class="toast-btn">{t.action.label}</b></button>
          : <div class="toast" key={t.id}>{t.icon && <Icon name={t.icon} size={18} />}<span>{t.msg}</span></div>
      ))}
    </div>
  )
}

export function Overlays() {
  return (<><Menu /><Sheet /><Toasts /></>)
}

// « Mauvaise version » : on passe à la bonne version suivante (gardée lors de la recherche, sans
// rien dépenser) ; s'il n'y en a plus, on ouvre le choix à la main.
export function reportBad(t) {
  const next = reportBadVersion(t)
  if (next) {
    toast('Version signalée : on passe à la suivante', { icon: 'check-circle-fill' })
    if (current.value?.id === t.id) replay()
  } else openSheet('ytPick', { track: t })
}
