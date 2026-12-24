import { Icon, TrackList, Section, Shelf, Card, ArtistCard, useAsync, ErrorBox, Loading, Empty, BackBar, Btn, usePagePrep, hoverProps } from '../components/ui.jsx'
import { route, href, go } from '../lib/router.js'
import { playList } from '../lib/player.js'
import { libraryTracks } from '../lib/store.js'
import * as deezer from '../lib/sources/deezer.js'
import * as audius from '../lib/sources/audius.js'
import { plural } from '../lib/util.js'
import { useState } from 'preact/hooks'

function Hero({ name, picture, sub, onPlay, prep }) {
  usePagePrep(prep)
  return (
    <div class="artist-hero">
      {picture && <img src={picture} alt="" />}
      <div style={{ flex: 1 }}>
        <h1>{name}</h1>
        {sub && <div class="artist-sub">{sub}</div>}
      </div>
      {onPlay && <button class="hero-play" {...hoverProps(prep)} onClick={onPlay} aria-label="Lire"><Icon name="play-fill" size={26} /></button>}
    </div>
  )
}

export function Artist() {
  const id = route.value.params[0] || ''
  if (id.startsWith('au:')) return <AudiusArtist id={id} />
  if (id.startsWith('lib:')) return <LibArtist name={id.slice(4)} />
  return <DzArtist id={id} />
}

function DzArtist({ id }) {
  const { data: a, error, loading, reload } = useAsync(() => deezer.artist(id), [id])
  const [topN, setTopN] = useState(20)
  if (error) return <div class="view"><BackBar /><ErrorBox error={error} retry={reload} /></div>
  if (loading || !a) return <div class="view"><BackBar /><Loading /></div>
  const albums = a.albums.filter((x) => x.type === 'album')
  const singles = a.albums.filter((x) => x.type !== 'album')
  const mine = libraryTracks.value.filter((t) => t.artistId === a.id)
  return (
    <div class="view has-hero">
      <BackBar />
      <Hero name={a.name} picture={a.picture} sub={a.fans ? `${a.fans.toLocaleString('fr-FR')} fans` : ''} prep={a.top?.[0]} onPlay={() => playList(a.top, 0)} />
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Btn icon="shuffle" kind="tinted" class="btn-sm" onClick={() => deezer.radioFor(a.id).then((r) => playList(r, 0))}>Radio de l’artiste</Btn>
        <Btn icon="lightning" kind="tinted" class="btn-sm" onClick={() => go('blindtest?source=artist:' + a.id)}>Blind test {a.name}</Btn>
      </div>
      <Section title="Titres populaires">
        <div class="artist-top"><TrackList tracks={a.top.slice(0, topN)} showAlbum={false} /></div>
        {a.top.length > topN && <button class="btn btn-gray btn-sm more-btn" onClick={() => setTopN(topN + 20)}>Afficher plus</button>}
      </Section>
      {albums.length > 0 && <Section title="Albums"><Shelf>{albums.map((x) => <Card item={x} kind="album" to={href('album/' + x.id)} sub={x.year} />)}</Shelf></Section>}
      {singles.length > 0 && <Section title="Singles et EP"><Shelf>{singles.map((x) => <Card item={x} kind="album" to={href('album/' + x.id)} sub={x.year} />)}</Shelf></Section>}
      {mine.length > 0 && <Section title="Dans ta bibliothèque"><TrackList tracks={mine} /></Section>}
      {a.related.length > 0 && <Section title="Artistes similaires"><Shelf>{a.related.map((x) => <ArtistCard a={x} />)}</Shelf></Section>}
    </div>
  )
}

function AudiusArtist({ id }) {
  const u = useAsync(() => audius.user(id), [id])
  const t = useAsync(() => audius.userTracks(id), [id])
  if (u.error) return <div class="view"><BackBar /><ErrorBox error={u.error} retry={u.reload} /></div>
  if (!u.data) return <div class="view"><BackBar /><Loading /></div>
  const list = t.data || []
  return (
    <div class="view has-hero">
      <BackBar />
      <Hero name={u.data.name} picture={u.data.cover || u.data.picture} sub={`Audius · ${(u.data.fans || 0).toLocaleString('fr-FR')} abonnés · titres complets gratuits`} onPlay={list.length ? () => playList(list, 0) : null} />
      {u.data.bio && <p class="dim" style={{ maxWidth: 680, lineHeight: 1.5 }}>{u.data.bio}</p>}
      <Section title="Titres">{t.loading ? <Loading /> : <TrackList tracks={list} showAlbum={false} />}</Section>
    </div>
  )
}

function LibArtist({ name }) {
  const list = libraryTracks.value.filter((t) => (t.artist || '').split(/,| feat\.| & /i)[0].trim() === name)
  return (
    <div class="view has-hero">
      <BackBar />
      <Hero name={name} picture={list.find((t) => t.artistPicture)?.artistPicture || list[0]?.artwork} sub={plural(list.length, 'titre dans ta bibliothèque', 'titres dans ta bibliothèque')} prep={list[0]} onPlay={list.length ? () => playList(list, 0) : null} />
      {list.length ? <Section title="Titres"><TrackList tracks={list} /></Section> : <Empty title="Aucun titre" />}
      <Section><Btn kind="tinted" icon="magnifying-glass" onClick={() => go('search?q=' + encodeURIComponent(name))}>Chercher {name} dans le catalogue</Btn></Section>
    </div>
  )
}
