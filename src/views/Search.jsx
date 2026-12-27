import { useEffect, useRef, useState } from 'preact/hooks'
import { Section, Shelf, Card, ArtistCard, TrackList, Icon, Artwork, useAsync, ErrorBox, Spinner, Segmented, Empty, Btn, hoverProps, usePagePrep } from '../components/ui.jsx'
import { route, href, go, replace } from '../lib/router.js'
import { libraryTracks, playlistList, addToLibrary, upsertTrack } from '../lib/store.js'
import { playNow } from '../lib/player.js'
import { norm, isHandheld } from '../lib/util.js'
import { db } from '../lib/db.js'
import * as deezer from '../lib/sources/deezer.js'
import { smartSearch } from '../lib/search.js'
import { matches } from '../lib/search-rank.js'
import * as audius from '../lib/sources/audius.js'
import * as jamendo from '../lib/sources/jamendo.js'
import * as archive from '../lib/sources/archive.js'
import { searchAll, ytEnabled, searchesLeft, searchesOut } from '../lib/youtube.js'
import { resolveSoundCloud } from '../lib/sources/soundcloud.js'
import { parseLink, oembed } from '../lib/sources/links.js'
import { toast } from '../components/toast.js'

import { recentItems, clearRecent } from '../lib/recent.js'
import { BrowseTiles } from './Explore.jsx'
const recentKey = 'recent-searches'

function SoundCloudResult({ url }) {
  const { data, loading, error, reload } = useAsync(() => resolveSoundCloud(url), [url])
  if (loading) return <div class="loading-page"><Spinner /></div>
  if (error) return <ErrorBox error={error} retry={reload} />
  return <Section title="SoundCloud" sub="Lecture avec le lecteur officiel, selon la disponibilité du titre.">
    <TrackList tracks={[data]} />
    <div class="sc-actions">
      <Btn class="btn-sm" icon="play-fill" onClick={() => { addToLibrary(data); playNow(data) }}>Ajouter et écouter</Btn>
      <Btn class="btn-sm" kind="gray" onClick={() => go('search?tab=catalog&q=' + encodeURIComponent(data.artist + ' ' + data.title))}>Chercher dans le catalogue</Btn>
    </div>
  </Section>
}

function SoundCloudSearch({ term }) {
  const words = norm(term).split(/\s+/)
  const saved = libraryTracks.value.filter(t => {
    if (t.src !== 'soundcloud') return false
    const name = norm(t.artist + ' ' + t.title)
    return words.every(w => name.includes(w))
  })
  return <>
    {saved.length > 0 && <Section title="Dans ta bibliothèque"><TrackList tracks={saved} /></Section>}
    <div class="link-card">
      <div class="link-card-ic"><Icon name="soundcloud-logo" size={24} /></div>
      <div><b>SoundCloud</b><div class="dim small">Ouvre les résultats, copie le lien public du titre avec « Partager », puis colle-le dans la recherche de Boum.</div></div>
      <Btn class="btn-sm" href={'https://soundcloud.com/search/sounds?q=' + encodeURIComponent(term)}>Chercher sur SoundCloud</Btn>
    </div>
  </>
}

