import { Artwork, Mosaic, Btn, IconBtn, Icon, TrackList, Section, Shelf, Card, useAsync, ErrorBox, Loading, Empty, BackBar } from '../components/ui.jsx'
import { route, href, go } from '../lib/router.js'
import { playList } from '../lib/player.js'
import {
  playlists, playlistTracks, updatePlaylist, createPlaylist, likedTracks, libraryAlbums, isAlbumSaved, toggleAlbum, addToLibrary, sharePlaylist
} from '../lib/store.js'
import { fmtDuration, plural, downloadFile } from '../lib/util.js'
import * as deezer from '../lib/sources/deezer.js'
import { openSheet, confirmDeletePlaylist, menu } from '../components/menus.jsx'
import { downloadMany, canDownload } from '../lib/downloads.js'
import { toast } from '../components/toast.js'
import { isFamilyMember, user } from '../lib/sync.js'
const myName = () => (user.value?.email || '').split('@')[0]

export function CollHeader({ kind, title, art, artTracks, artist, artistId, meta, desc, list, actions = [], extra }) {
  const total = list.reduce((s, t) => s + (t.duration || 0), 0)
  return (
    <>
      <div class="coll-glow">{(art || artTracks?.[0]?.artwork) && <img src={art || artTracks[0].artwork} alt="" />}</div>
      <div class="coll-head">
        <div class="coll-art">{art ? <Artwork src={art} eager /> : <Mosaic tracks={artTracks || list} />}</div>
        <div class="coll-info">
          {kind && <div class="coll-kind">{kind}</div>}
          <h1 class="coll-title">{title}</h1>
          {artist && (artistId ? <a class="coll-artist ellipsis" href={href('artist/' + artistId)}>{artist}</a> : <div class="coll-artist ellipsis">{artist}</div>)}
          <div class="coll-meta">{[meta, list.length ? plural(list.length, 'titre', 'titres') : null, total ? fmtDuration(total) : null].filter(Boolean).join(' · ')}</div>
          {desc && <div class="coll-desc">{desc}</div>}
          <div class="coll-actions">
            <Btn icon="play-fill" kind="tinted" onClick={() => playList(list, 0)} disabled={!list.length}>Lire</Btn>
            <Btn icon="shuffle" kind="tinted" onClick={() => playList(list, 0, { shuffle: true, random: true })} disabled={!list.length}>Aléatoire</Btn>
            <div class="coll-more">{actions.map((a) => <IconBtn icon={a.icon} label={a.label} onClick={a.run} active={a.active} />)}</div>
          </div>
          {extra}
        </div>
      </div>
    </>
  )
}

