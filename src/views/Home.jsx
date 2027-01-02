import { Section, Shelf, Card, ArtistCard, TrackGrid, PageTitle, Icon, Artwork, hoverProps, usePagePrep, useAsync, ErrorBox, Spinner, Btn } from '../components/ui.jsx'
import { SafariCard } from '../components/safari.jsx'
import { BraveCard } from '../components/brave.jsx'
import { recentTracks, playlistList, libraryTracks, plays, tracks, playlistTracks, likedTracks, settings, offline } from '../lib/store.js'
import { online } from '../lib/net.js'
import { useEffect } from 'preact/hooks'
import { playNow, playList, current } from '../lib/player.js'
import { dailyMix, loadMix } from '../lib/mix.js'
import { href } from '../lib/router.js'
import { greeting, isHandheld } from '../lib/util.js'
import * as deezer from '../lib/sources/deezer.js'
import * as audius from '../lib/sources/audius.js'
import { pickFiles } from './Library.jsx'
import { openSheet } from '../components/menus.jsx'
import { inbox, dismissInbox } from '../lib/sync.js'

function topArtistId() {
  const count = new Map()
  for (const p of plays.value.slice(-400)) {
    const t = tracks.value[p.t]
    if (t?.artistId?.startsWith('dz:')) count.set(t.artistId, (count.get(t.artistId) || 0) + 1)
  }
  let best = null, n = 0
  for (const [k, v] of count) if (v > n) { best = k; n = v }
  return best
}

function Welcome() {
  return (
    <div class="home-hero">
      <div class="eyebrow">Bienvenue</div>
      <h2>Toute ta musique, au même endroit.</h2>
      <p>Cherche n’importe quel titre, importe tes propres sons pour les écouter hors connexion, crée tes playlists.</p>
      <div class="row">
        <a class="btn btn-white btn-sm" href={href('search')}><Icon name="magnifying-glass-bold" size={16} />Rechercher</a>
        <button class="btn btn-glass btn-sm" onClick={pickFiles}><Icon name="upload-simple" size={16} />Importer mes sons</button>
        <a class="btn btn-glass btn-sm" href={href('blindtest')}><Icon name="lightning-fill" size={16} />Blind test</a>
      </div>
    </div>
  )
}

// Sans réseau, seuls les titres de l'appareil peuvent jouer : ils passent en tête de l'accueil.
function OnDevice() {
  const list = Object.values(tracks.value).filter((t) => offline.value.has(t.id)).sort((a, b) => (b.added || 0) - (a.added || 0))
  const n = list.length
  return (
    <div class="home-hero home-offline">
      <div class="eyebrow">Hors connexion</div>
      <h2>{n ? (n > 1 ? `${n} titres prêts à écouter` : '1 titre prêt à écouter') : 'Aucun titre téléchargé'}</h2>
      <p>{n ? 'Ils sont sur cet appareil et se lisent sans Internet. Le reste reviendra avec le réseau.' : 'Avec Internet, importe tes fichiers ou télécharge des titres Audius : ils se liront ensuite sans réseau.'}</p>
      {n > 0 && <div class="row">
        <button class="btn btn-white btn-sm" onClick={() => playList(list, 0, { audioOnly: true })}><Icon name="play-fill" size={16} />Lire</button>
        <button class="btn btn-glass btn-sm" onClick={() => playList(list, 0, { shuffle: true, random: true, audioOnly: true })}><Icon name="shuffle" size={16} />Aléatoire</button>
        <a class="btn btn-glass btn-sm" href={href('library/downloads')}>Voir la liste</a>
      </div>}
    </div>
  )
}

function Quick() {
  const items = []
  if (likedTracks.value.length) items.push({ to: 'liked', label: 'Coups de cœur', icon: 'heart-fill', grad: 'var(--grad)' })
  for (const p of playlistList.value.slice(0, 5)) items.push({ to: 'playlist/' + p.id, label: p.name, art: p.cover || playlistTracks(p)[0]?.artwork })
  items.push({ to: 'blindtest', label: 'Blind test', icon: 'lightning-fill', grad: 'linear-gradient(135deg,#7b5cff,#3d9bff)' })
  if (items.length < 4) items.push({ to: 'library/downloads', label: 'Mes sons', icon: 'arrow-circle-down-fill', grad: 'linear-gradient(135deg,#30d39b,#1a8f6a)' })
  return (
    <div class="quick-grid">
      <DailyMix />
      {items.slice(0, 8).map((i) => (
        <a class="quick" href={href(i.to)}>
          {i.art ? <Artwork src={i.art} /> : <div class="quick-ic" style={{ background: i.grad }}><Icon name={i.icon || 'playlist'} size={24} /></div>}
          <span class="ellipsis">{i.label}</span>
        </a>
      ))}
    </div>
  )
}

function ForYou() {
  const aid = topArtistId()
  const { data } = useAsync(() => (aid ? deezer.artist(aid) : null), [aid])
  if (!aid || !data?.related?.length) return null
  return (
    <Section title={`Parce que tu écoutes ${data.name}`}>
      <Shelf>{data.related.map((a) => <ArtistCard a={a} />)}</Shelf>
    </Section>
  )
}