function LinkResult({ link }) {
  const [busy, setBusy] = useState(false)
  if (link.type === 'soundcloud') return link.url
    ? <SoundCloudResult key={link.url} url={link.url} />
    : <Empty icon="link" title="Lien SoundCloud non reconnu" text="Colle le lien public d’un morceau individuel." />
  const label = { youtube: 'Lien YouTube', deezer: 'Lien Deezer', spotify: 'Lien Spotify', apple: 'Lien Apple Music', audius: 'Lien Audius' }[link.type]
  const act = async () => {
    setBusy(true)
    try {
      if (link.type === 'deezer') {
        if (link.kind === 'track') { const t = await deezer.track(link.id); playNow(t); addToLibrary(t); toast('Ajouté à ta bibliothèque') }
        else go(`${link.kind}/${link.id}`)
      } else if (link.type === 'youtube') {
        const d = await oembed(link.url)
        const [artist, title] = d.title.includes(' - ') ? d.title.split(' - ', 2) : [d.author_name, d.title]
        const t = { id: 'yt:' + link.id, src: 'youtube', yt: link.id, title: title.replace(/\(.*?(clip|video|audio).*?\)/i, '').trim(), artist: artist.trim(), artwork: `https://i.ytimg.com/vi/${link.id}/hqdefault.jpg`, link: link.url }
        upsertTrack(t, { added: Date.now() })
        playNow(t)
        toast('Ajouté à ta bibliothèque')
      } else {
        // Spotify / Apple : on récupère le titre puis on le cherche dans le catalogue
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

const YtMore = ({ go }) => go ? <div class="yt-more"><Btn kind="gray" icon="youtube-logo" onClick={go}>Pas trouvé ? Chercher sur YouTube</Btn></div> : null

function CatalogResults({ q, onYoutube }) {
  const { data, error, loading, reload } = useAsync(() => smartSearch(q), [q])
  usePagePrep(isHandheld() ? null : data?.tracks[0]) // ordinateur : le premier résultat se prépare tout seul
  if (error) return <ErrorBox error={error} retry={reload} />
  if (loading && !data) return <div class="loading-page"><Spinner /></div>
  if (!data) return null
  const top = data.top
  if (!data.tracks.length && !data.albums.length && !data.artists.length) return <><Empty icon="magnifying-glass" title="Aucun résultat" text={`Rien trouvé pour « ${q} ». Vérifie l’orthographe ou essaie Audius.`} /><YtMore go={onYoutube} /></>
  return (
    <>
      {data.note && <p class="dim small search-note">Rien d’exact pour « {q} ». Résultats pour « {data.note} ».</p>}
      {top && (
        <Section title="Meilleur résultat">
          <div class="top-result">
            <div class="top-card" {...hoverProps(top.kind === 'track' ? top.item : null)} onClick={() => top.kind === 'artist' ? go('artist/' + top.item.id) : playNow(data.tracks[0])}>
              <Artwork src={top.kind === 'artist' ? top.item.picture : top.item.artwork} round={top.kind === 'artist'} />
              <div><h3 class="ellipsis">{top.item.name || top.item.title}</h3><div class="dim">{top.kind === 'artist' ? 'Artiste' : `Titre · ${top.item.artist}`}</div></div>
            </div>
            <TrackList tracks={data.tracks.slice(0, 4)} ctx={{ recent: true }} />
          </div>
        </Section>
      )}
      <Section title="Titres"><TrackList tracks={data.tracks} limit={12} ctx={{ recent: true }} /></Section>
      {data.artists.length > 0 && <Section title="Artistes"><Shelf>{data.artists.map((a) => <ArtistCard a={a} recent />)}</Shelf></Section>}
      {data.albums.length > 0 && <Section title="Albums"><Shelf>{data.albums.map((a) => <Card item={a} kind="album" recent to={href('album/' + a.id)} sub={`${a.artist}${a.year ? ' · ' + a.year : ''}`} />)}</Shelf></Section>}
      {data.playlists.length > 0 && <Section title="Playlists"><Shelf>{data.playlists.map((p) => <Card item={p} kind="playlist" recent to={href('playlist/' + p.id)} sub={p.by} />)}</Shelf></Section>}
      <YtMore go={onYoutube} />
    </>
  )
}

function AudiusResults({ q }) {
  const { data, error, loading, reload } = useAsync(() => audius.search(q, 40), [q])
  if (error) return <ErrorBox error={error} retry={reload} />
  if (loading && !data) return <div class="loading-page"><Spinner /></div>
  if (!data?.length) return <Empty icon="magnifying-glass" title="Aucun résultat sur Audius" text="Audius regroupe surtout des artistes indépendants (électro, rap, lo-fi…)." />
  return <Section title="Titres complets · Audius" sub="Lecture intégrale gratuite, téléchargeables pour l’écoute hors connexion"><TrackList tracks={data} ctx={{ recent: true }} /></Section>
}

// Musique libre : Jamendo (avec ta clé gratuite) et Internet Archive. Titres complets, sans pub,
// souvent téléchargeables pour l'écoute hors connexion.
function JamendoResults({ q }) {
  const { data, error, loading, reload } = useAsync(() => jamendo.search(q), [q])
  if (error) return <ErrorBox error={error} retry={reload} />
  if (loading && !data) return <div class="loading-page"><Spinner /></div>
  if (!data?.length) return <p class="dim free-none">Rien sur Jamendo pour « {q} ».</p>
  return <Section title="Jamendo" sub="Artistes indépendants · titres complets, la plupart téléchargeables"><TrackList tracks={data} ctx={{ recent: true }} /></Section>
}

function ArchiveResults({ q }) {
  const { data, error, loading, reload } = useAsync(() => archive.search(q), [q])
  if (error) return <ErrorBox error={error} retry={reload} />
  if (loading && !data) return <div class="loading-page"><Spinner /></div>
  if (!data?.length) return <p class="dim free-none">Rien sur Internet Archive pour « {q} ».</p>
  return <Section title="Internet Archive" sub="Enregistrements libres de droits ou sous licence libre · complets et téléchargeables"><TrackList tracks={data} ctx={{ recent: true }} /></Section>
}

function FreeResults({ q }) {
  return (
    <>
      {jamendo.jamendoKey() ? <JamendoResults q={q} /> : (
        <a class="free-key" href={href('settings')}>
          <Icon name="key" size={20} />
          <div><div class="b">Ajoute ta clé Jamendo gratuite</div><div class="dim small">Pour chercher aussi dans 600 000 titres d’artistes indépendants (Réglages → Musique libre).</div></div>
          <Icon name="caret-right" size={16} class="dim2" />
        </a>
      )}
      <ArchiveResults q={q} />
    </>
  )
}

// « + YouTube » : toutes les vidéos YouTube. Une recherche coûte cher (environ 100 par jour pour
// toute l'app) : elle ne part qu'au clic, jamais pendant la frappe, et chaque résultat est gardé.
const ytCache = new Map()
function YoutubeResults({ q }) {
  const [state, setState] = useState(() => ytCache.get(q) || null)
  useEffect(() => { setState(ytCache.get(q) || null) }, [q])
  const run = async () => {
    setState({ loading: true })
    try { const list = await searchAll(q); ytCache.set(q, { list }); setState({ list }) }
    catch (e) { setState({ error: e }) }
  }
  if (!state) {
    const available = ytEnabled() && !searchesOut()
    return (
      <div class="yt-search-cta">
        <p class="dim">Boum vérifie d’abord les résultats de la famille pour « {q} ». {available
          ? `Si personne n’a déjà cherché ces mots, une recherche sera utilisée et les résultats seront partagés. Il en reste environ ${searchesLeft()}.`
          : 'Tu peux retrouver une recherche partagée sans clé ni crédit.'}</p>
        <Btn icon="youtube-logo" onClick={run}>{available ? 'Chercher sur YouTube' : 'Voir les résultats de la famille'}</Btn>
      </div>
    )
  }
  if (state.loading) return <div class="loading-page"><Spinner /></div>
  if (state.error) return <ErrorBox error={state.error} retry={run} />
  if (!state.list.length) return <Empty icon="youtube-logo" title="Aucune vidéo" text={`Rien trouvé sur YouTube pour « ${q} ».`} />
  return <Section title="Toutes les vidéos YouTube" sub="Lecture intégrale dans Boum"><TrackList tracks={state.list} ctx={{ recent: true }} /></Section>
}

function LibraryResults({ q }) {
  const n = norm(q)
  const has = (text) => norm(text).includes(n) || matches(q, text)
  const t = libraryTracks.value.filter((x) => has(`${x.title} ${x.artist} ${x.album}`))
  const p = playlistList.value.filter((x) => has(x.name))
  if (!t.length && !p.length) return <Empty icon="books" title="Rien dans ta bibliothèque" text="Essaie l’onglet Catalogue pour chercher partout." />
  return (
    <>
      {p.length > 0 && <Section title="Playlists"><Shelf>{p.map((x) => <Card item={{ ...x, title: x.name }} kind="playlist" to={href('playlist/' + x.id)} sub={`${x.items.length} titres`} />)}</Shelf></Section>}
      {t.length > 0 && <Section title="Titres"><TrackList tracks={t} /></Section>}
    </>
  )
}

// Recherches récentes, en cartes (titres, artistes, albums, playlists ouverts depuis la recherche)
function RecentItems() {
  const list = recentItems.value
  if (!list.length) return null
  const open = (it) => (it.kind === 'track' ? playNow(it.track) : go(it.to))
  return (
    <Section title="Recherches récentes" right={<button class="link-danger" onClick={clearRecent}>Effacer</button>}>
      <div class="recent-grid">
        {list.map((it) => (
          <button class="recent-card" {...hoverProps(it.track)} onClick={() => open(it)}>
            <Artwork src={it.artwork} size={42} round={it.kind === 'artist'} icon={it.kind === 'artist' ? 'user' : undefined} />
            <span class="recent-txt">
              <span class="recent-title"><span class="ellipsis">{it.title}</span>{it.explicit && <span class="explicit">E</span>}</span>
              <span class="recent-sub ellipsis">{it.sub}</span>
            </span>
          </button>
        ))}
      </div>
    </Section>
  )
}

export function Search() {
  const q0 = route.value.query.q || ''
  const [q, setQ] = useState(q0)
  const [tab, setTab] = useState(route.value.query.tab || 'catalog')
  useEffect(() => { if (route.value.query.tab) setTab(route.value.query.tab) }, [route.value.query.tab])
  const [recent, setRecent] = useState([])
  const input = useRef()
  useEffect(() => { db.kvGet(recentKey).then((r) => setRecent(r || [])) }, [])
  useEffect(() => { setQ(route.value.query.q || '') }, [route.value.query.q])
  useEffect(() => { if (!q0 && matchMedia('(min-width: 900px)').matches) input.current?.focus() }, [])
  const timer = useRef()
  useEffect(() => () => clearTimeout(timer.current), [])
  const commit = (v, source = tab) => {
    clearTimeout(timer.current)
    const previous = route.peek()
    timer.current = setTimeout(() => {
      if (route.peek() !== previous) return
      const suffix = source !== 'catalog' && !parseLink(v) ? '&tab=' + encodeURIComponent(source) : ''
      replace('search' + (v ? '?q=' + encodeURIComponent(v) + suffix : ''))
    }, 350)
  }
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
        <form class="search-field" onSubmit={(e) => { e.preventDefault(); commit(q, tab); saveRecent(q); input.current?.blur() }}>
          <Icon name="magnifying-glass-bold" size={18} />
          <input ref={input} class="input" type="search" enterkeyhint="search" placeholder="Artistes, titres, albums, liens…" value={q}
            onInput={(e) => { setQ(e.target.value); commit(e.target.value, tab) }} onBlur={() => saveRecent(q)} />
          {q && <button type="button" class="search-clear" onClick={() => { setQ(''); commit(''); input.current?.focus() }} aria-label="Effacer"><Icon name="x-bold" size={12} /></button>}
        </form>
        {term && !link && (
          <div class="search-tabs">
            <Segmented value={tab} onChange={v => { setTab(v); commit(q, v) }} options={[{ value: 'catalog', label: 'Catalogue' }, { value: 'soundcloud', label: 'SoundCloud' }, { value: 'audius', label: 'Audius' }, { value: 'free', label: 'Libre' }, { value: 'youtube', label: '+ YouTube' }, { value: 'library', label: 'Bibliothèque' }]} />
          </div>
        )}
      </div>
      {link && <LinkResult link={link} />}
      {!term && (
        <>
          <RecentItems />
          {recent.length > 0 && (
            <Section title="Termes recherchés" right={<button class="link-danger" onClick={() => { setRecent([]); db.kvSet(recentKey, []) }}>Effacer</button>}>
              <div class="chips">{recent.map((r) => <button class="chip" onClick={() => { setQ(r); replace('search?q=' + encodeURIComponent(r)) }}>{r}</button>)}</div>
            </Section>
          )}
          <BrowseTiles />
        </>
      )}
      {term && !link && tab === 'catalog' && <CatalogResults q={term} onYoutube={() => { setTab('youtube'); document.querySelector('.content')?.scrollTo({ top: 0, behavior: 'smooth' }) }} />}
      {term && !link && tab === 'soundcloud' && <SoundCloudSearch term={term} />}
      {term && !link && tab === 'audius' && <AudiusResults q={term} />}
      {term && !link && tab === 'free' && <FreeResults q={term} />}
      {term && !link && tab === 'youtube' && <YoutubeResults key={term} q={term} />}
      {term && !link && tab === 'library' && <LibraryResults q={term} />}
    </div>
  )
}
