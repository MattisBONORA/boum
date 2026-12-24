import { useEffect, useState } from 'preact/hooks'
import { signal } from '@preact/signals'
import { PageTitle, Icon, Card, TrackList, Empty, Btn, Artwork, Section, Segmented, BackBar } from '../components/ui.jsx'
import { libraryTracks, libraryAlbums, libraryArtists, playlistList, playlistTracks, createPlaylist, createSharedPlaylist, offline, tracks, likedTracks, famMe } from '../lib/store.js'
import { isFamilyMember, user } from '../lib/sync.js'
import { playList } from '../lib/player.js'
import { href, go, route } from '../lib/router.js'
import { importFiles } from '../lib/sources/local.js'
import { offlineStorage, storageEstimate } from '../lib/db.js'
import { fmtBytes, norm, plural } from '../lib/util.js'
import { openSheet } from '../components/menus.jsx'
import { toast } from '../components/toast.js'
import * as deezer from '../lib/sources/deezer.js'
import { DriveBox } from './DriveBox.jsx'
import { TransferBox } from './TransferBox.jsx'
import { parseLink } from '../lib/sources/links.js'

// ---------- Import de fichiers (partagé) ----------
export const importState = signal(null) // { i, n, name }
export function pickFiles() {
  const inp = document.createElement('input')
  inp.type = 'file'
  inp.accept = 'audio/*,.mp3,.m4a,.flac,.wav,.ogg,.opus,.aac'
  inp.multiple = true
  inp.onchange = () => runImport(inp.files)
  inp.click()
}
export async function runImport(files) {
  if (!files?.length) return
  importState.value = { i: 0, n: files.length, name: '' }
  try {
    const added = await importFiles(files, (i, n, name) => (importState.value = { i, n, name }))
    toast(added.length ? `${plural(added.length, 'titre importé', 'titres importés')} · dispo hors connexion` : 'Aucun fichier audio reconnu', { icon: 'check-circle-fill' })
  } catch (e) { toast('Import interrompu : ' + e.message) }
  importState.value = null
}