// Mix du jour : refait chaque matin d'après les écoutes de la personne connectée.
function DailyMix() {
  useEffect(() => { loadMix() }, [])
  const m = dailyMix.value
  usePagePrep(isHandheld() ? null : m?.tracks?.[0])
  if (!m?.tracks?.length) return null
  return (
    <div class="quick mix-quick">
      <button class="quick-ic" {...hoverProps(m.tracks[0])} onClick={() => playList(m.tracks, 0)} aria-label="Lire le mix du jour" title="Lire le mix du jour">
        <Icon name="play-fill" size={22} />
      </button>
      <a href={href('mix')} aria-label="Voir les titres du mix du jour">
        <span>Mix du jour</span>
        <span class="dim small">{m.tracks.length} titre{m.tracks.length > 1 ? 's' : ''}</span>
      </a>
    </div>
  )
}

// Titres envoyés par la famille.
function FromFamily() {
  const list = inbox.value
  if (!list.length) return null
  return (
    <Section title="Pour toi" sub="Envoyés par ta famille">
      <div class="add-list">
        {list.map((it) => (
          <div class="add-row">
            <div class="add-main" role="button" {...hoverProps(it.track)} onClick={() => playNow(it.track)}>
              <Artwork src={it.track?.artwork} size={44} />
              <div class="trow-main"><div class="ellipsis">{it.track?.title}</div><div class="ellipsis dim small">{it.track?.artist} · de {it.from}</div></div>
            </div>
            <button class="add-btn" aria-label="Retirer" onClick={() => dismissInbox(it.id)}><Icon name="x" size={16} /></button>
          </div>
        ))}
      </div>
    </Section>
  )
}

export function Home() {
  const chart = useAsync(() => deezer.chart(0), [])
  const rel = useAsync(() => deezer.releases(), [])
  const au = useAsync(() => audius.trending(), [])
  // Le titre en cours n’est compté dans les écoutes qu’au changement de titre : on le montre déjà en tête.
  const now = current.value
  const recent = now ? [now, ...recentTracks.value.filter((t) => t.id !== now.id)].slice(0, 30) : recentTracks.value
  const fresh = !libraryTracks.value.length && !plays.value.length
  // « online » peut dire oui alors qu'Internet ne répond pas : l'échec du classement le montre.
  const cut = !online.value || (!!chart.error && offline.value.size > 0)
  return (
    <div class="view">
      <PageTitle right={<a class="home-avatar" href="#" onClick={(e) => { e.preventDefault(); openSheet('profiles') }} aria-label="Profils et réglages">{settings.value.avatar ? <span class="home-av-emoji">{settings.value.avatar}</span> : <Icon name="user-circle" size={22} />}</a>}>{greeting()}</PageTitle>
      {cut ? <OnDevice /> : <><SafariCard /><BraveCard /></>}
      <FromFamily />
      {fresh && !cut && <Welcome />}
      {!fresh && <Quick />}

      {recent.length > 0 && (
        <Section title="Écoutés récemment">
          <Shelf>{recent.slice(0, 20).map((t) => <Card key={t.id} item={t} sub={t.artist} onPlay={() => playNow(t)} />)}</Shelf>
        </Section>
      )}

      {chart.error && online.value && <ErrorBox error={chart.error} retry={chart.reload} />}
      {chart.loading && !chart.data && online.value && <div class="loading-page" style={{ minHeight: 200 }}><Spinner /></div>}
      {chart.data && (
        <>
          <Section title="Top du moment" sub="Les titres les plus écoutés en ce moment">
            <TrackGrid tracks={chart.data.tracks} />
          </Section>
          {rel.data?.length > 0 && (
            <Section title="Nouveautés">
              <Shelf>{rel.data.map((a) => <Card item={a} kind="album" to={href('album/' + a.id)} />)}</Shelf>
            </Section>
          )}
          <Section title="Artistes en vogue">
            <Shelf>{chart.data.artists.map((a) => <ArtistCard a={a} />)}</Shelf>
          </Section>
          <Section title="Albums populaires">
            <Shelf>{chart.data.albums.map((a) => <Card item={a} kind="album" to={href('album/' + a.id)} />)}</Shelf>
          </Section>
          <Section title="Playlists du moment">
            <Shelf>{chart.data.playlists.map((p) => <Card item={p} kind="playlist" to={href('playlist/' + p.id)} sub={p.by} />)}</Shelf>
          </Section>
        </>
      )}
      <ForYou />
      {au.data?.length > 0 && (
        <Section title="Gratuits et en entier" sub="Tendances Audius · lecture complète et téléchargeable">
          <Shelf>{au.data.map((t, i) => <Card item={t} sub={t.artist} onPlay={() => playNow(t)} to={href('artist/' + t.artistId)} />)}</Shelf>
        </Section>
      )}
    </div>
  )
}
