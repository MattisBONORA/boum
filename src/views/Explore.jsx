import { useState } from 'preact/hooks'
import { PageTitle, Section, Shelf, Card, ArtistCard, TrackGrid, TrackList, useAsync, ErrorBox, Loading, BackBar, Segmented } from '../components/ui.jsx'
import { route, href } from '../lib/router.js'
import { playList } from '../lib/player.js'
import * as deezer from '../lib/sources/deezer.js'
import * as audius from '../lib/sources/audius.js'

function GenreTiles() {
  const { data } = useAsync(() => deezer.genres(), [])
  if (!data) return null
  return (
    <Section title="Genres">
      <div class="genre-grid">
        {data.map((g) => <a class="genre-tile" href={href('genre/' + g.id + '?name=' + encodeURIComponent(g.name))}><img src={g.picture} alt="" loading="lazy" /><span>{g.name}</span></a>)}
      </div>
    </Section>
  )
}

function AudiusExplore() {
  const [g, setG] = useState('')
  const { data, error, loading, reload } = useAsync(() => audius.trending(g || undefined), [g])
  return (
    <Section title="Audius · gratuit et en entier" sub="Des artistes indépendants, lecture complète et téléchargement hors connexion">
      <div class="chips" style={{ marginBottom: 14 }}>
        {['', ...audius.GENRES].map((x) => <button class={`chip ${g === x ? 'on' : ''}`} onClick={() => setG(x)}>{x || 'Tout'}</button>)}
      </div>
      {error ? <ErrorBox error={error} retry={reload} /> : loading && !data ? <Loading /> : (
        <Shelf>{(data || []).map((t, i) => <Card item={t} sub={t.artist} onPlay={() => playList(data, i)} />)}</Shelf>
      )}
    </Section>
  )
}

export function Explore() {
  const rel = useAsync(() => deezer.releases(), [])
  const chart = useAsync(() => deezer.chart(0), [])
  return (
    <div class="view">
      <PageTitle>Explorer</PageTitle>
      {rel.error && <ErrorBox error={rel.error} retry={rel.reload} />}
      {rel.data && (
        <Section title="Dernières sorties">
          <Shelf>{rel.data.map((a) => <Card item={a} kind="album" to={href('album/' + a.id)} />)}</Shelf>
        </Section>
      )}
      {chart.data && (
        <Section title="Playlists à la une">
          <Shelf>{chart.data.playlists.map((p) => <Card item={p} kind="playlist" to={href('playlist/' + p.id)} sub={p.by} />)}</Shelf>
        </Section>
      )}
      <AudiusExplore />
      <GenreTiles />
    </div>
  )
}

export function Genre() {
  const id = route.value.params[0]
  const name = route.value.query.name || 'Genre'
  const { data, error, loading, reload } = useAsync(() => deezer.chart(id), [id])
  return (
    <div class="view">
      <BackBar title={name} />
      <PageTitle>{name}</PageTitle>
      {error && <ErrorBox error={error} retry={reload} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          {data.tracks.length > 0 && <Section title="Top titres"><TrackGrid tracks={data.tracks} /></Section>}
          {data.artists.length > 0 && <Section title="Artistes"><Shelf>{data.artists.map((a) => <ArtistCard a={a} />)}</Shelf></Section>}
          {data.albums.length > 0 && <Section title="Albums"><Shelf>{data.albums.map((a) => <Card item={a} kind="album" to={href('album/' + a.id)} />)}</Shelf></Section>}
          {data.playlists.length > 0 && <Section title="Playlists"><Shelf>{data.playlists.map((p) => <Card item={p} kind="playlist" to={href('playlist/' + p.id)} sub={p.by} />)}</Shelf></Section>}
        </>
      )}
    </div>
  )
}
