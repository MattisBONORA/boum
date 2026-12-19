import { useEffect, useRef, useState } from 'preact/hooks'
import { Section, Shelf, Card, ArtistCard, TrackList, Icon, Artwork, useAsync, ErrorBox, Spinner, Segmented, Empty, Btn } from '../components/ui.jsx'
import { route, href, go, replace } from '../lib/router.js'
import { libraryTracks, playlistList, addToLibrary, upsertTrack } from '../lib/store.js'
import { playList } from '../lib/player.js'
import { norm, debounce } from '../lib/util.js'
import { db } from '../lib/db.js'
import * as deezer from '../lib/sources/deezer.js'
import * as audius from '../lib/sources/audius.js'
import { parseLink, oembed } from '../lib/sources/links.js'
import { toast } from '../components/toast.js'

const recentKey = 'recent-searches'

function Genres() {
  const { data } = useAsync(() => deezer.genres(), [])
  if (!data) return null
  return (
    <Section title="Parcourir les genres">
      <div class="genre-grid">
        {data.map((g) => (
          <a class="genre-tile" href={href('genre/' + g.id + '?name=' + encodeURIComponent(g.name))}>
            <img src={g.picture} alt="" loading="lazy" /><span>{g.name}</span>
          </a>
        ))}
      </div>
    </Section>
  )
}

function LinkResult({ link }) {
  const [busy, setBusy] = useState(false)
  const label = { youtube: 'Lien YouTube', soundcloud: 'Lien SoundCloud', deezer: 'Lien Deezer', spotify: 'Lien Spotify', apple: 'Lien Apple Music', audius: 'Lien Audius' }[link.type]
  const act = async () => {
    setBusy(true)
    try {
      if (link.type === 'deezer') {
        if (link.kind === 'track') { const t = await deezer.track(link.id); playList([t], 0); addToLibrary(t); toast('Ajouté à ta bibliothèque') }
        else go(`${link.kind}/${link.id}`)
      } else if (link.type === 'youtube') {
        const d = await oembed(link.url)
        const [artist, title] = d.title.includes(' - ') ? d.title.split(' - ', 2) : [d.author_name, d.title]
        const t = { id: 'yt:' + link.id, src: 'youtube', yt: link.id, title: title.replace(/\(.*?(clip|video|audio).*?\)/i, '').trim(), artist: artist.trim(), artwork: `https://i.ytimg.com/vi/${link.id}/hqdefault.jpg`, link: link.url }
        upsertTrack(t, { added: Date.now() })
        playList([t], 0)
        toast('Ajouté à ta bibliothèque')
      } else {
        // SoundCloud / Spotify / Apple : on récupère le titre puis on le cherche dans le catalogue
        const d = await oembed(link.url).catch(() => null)
        const q = d ? (d.title || '').replace(/ by /i, ' ') : ''
        if (!q) throw new Error('Lien non reconnu')
        replace('search?q=' + encodeURIComponent(q))
      }
    } catch (e) { toast(e.message || 'Lien non reconnu') }
    setBusy(false)
  }
  return (
    <div class="link-card">
      <div class="link-card-ic"><Icon name={link.type === 'youtube' ? 'youtube-logo' : 'link'} size={22} /></div>
      <div><div class="b">{label} détecté</div><div class="dim small">{link.type === 'youtube' ? 'À écouter en entier dans Boum' : link.type === 'deezer' ? 'Ouvrir dans Boum' : 'Trouver ce titre dans le catalogue'}</div></div>
      <Btn kind="fill" class="btn-sm" onClick={act} disabled={busy}>{busy ? '…' : link.type === 'youtube' ? 'Ajouter et écouter' : 'Ouvrir'}</Btn>
    </div>
  )
}

function CatalogResults({ q }) {
  const { data, error, loading, reload } = useAsync(() => deezer.search(q), [q])
  if (error) return <ErrorBox error={error} retry={reload} />
  if (loading && !data) return <div class="loading-page"><Spinner /></div>
  if (!data) return null
  const top = data.artists[0] && norm(data.artists[0].name) === norm(q) ? { kind: 'artist', item: data.artists[0] } : data.tracks[0] ? { kind: 'track', item: data.tracks[0] } : null
  if (!data.tracks.length && !data.albums.length && !data.artists.length) return <Empty icon="magnifying-glass" title="Aucun résultat" text={`Rien trouvé pour « ${q} ». Vérifie l’orthographe ou essaie Audius.`} />
  return (
    <>
      {top && (
        <Section title="Meilleur résultat">
          <div class="top-result">
            <div class="top-card" onClick={() => top.kind === 'artist' ? go('artist/' + top.item.id) : playList(data.tracks, 0)}>
              <Artwork src={top.kind === 'artist' ? top.item.picture : top.item.artwork} round={top.kind === 'artist'} />
              <div><h3 class="ellipsis">{top.item.name || top.item.title}</h3><div class="dim">{top.kind === 'artist' ? 'Artiste' : `Titre · ${top.item.artist}`}</div></div>
            </div>
            <TrackList tracks={data.tracks.slice(0, 4)} />
          </div>
        </Section>
      )}
      <Section title="Titres"><TrackList tracks={data.tracks} limit={12} /></Section>
      {data.artists.length > 0 && <Section title="Artistes"><Shelf>{data.artists.map((a) => <ArtistCard a={a} />)}</Shelf></Section>}
      {data.albums.length > 0 && <Section title="Albums"><Shelf>{data.albums.map((a) => <Card item={a} kind="album" to={href('album/' + a.id)} sub={`${a.artist}${a.year ? ' · ' + a.year : ''}`} />)}</Shelf></Section>}
      {data.playlists.length > 0 && <Section title="Playlists"><Shelf>{data.playlists.map((p) => <Card item={p} kind="playlist" to={href('playlist/' + p.id)} sub={p.by} />)}</Shelf></Section>}
    </>
  )
}

