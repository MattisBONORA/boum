import { useState } from 'preact/hooks'
import { PageTitle, Section, Shelf, Card, ArtistCard, TrackGrid, TrackList, useAsync, ErrorBox, Loading, BackBar, Segmented } from '../components/ui.jsx'
import { route, href } from '../lib/router.js'
import { playNow, playList } from '../lib/player.js'
import { Btn } from '../components/ui.jsx'
import { CATEGORY_GROUPS, categoryById, topCategories } from '../lib/categories.js'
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

// ---------- Catégories : ambiances, styles, époques ----------
const Tile = ({ c }) => (
  <a class="cat-tile" href={href('cat/' + c.id)} style={{ background: `linear-gradient(140deg, ${c.c[0]}, ${c.c[1]})` }}>
    <span>{c.label}</span>
  </a>
)
export function CategoryTiles({ groups = CATEGORY_GROUPS }) {
  return groups.map((g) => (
    <Section title={g.title}>
      <div class="cat-grid">{g.items.map((c) => <Tile c={c} />)}</div>
    </Section>
  ))
}
// Page Rechercher : une seule grille courte, le reste dans Explorer.
export function BrowseTiles() {
  return (
    <Section title="Parcourir" right={<a class="see-all" href={href('explore')}>Tout voir</a>}>
      <div class="cat-grid">{topCategories().map((c) => <Tile c={c} />)}</div>
    </Section>
  )
}

// Radios à thème de Deezer (des dizaines d'ambiances, avec leur image)
export function RadioTiles({ max = 24 }) {
  const { data } = useAsync(() => deezer.radios(), [])
  const [n, setN] = useState(max)
  if (!data?.length) return null
  return (
    <Section title="Radios et ambiances">
      <div class="genre-grid">
        {data.slice(0, n).map((r) => <a class="genre-tile" href={href('radio/' + r.id + '?name=' + encodeURIComponent(r.title))}>{r.picture && <img src={r.picture} alt="" loading="lazy" />}<span>{r.title}</span></a>)}
      </div>
      {data.length > n && <button class="btn btn-gray btn-sm more-btn" onClick={() => setN(n + 24)}>Afficher plus ({data.length - n})</button>}
    </Section>
  )
}

// Page d'une catégorie
export function Category() {
  const c = categoryById(route.value.params[0]) || { label: 'Catégorie', q: route.value.params[0] || '', pl: [] }
  // Les titres : ceux des deux premières playlists de la catégorie, en alternance, sans doublon.
  const tr = useAsync(async () => {
    if (!c.pl?.length) return deezer.searchTracks(c.q, 50)
    const lists = await Promise.all(c.pl.slice(0, 2).map((id) => deezer.playlist(id).then((p) => p.tracks).catch(() => [])))
    const seen = new Set()
    const out = []
    for (let i = 0; out.length < 100 && i < Math.max(...lists.map((l) => l.length)); i++) {
      for (const l of lists) {
        const t = l[i]
        const key = t && (t.title + '|' + t.artist).toLowerCase()
        if (t && !seen.has(key)) { seen.add(key); out.push(t) }
      }
    }
    return out
  }, [c.id])
  const pl = useAsync(() => c.pl?.length
    ? Promise.all(c.pl.map((id) => deezer.playlistInfo(id).catch(() => null))).then((a) => a.filter(Boolean))
    : deezer.searchPlaylists(c.q, 16), [c.id])
  const list = (tr.data || []).filter((t) => t.preview || t.duration)
  return (
    <div class="view">
      <BackBar title={c.label} />
      <div class="cat-hero" style={c.c ? { background: `linear-gradient(140deg, ${c.c[0]}, ${c.c[1]})` } : null}>
        <h1>{c.label}</h1>
        {list.length > 0 && <div class="row"><Btn icon="play-fill" prep={list[0]} kind="white" onClick={() => playList(list, 0)}>Lire</Btn><Btn icon="shuffle" shuffle={list} kind="gray" onClick={() => playList(list, 0, { shuffle: true, random: true })}>Aléatoire</Btn></div>}
      </div>
      {tr.error && <ErrorBox error={tr.error} retry={tr.reload} />}
      {tr.loading && !tr.data && <Loading />}
      {list.length > 0 && <Section title="Titres"><div class="artist-top"><TrackList tracks={list.slice(0, 12)} /></div></Section>}
      {pl.data?.length > 0 && <Section title="Playlists"><Shelf>{pl.data.map((p) => <Card item={p} kind="playlist" to={href('playlist/' + p.id)} sub={p.by} />)}</Shelf></Section>}
      {list.length > 12 && <Section title="Et aussi"><div class="artist-top"><TrackList tracks={list.slice(12)} /></div></Section>}
    </div>
  )
}

// Page d'une radio Deezer
export function RadioPage() {
  const id = route.value.params[0]
  const name = route.value.query.name || 'Radio'
  const { data, error, loading, reload } = useAsync(() => deezer.radioTracks(id, 60), [id])
  return (
    <div class="view">
      <BackBar title={name} />
      <PageTitle>{name}</PageTitle>
      {error && <ErrorBox error={error} retry={reload} />}
      {loading && !data && <Loading />}
      {data?.length > 0 && (
        <>
          <div class="row" style={{ marginBottom: 18 }}><Btn icon="play-fill" prep={data[0]} kind="tinted" onClick={() => playList(data, 0)}>Lire</Btn><Btn icon="shuffle" shuffle={data} kind="tinted" onClick={() => playList(data, 0, { shuffle: true, random: true })}>Aléatoire</Btn><Btn icon="arrows-clockwise" kind="gray" onClick={reload}>D’autres titres</Btn></div>
          <div class="artist-top"><TrackList tracks={data} /></div>
        </>
      )}
    </div>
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
        <Shelf>{(data || []).map((t, i) => <Card item={t} sub={t.artist} onPlay={() => playNow(t)} />)}</Shelf>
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
      <CategoryTiles groups={CATEGORY_GROUPS.slice(0, 1)} />
      {rel.error && <ErrorBox error={rel.error} retry={rel.reload} />}
      {rel.data?.length > 0 && (
        <Section title="Dernières sorties">
          <Shelf>{rel.data.map((a) => <Card item={a} kind="album" to={href('album/' + a.id)} />)}</Shelf>
        </Section>
      )}
      {chart.data && (
        <Section title="Playlists à la une">
          <Shelf>{chart.data.playlists.map((p) => <Card item={p} kind="playlist" to={href('playlist/' + p.id)} sub={p.by} />)}</Shelf>
        </Section>
      )}
      <CategoryTiles groups={CATEGORY_GROUPS.slice(1)} />
      <GenreTiles />
      <RadioTiles />
      <AudiusExplore />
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