export function ImportBox() {
  const [over, setOver] = useState(false)
  const st = importState.value
  return (
    <div class={`import-drop ${over ? 'over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); runImport(e.dataTransfer.files) }}>
      <div class="set-ic" style={{ background: 'var(--accent)', width: 44, height: 44, borderRadius: 12 }}><Icon name="upload-simple" size={22} /></div>
      <div class="grow">
        <div class="b">Importer tes sons</div>
        <div class="dim small">{st ? `Import ${st.i + 1}/${st.n} · ${st.name}` : 'MP3, M4A, FLAC… depuis Fichiers ou iCloud Drive'}</div>
        {st && <div class="progress-line"><i style={{ width: (st.i / st.n) * 100 + '%' }} /></div>}
      </div>
      <Btn kind="tinted" class="btn-sm" onClick={pickFiles} disabled={!!st}>Choisir</Btn>
    </div>
  )
}

// ---------- Index de la bibliothèque ----------
export function Library() {
  const sub = route.value.params[0]
  if (sub === 'playlists') return <Playlists />
  if (sub === 'artists') return <Artists />
  if (sub === 'albums') return <Albums />
  if (sub === 'songs') return <Songs />
  if (sub === 'downloads') return <Downloads />
  const recent = libraryAlbums.value.slice(0, 12)
  const links = [
    ['library/playlists', 'playlist', 'Playlists'],
    ['library/artists', 'microphone-stage', 'Artistes'],
    ['library/albums', 'vinyl-record', 'Albums'],
    ['library/songs', 'music-note', 'Titres'],
    ['liked', 'heart', 'Coups de cœur'],
    ['library/downloads', 'arrow-circle-down', 'Sur cet appareil']
  ]
  return (
    <div class="view">
      <PageTitle right={<Btn kind="tinted" class="btn-sm" icon="upload-simple" onClick={pickFiles}>Importer</Btn>}>Bibliothèque</PageTitle>
      <nav class="lib-nav">
        {links.map(([to, ic, label]) => <a href={href(to)}><Icon name={ic} size={24} /><span>{label}</span><Icon name="caret-right" size={18} /></a>)}
      </nav>
      {importState.value && <div style={{ marginTop: 20 }}><ImportBox /></div>}
      {recent.length > 0 ? (
        <Section title="Ajoutés récemment">
          <div class="grid">{recent.map((a) => <Card item={a} kind="album" to={href('album/' + a.id)} />)}</div>
        </Section>
      ) : (
        <Empty icon="books" title="Ta bibliothèque est vide" text="Ajoute des titres depuis la recherche (+ ou ♥), ou importe tes propres fichiers audio.">
          <Btn icon="magnifying-glass" onClick={() => go('search')}>Rechercher de la musique</Btn>
        </Empty>
      )}
    </div>
  )
}

function Playlists() {
  const newPl = () => openSheet('prompt', { title: 'Nouvelle playlist', placeholder: 'Nom de la playlist', ok: 'Créer', onSubmit: (v) => go('playlist/' + createPlaylist(v.trim() || 'Nouvelle playlist')) })
  const importDz = () => openSheet('prompt', {
    title: 'Importer une playlist', text: 'Colle le lien d’une playlist Deezer (ou d’un album). Elle sera copiée dans ta bibliothèque.', placeholder: 'https://www.deezer.com/playlist/…', ok: 'Importer',
    onSubmit: async (v) => {
      const l = parseLink(v)
      if (l?.type !== 'deezer' || !['playlist', 'album'].includes(l.kind)) { toast('Lien Deezer de playlist ou d’album attendu'); return }
      try {
        const p = l.kind === 'playlist' ? await deezer.playlist(l.id) : await deezer.album(l.id)
        const id = createPlaylist(p.title, p.tracks, p.desc || '')
        toast(`« ${p.title} » importée (${p.tracks.length} titres)`, { icon: 'check-circle-fill' })
        go('playlist/' + id)
      } catch (e) { toast('Import impossible : ' + e.message) }
    }
  })
  const fam = isFamilyMember()
  const newFam = () => openSheet('prompt', { title: 'Nouvelle playlist de la famille', text: 'Tout le monde dans la famille la verra et pourra y ajouter des titres.', placeholder: 'Nom de la playlist', ok: 'Créer', onSubmit: (v) => { const id = createSharedPlaylist(v.trim() || 'Playlist de la famille', famMe().name || (user.value?.email || '').split('@')[0]); if (id) go('playlist/' + id) } })
  const card = (p) => {
    const tr = playlistTracks(p)
    return <Card item={{ ...p, title: p.name, artwork: p.cover, tracks: tr }} kind="playlist" to={href('playlist/' + p.id)} sub={(p.shared ? (p.by ? 'par ' + p.by + ' · ' : '') : '') + plural(tr.length, 'titre', 'titres')} onPlay={tr.length ? () => playList(tr, 0) : undefined} />
  }
  const famList = playlistList.value.filter((p) => p.shared)
  return (
    <div class="view">
      <BackBar />
      <PageTitle right={<Btn kind="tinted" class="btn-sm" icon="download-simple" onClick={importDz}>Importer</Btn>}>Playlists</PageTitle>
      {fam && (
        <>
          <h2 class="pl-section">Playlists de la famille</h2>
          <div class="grid">
            <a class="card new-pl-card" onClick={newFam} role="button"><div class="card-art"><Icon name="users" size={40} /></div><div class="card-title">Nouvelle playlist de la famille</div></a>
            {famList.map(card)}
          </div>
          {!famList.length && <p class="dim small pl-hint">Pour partager une de tes playlists : ouvre-la, touche « … » puis « Partager avec la famille ».</p>}
          <h2 class="pl-section">Mes playlists</h2>
        </>
      )}
      <div class="grid">
        <a class="card new-pl-card" onClick={newPl} role="button"><div class="card-art"><Icon name="plus-bold" size={40} /></div><div class="card-title">Nouvelle playlist</div></a>
        {likedTracks.value.length > 0 && <Card item={{ title: 'Coups de cœur', tracks: likedTracks.value }} kind="playlist" to={href('liked')} sub={plural(likedTracks.value.length, 'titre', 'titres')} />}
        {playlistList.value.filter((p) => !p.shared).map(card)}
      </div>
    </div>
  )
}

function Artists() {
  const list = libraryArtists.value
  return (
    <div class="view">
      <BackBar />
      <PageTitle>Artistes</PageTitle>
      {!list.length ? <Empty icon="microphone-stage" title="Aucun artiste" text="Les artistes des titres de ta bibliothèque apparaîtront ici." /> : (
        <div class="artist-list">
          {list.map((a) => (
            <a class="artist-row" href={href('artist/' + (a.id.startsWith('lib:') ? 'lib:' + a.name : a.id))}>
              <Artwork src={a.picture || a.artwork} round icon="user" />
              <div class="grow ellipsis">{a.name}</div>
              <span class="dim small">{a.count}</span>
              <Icon name="caret-right" size={16} class="dim2" />
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

function Albums() {
  const list = libraryAlbums.value
  return (
    <div class="view">
      <BackBar />
      <PageTitle>Albums</PageTitle>
      {!list.length ? <Empty icon="vinyl-record" title="Aucun album" text="Ajoute un album depuis sa page, ou des titres : leurs albums apparaîtront ici." /> : (
        <div class="grid">{list.map((a) => <Card item={a} kind="album" to={href('album/' + a.id)} />)}</div>
      )}
    </div>
  )
}

function Songs() {
  const [f, setF] = useState('')
  const [sort, setSort] = useState('added')
  let list = libraryTracks.value
  if (f) { const n = norm(f); list = list.filter((t) => norm(`${t.title} ${t.artist} ${t.album}`).includes(n)) }
  if (sort === 'title') list = [...list].sort((a, b) => a.title.localeCompare(b.title, 'fr'))
  if (sort === 'artist') list = [...list].sort((a, b) => a.artist.localeCompare(b.artist, 'fr'))
  return (
    <div class="view">
      <BackBar />
      <PageTitle>Titres</PageTitle>
      {!libraryTracks.value.length ? <Empty icon="music-note" title="Aucun titre" text="Ajoute des titres depuis la recherche, ou importe tes fichiers." /> : (
        <>
          <div class="lib-tools">
            <Btn icon="play-fill" prep={list[0]} class="btn-sm" onClick={() => playList(list, 0)}>Lire</Btn>
            <Btn icon="shuffle" shuffle={list} kind="tinted" class="btn-sm" onClick={() => playList(list, 0, { shuffle: true, random: true })}>Aléatoire</Btn>
            <input class="input" placeholder="Filtrer…" value={f} onInput={(e) => setF(e.target.value)} />
            <Segmented value={sort} onChange={setSort} options={[{ value: 'added', label: 'Récents' }, { value: 'title', label: 'Titre' }, { value: 'artist', label: 'Artiste' }]} />
          </div>
          <TrackList tracks={list} />
        </>
      )}
    </div>
  )
}

function Downloads() {
  const [est, setEst] = useState(null)
  const off = offline.value
  const list = Object.values(tracks.value).filter((t) => off.has(t.id)).sort((a, b) => (b.added || 0) - (a.added || 0))
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      const [audio, browser] = await Promise.all([
        offlineStorage(() => cancelled).catch(() => null), storageEstimate()
      ])
      if (!cancelled) setEst({ audio, browser, off })
    }, 250)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [off])
  const audio = est?.off === off ? est.audio : null
  return (
    <div class="view">
      <BackBar />
      <PageTitle>Sur cet appareil</PageTitle>
      <ImportBox />
      {user.value && isFamilyMember() && <DriveBox key={'drive-' + user.value.uid} />}
      <TransferBox key={user.value?.uid} />
      <div class="offline-storage">
        <strong>Audio hors connexion · {audio ? fmtBytes(audio.bytes) : est?.off === off ? 'taille indisponible' : 'calcul…'}</strong>
        {audio?.count > list.length && <p class="small">{plural(audio.count - list.length, 'fichier sans titre associé', 'fichiers sans titre associé')}</p>}
        {est?.browser.quota > 0 && <details class="dim small">
          <summary>Stockage du site dans ce navigateur</summary>
          Environ {fmtBytes(est.browser.used)} au total, fichiers audio, cache, pochettes et autres données du site compris.
          Le navigateur estime qu’il reste {fmtBytes(Math.max(0, est.browser.quota - est.browser.used))} disponibles pour le site.
        </details>}
      </div>
      {list.length ? (
        <Section title={plural(list.length, 'titre hors connexion', 'titres hors connexion')}>
          <div class="lib-tools">
            <Btn icon="play-fill" class="btn-sm" onClick={() => playList(list, 0, { audioOnly: true })}>Lire</Btn>
            <Btn icon="shuffle" kind="tinted" class="btn-sm" onClick={() => playList(list, 0, { shuffle: true, random: true, audioOnly: true })}>Aléatoire</Btn>
          </div>
          <TrackList tracks={list} />
        </Section>
      ) : (
        <Empty icon="arrow-circle-down" title={audio?.count ? 'Aucun titre associé' : 'Aucun titre hors connexion'} text="Importe tes fichiers, ou télécharge des titres Audius : ils se liront sans connexion, même écran verrouillé." />
      )}
    </div>
  )
}