function AudiusResults({ q }) {
  const { data, error, loading, reload } = useAsync(() => audius.search(q, 40), [q])
  if (error) return <ErrorBox error={error} retry={reload} />
  if (loading && !data) return <div class="loading-page"><Spinner /></div>
  if (!data?.length) return <Empty icon="magnifying-glass" title="Aucun résultat sur Audius" text="Audius regroupe surtout des artistes indépendants (électro, rap, lo-fi…)." />
  return <Section title="Titres complets · Audius" sub="Lecture intégrale gratuite, téléchargeables pour l’écoute hors connexion"><TrackList tracks={data} /></Section>
}

function LibraryResults({ q }) {
  const n = norm(q)
  const t = libraryTracks.value.filter((x) => norm(`${x.title} ${x.artist} ${x.album}`).includes(n))
  const p = playlistList.value.filter((x) => norm(x.name).includes(n))
  if (!t.length && !p.length) return <Empty icon="books" title="Rien dans ta bibliothèque" text="Essaie l’onglet Catalogue pour chercher partout." />
  return (
    <>
      {p.length > 0 && <Section title="Playlists"><Shelf>{p.map((x) => <Card item={{ ...x, title: x.name }} kind="playlist" to={href('playlist/' + x.id)} sub={`${x.items.length} titres`} />)}</Shelf></Section>}
      {t.length > 0 && <Section title="Titres"><TrackList tracks={t} /></Section>}
    </>
  )
}

export function Search() {
  const q0 = route.value.query.q || ''
  const [q, setQ] = useState(q0)
  const [tab, setTab] = useState(route.value.query.tab || 'catalog')
  const [recent, setRecent] = useState([])
  const input = useRef()
  useEffect(() => { db.kvGet(recentKey).then((r) => setRecent(r || [])) }, [])
  useEffect(() => { setQ(route.value.query.q || '') }, [route.value.query.q])
  useEffect(() => { if (!q0 && matchMedia('(min-width: 900px)').matches) input.current?.focus() }, [])
  const commit = useRef(debounce((v) => replace('search' + (v ? '?q=' + encodeURIComponent(v) : '')), 350)).current
  const saveRecent = (v) => {
    if (!v.trim()) return
    const r = [v.trim(), ...recent.filter((x) => x !== v.trim())].slice(0, 10)
    setRecent(r); db.kvSet(recentKey, r)
  }
  const term = (route.value.query.q || '').trim()
  const link = term ? parseLink(term) : null
  return (
    <div class="view">
      <div class="page-title" style={{ paddingBottom: 6 }}><h1>Recherche</h1></div>
      <div class="search-bar">
        <form class="search-field" onSubmit={(e) => { e.preventDefault(); commit(q); saveRecent(q); input.current?.blur() }}>
          <Icon name="magnifying-glass-bold" size={18} />
          <input ref={input} class="input" type="search" enterkeyhint="search" placeholder="Artistes, titres, albums, liens…" value={q}
            onInput={(e) => { setQ(e.target.value); commit(e.target.value) }} onBlur={() => saveRecent(q)} />
          {q && <button type="button" class="search-clear" onClick={() => { setQ(''); commit(''); input.current?.focus() }} aria-label="Effacer"><Icon name="x-bold" size={12} /></button>}
        </form>
        {term && !link && (
          <div class="search-tabs">
            <Segmented value={tab} onChange={setTab} options={[{ value: 'catalog', label: 'Catalogue' }, { value: 'audius', label: 'Audius' }, { value: 'library', label: 'Ma bibliothèque' }]} />
          </div>
        )}
      </div>
      {link && <LinkResult link={link} />}
      {!term && (
        <>
          {recent.length > 0 && (
            <Section title="Recherches récentes">
              <div class="chips">{recent.map((r) => <button class="chip" onClick={() => { setQ(r); replace('search?q=' + encodeURIComponent(r)) }}>{r}</button>)}</div>
            </Section>
          )}
          <Genres />
        </>
      )}
      {term && !link && tab === 'catalog' && <CatalogResults q={term} />}
      {term && !link && tab === 'audius' && <AudiusResults q={term} />}
      {term && !link && tab === 'library' && <LibraryResults q={term} />}
    </div>
  )
}