function exportPlaylist(name, list) {
  const csv = 'Title,Artist,Album\n' + list.map((t) => [t.title, t.artist, t.album || ''].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n')
  const txt = list.map((t) => `${t.artist} - ${t.title}`).join('\n')
  openSheet('exportPl', { name, csv, txt })
}

// ---------- Album ----------
export function Album() {
  const id = route.value.params[0] || ''
  if (id.startsWith('lib:')) {
    const a = libraryAlbums.value.find((x) => x.id === id)
    if (!a) return <div class="view"><BackBar /><Empty title="Album introuvable" /></div>
    const list = [...a.tracks].sort((x, y) => (x.trackNo || 99) - (y.trackNo || 99))
    return (
      <div class="view">
        <BackBar />
        <CollHeader kind="Album" title={a.title} art={a.artwork} artist={a.artist} meta="Dans ta bibliothèque" list={list} />
        <TrackList tracks={list} numbered showAlbum={false} />
      </div>
    )
  }
  return <DzAlbum id={id} />
}

function DzAlbum({ id }) {
  const { data: a, error, loading, reload } = useAsync(() => deezer.album(id), [id])
  const more = useAsync(() => (a?.artistId ? deezer.artist(a.artistId) : null), [a?.artistId])
  if (error) return <div class="view"><BackBar /><ErrorBox error={error} retry={reload} /></div>
  if (loading || !a) return <div class="view"><BackBar /><Loading /></div>
  const saved = isAlbumSaved(a.id)
  const others = (more.data?.albums || []).filter((x) => x.id !== a.id).slice(0, 14)
  return (
    <div class="view">
      <BackBar title={a.title} />
      <CollHeader kind={a.type === 'single' ? 'Single' : a.type === 'ep' ? 'EP' : 'Album'} title={a.title} art={a.artwork} artist={a.artist} artistId={a.artistId}
        meta={[a.genre, a.year].filter(Boolean).join(' · ')} list={a.tracks}
        actions={[
          { icon: saved ? 'check-circle-fill' : 'plus-bold', label: saved ? 'Dans ta bibliothèque' : 'Ajouter à la bibliothèque', active: saved, run: () => toast(toggleAlbum(a, a.tracks) ? 'Album ajouté à ta bibliothèque' : 'Album retiré') },
          { icon: 'playlist', label: 'Ajouter à une playlist', run: () => openSheet('addToPlaylist', { tracks: a.tracks }) },
          { icon: 'lightning', label: 'Blind test sur cet album', run: () => go('blindtest?source=album:' + a.id) }
        ]} />
      <TrackList tracks={a.tracks} numbered showAlbum={false} />
      <div class="coll-foot">{a.date && new Date(a.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}<br />{a.label && `℗ ${a.label}`}</div>
      {others.length > 0 && <Section title={`Plus de ${a.artist}`}><Shelf>{others.map((x) => <Card item={x} kind="album" to={href('album/' + x.id)} sub={x.year} />)}</Shelf></Section>}
    </div>
  )
}

// ---------- Playlist ----------
export function Playlist() {
  const id = route.value.params[0] || ''
  if (id.startsWith('dz:')) return <DzPlaylist id={id} />
  const p = playlists.value[id]
  if (!p) return <div class="view"><BackBar /><Empty icon="playlist" title="Playlist introuvable" text="Elle a peut-être été supprimée." /></div>
  const list = playlistTracks(p)
  const edit = () => openSheet('prompt', { title: 'Renommer la playlist', value: p.name, ok: 'Enregistrer', onSubmit: (v) => v.trim() && updatePlaylist(p.id, { name: v.trim() }) })
  const editDesc = () => openSheet('prompt', { title: 'Description', value: p.desc || '', multiline: true, ok: 'Enregistrer', onSubmit: (v) => updatePlaylist(p.id, { desc: v.trim() }) })
  const more = (e) => {
    menu.value = {
      x: e.clientX, y: e.clientY, head: { art: list[0]?.artwork, title: p.name, sub: plural(list.length, 'titre', 'titres') },
      items: [
        { icon: 'pencil-simple', label: 'Renommer', run: edit },
        { icon: 'quotes', label: 'Modifier la description', run: editDesc },
        !p.shared && isFamilyMember() && { icon: 'users', label: 'Partager avec la famille', run: () => { const nid = sharePlaylist(p.id, myName()); if (nid) { toast('Playlist partagée avec la famille', { icon: 'check-circle-fill' }); go('playlist/' + nid) } } },
        list.some(canDownload) && { icon: 'arrow-circle-down', label: `Disponible hors connexion (${list.filter(canDownload).length} titre${list.filter(canDownload).length > 1 ? 's' : ''})`, run: () => { downloadMany(list); if (list.some((t) => !canDownload(t) && t.src !== 'local')) toast('Les titres qui passent par YouTube ne peuvent pas être enregistrés : seuls ceux de musique libre le sont') } },
        { icon: 'export', label: 'Exporter vers Spotify, Apple Music…', run: () => exportPlaylist(p.name, list) },
        { icon: 'lightning', label: 'Blind test avec cette playlist', run: () => go('blindtest?source=playlist:' + p.id) },
        { sep: true },
        { icon: 'trash', label: 'Supprimer la playlist', danger: true, run: () => confirmDeletePlaylist(p) }
      ].filter(Boolean)
    }
  }
  return (
    <div class="view">
      <BackBar title={p.name} />
      <CollHeader kind={p.shared ? 'Playlist de la famille' : 'Playlist'} title={p.name} art={p.cover} artTracks={list} meta={(p.shared ? 'Partagée' + (p.by ? ' par ' + p.by : '') + ' · ' : '') + (p.updated ? 'Modifiée le ' + new Date(p.updated).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '')} desc={p.desc} list={list}
        actions={[{ icon: 'pencil-simple', label: 'Renommer', run: edit }, { icon: 'export', label: 'Exporter', run: () => exportPlaylist(p.name, list) }, { icon: 'dots-three-bold', label: 'Plus', run: more }]}
        extra={<div class="mobile-only" style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 8 }}><Btn kind="gray" class="btn-sm" icon="dots-three-bold" onClick={more}>Options</Btn></div>} />
      {list.length ? <TrackList tracks={list} ctx={{ playlistId: p.id }} /> : (
        <Empty icon="music-notes" title="Playlist vide" text="Ajoute des titres depuis la recherche : touche « … » puis « Ajouter à une playlist ».">
          <Btn icon="magnifying-glass" onClick={() => go('search')}>Chercher des titres</Btn>
        </Empty>
      )}
    </div>
  )
}

