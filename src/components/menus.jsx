import { signal } from '@preact/signals'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Artwork } from './ui.jsx'
import { toasts, toast, closeToast } from './toast.js'
import { go, href } from '../lib/router.js'
import { playNext, addToQueue, playList, removeFromQueue, current, replay } from '../lib/player.js'
import { ytEnabled, searchVideos, pickVideo, pickedVideo, reportBadVersion, undoBadVersion } from '../lib/youtube.js'
import {
  toggleLike, likes, isInLibrary, addToLibrary, removeFromLibrary, playlistList, addToPlaylist, createPlaylist,
  removeFromPlaylist, offline, deletePlaylist, toggleAlbum, isAlbumSaved, playlists, tracks, canDeleteShared
} from '../lib/store.js'
import { canDownload, download, removeDownload } from '../lib/downloads.js'
import { family, isFamilyMember, people, sendTrack, myUid } from '../lib/sync.js'
import { videoOf } from '../lib/player.js'
import { slim } from '../lib/store.js'
import { platformLinks, parseLink } from '../lib/sources/links.js'
import { isMobile, fmtTime } from '../lib/util.js'

export const menu = signal(null)
export const sheet = signal(null)

export const openSheet = (type, props = {}) => { menu.value = null; sheet.value = { type, ...props } }
export const closeSheet = () => { sheet.value = null }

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
    off && { icon: 'trash', label: t.src === 'local' ? 'Supprimer le fichier' : 'Supprimer le téléchargement', danger: true, run: () => removeDownload(t) },
    inLib && t.src !== 'local' && { icon: 'trash', label: 'Retirer de la bibliothèque', danger: true, run: () => { removeFromLibrary(t); toast('Retiré de la bibliothèque') } },
    ctx.playlistId && playlists.value[ctx.playlistId] && { icon: 'x', label: 'Retirer de cette playlist', danger: true, run: () => removeFromPlaylist(ctx.playlistId, ctx.index) },
    ctx.queue && { icon: 'x', label: 'Retirer de la file', run: () => removeFromQueue(ctx.index) },
    { sep: true },
    t.albumId?.startsWith('dz:') && { icon: 'vinyl-record', label: 'Aller à l’album', run: () => go('album/' + t.albumId) },
    t.artistId && !t.artistId.startsWith('lib:') && { icon: 'user', label: 'Aller à l’artiste', run: () => go('artist/' + t.artistId) },
    { icon: 'arrow-square-out', label: 'Ouvrir dans…', run: () => openSheet('openIn', { track: t }) },
    ytEnabled() && !['local', 'audius', 'youtube', 'jamendo', 'archive'].includes(t.src) && { icon: 'warning', label: 'Mauvaise version (remix, live…)', run: () => reportBad(t) },
    String((tracks.value[t.id] || t).ytBad || '') && { icon: 'arrow-u-up-left', label: 'Annuler « Mauvaise version »', run: () => { undoBadVersion(t); toast('Version d’origine remise', { icon: 'check-circle-fill' }); if (current.value?.id === t.id) replay() } },
    ytEnabled() && !['local', 'audius', 'youtube', 'jamendo', 'archive'].includes(t.src) && { icon: 'youtube-logo', label: 'Changer de version…', run: () => openSheet('ytPick', { track: t }) },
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

async function shareTrack(t) {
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

function OpenIn({ track: t }) {
  const links = platformLinks(t)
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
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')
  const [link, setLink] = useState('')
  const cur = pickedVideo(t) || tracks.value[t.id]?.yt || t.yt
  useEffect(() => { searchVideos(t).then(setList).catch((e) => { setErr(e.message); setList([]) }) }, [])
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
            {!err && !list.length && <p class="dim sheet-text">Aucune vidéo trouvée.</p>}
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

const SHEETS = { addToPlaylist: AddToPlaylist, openIn: OpenIn, prompt: Prompt, confirm: Confirm, ytPick: YtPick, sendTo: SendTo }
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