function DzPlaylist({ id }) {
  const { data: p, error, loading, reload } = useAsync(() => deezer.playlist(id), [id])
  if (error) return <div class="view"><BackBar /><ErrorBox error={error} retry={reload} /></div>
  if (loading || !p) return <div class="view"><BackBar /><Loading /></div>
  const copy = () => { const nid = createPlaylist(p.title, p.tracks, p.desc || ''); toast('Playlist ajoutée à ta bibliothèque', { icon: 'check-circle-fill' }); go('playlist/' + nid) }
  return (
    <div class="view">
      <BackBar title={p.title} />
      <CollHeader kind="Playlist" title={p.title} art={p.artwork} artist={p.by} meta={p.fans ? `${p.fans.toLocaleString('fr-FR')} fans` : ''} desc={p.desc} list={p.tracks}
        actions={[
          { icon: 'plus-bold', label: 'Ajouter à ma bibliothèque', run: copy },
          { icon: 'lightning', label: 'Blind test avec cette playlist', run: () => go('blindtest?source=playlist:' + p.id) },
          { icon: 'export', label: 'Exporter', run: () => exportPlaylist(p.title, p.tracks) }
        ]}
        extra={<div class="mobile-only" style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 8 }}><Btn kind="gray" class="btn-sm" icon="plus" onClick={copy}>Ajouter</Btn><Btn kind="gray" class="btn-sm" icon="lightning" onClick={() => go('blindtest?source=playlist:' + p.id)}>Blind test</Btn></div>} />
      <TrackList tracks={p.tracks} />
    </div>
  )
}

// ---------- Coups de cœur ----------
export function Liked() {
  const list = likedTracks.value
  return (
    <div class="view">
      <BackBar title="Coups de cœur" />
      <div class="coll-head">
        <div class="coll-art"><div class="art" style={{ background: 'linear-gradient(135deg, var(--accent), #ff9f5a)', display: 'grid', placeItems: 'center', borderRadius: 12 }}><Icon name="heart-fill" size={90} /></div></div>
        <div class="coll-info">
          <div class="coll-kind">Playlist</div>
          <h1 class="coll-title">Coups de cœur</h1>
          <div class="coll-meta">{plural(list.length, 'titre', 'titres')}</div>
          <div class="coll-actions">
            <Btn icon="play-fill" kind="tinted" onClick={() => playList(list, 0)} disabled={!list.length}>Lire</Btn>
            <Btn icon="shuffle" kind="tinted" onClick={() => playList(list, 0, { shuffle: true, random: true })} disabled={!list.length}>Aléatoire</Btn>
          </div>
        </div>
      </div>
      {list.length ? <TrackList tracks={list} /> : <Empty icon="heart" title="Aucun coup de cœur" text="Touche ♥ sur un titre pour le retrouver ici." />}
    </div>
  )
}

// Feuille d'export (enregistrée dans app.jsx)
export function ExportSheet({ name, csv, txt }) {
  return (
    <>
      <h3 class="sheet-title">Exporter « {name} »</h3>
      <p class="dim sheet-text">Pour recréer cette playlist sur Spotify, Apple Music, Deezer ou YouTube Music : télécharge le fichier, puis importe-le sur TuneMyMusic (gratuit), qui l’ajoute à ton compte.</p>
      <div class="openin">
        <button class="openin-btn" onClick={() => downloadFile(`${name}.csv`, csv, 'text/csv')}><Icon name="download-simple" size={22} /><span>Télécharger le fichier (.csv)</span></button>
        <button class="openin-btn" onClick={async () => { try { await navigator.clipboard.writeText(txt); toast('Liste copiée') } catch { toast('Copie impossible') } }}><Icon name="copy" size={22} /><span>Copier la liste des titres</span></button>
        <a class="openin-btn" href="https://www.tunemymusic.com/fr/transfer" target="_blank" rel="noopener"><Icon name="arrow-square-out" size={22} /><span>Ouvrir TuneMyMusic</span></a>
      </div>
    </>
  )
}
