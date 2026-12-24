import { useEffect, useRef, useState } from 'preact/hooks'
import { lazy as lazy0, Suspense } from 'preact/compat'
import { Component } from 'preact'

// Après une mise à jour, l'ancienne version peut chercher un fichier qui n'existe plus : on recharge une fois.
const lazy = (f) => lazy0(() => f().catch((e) => {
  if (!sessionStorage.getItem('boum-chunk-reload')) { sessionStorage.setItem('boum-chunk-reload', '1'); location.reload(); return new Promise(() => {}) }
  throw e
}))
// Si un écran plante, on l'affiche au lieu d'une page noire (le reste de l'app continue de marcher).
class Safe extends Component {
  state = { err: null }
  static getDerivedStateFromError(err) { return { err } }
  componentDidCatch(err) { console.error('Écran planté', err) }
  render() {
    if (!this.state.err) return this.props.children
    return (
      <div class="view crash">
        <h2>Oups, cet écran a planté</h2>
        <p class="dim">Le reste de Boum marche toujours. Recharger règle presque toujours le problème.</p>
        <pre class="crash-msg">{String(this.state.err?.message || this.state.err).slice(0, 300)}</pre>
        <div class="row"><button class="btn btn-white" onClick={() => location.reload()}>Recharger</button><button class="btn btn-gray" onClick={() => { this.setState({ err: null }); go('') }}>Accueil</button></div>
      </div>
    )
  }
}
import { route, href, go, setScroller } from './lib/router.js'
import { Icon, Artwork, Loading } from './components/ui.jsx'
import { Overlays, registerSheet } from './components/menus.jsx'
import { SoundPrompt, TopBar, MiniPlayer, NowPlaying, SidePanel, Karaoke } from './components/player-ui.jsx'
import { playlistList, playlistTracks, likedTracks, ready } from './lib/store.js'
import { scMessage, publicLink } from './lib/sources/soundcloud.js'
import { nowOpen, displayedTrack, current, mode } from './lib/player.js'
import { energySaver } from './lib/youtube.js'
import { asleep } from './lib/night.js'
import { NightScreen } from './components/night-screen.jsx'
import { isStandalone } from './lib/util.js'
import { APP_NAME } from './config.js'
import { Home } from './views/Home.jsx'
import { Search } from './views/Search.jsx'
import { Library } from './views/Library.jsx'
import { Album, Playlist, Liked, Mix, ExportSheet } from './views/Collection.jsx'
import { Artist } from './views/Artist.jsx'
import { Explore, Genre, Category, RadioPage } from './views/Explore.jsx'
import { Settings } from './views/Settings.jsx'
import { Gate } from './views/Gate.jsx'
import { ProfilesSheet } from './components/profiles-sheet.jsx'
import { openSheet } from './components/menus.jsx'
import { syncEnabled, isFamilyMember } from './lib/sync.js'

const BlindTest = lazy(() => import('./views/BlindTest.jsx').then((m) => ({ default: m.BlindTest })))
const Recap = lazy(() => import('./views/Recap.jsx').then((m) => ({ default: m.Recap })))
const Stats = lazy(() => import('./views/Recap.jsx').then((m) => ({ default: m.Stats })))
const Swipe = lazy(() => import('./views/Swipe.jsx').then((m) => ({ default: m.Swipe })))
const FamilyRecap = lazy(() => import('./views/FamilyRecap.jsx').then((m) => ({ default: m.FamilyRecap })))

registerSheet('exportPl', ExportSheet)
registerSheet('profiles', ProfilesSheet)

const VIEWS = {
  home: Home, mix: Mix, search: Search, library: Library, album: Album, playlist: Playlist, liked: Liked,
  artist: Artist, explore: Explore, genre: Genre, cat: Category, radio: RadioPage, settings: Settings, blindtest: BlindTest, recap: Recap, stats: Stats, swipe: Swipe, famille: FamilyRecap
}

// Version sombre du logo (scripts/gen-logo.mjs), sans les détails trop fins. Le disque prend la couleur de l'app.
function Logo({ size = 30 }) {
  return (
    <svg class="brand-logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect x="1" y="1" width="62" height="62" rx="14" fill="#1b1c22" stroke="#fff" stroke-opacity=".16" stroke-width="2" />
      <g transform="translate(32 32) scale(1.1) translate(-31 -32)">
        <path d="M14.500 13.750A4.750 4.750 0 0 1 24 13.750V19.410A3 3 0 0 0 27.615 22.350A16.500 16.500 0 1 1 14.500 38.500Z" fill="#fff" />
        <circle cx="31" cy="38.500" r="12" fill="#16171d" />
        <circle cx="31" cy="38.500" r="6" fill="var(--accent)" /><circle cx="31" cy="38.500" r="1.600" fill="#fff" />
      </g>
    </svg>
  )
}

function SideLink({ to, icon, label, active, art, count }) {
  return (
    <a class={`side-link ${active ? 'on' : ''}`} href={href(to)}>
      {art !== undefined ? <Artwork src={art} class="side-art" icon="playlist" /> : <Icon name={icon} size={20} />}
      <span>{label}</span>
      {count != null && <span class="count">{count}</span>}
    </a>
  )
}

function Sidebar() {
  const r = route.value
  const is = (name, p0) => r.name === name && (p0 === undefined || r.params[0] === p0)
  return (
    <nav class="sidebar">
      <a class="brand" href={href('')}><Logo />{APP_NAME}</a>
      <form class="side-search" onSubmit={(e) => { e.preventDefault(); const v = e.target.q.value.trim(); go('search' + (v ? '?q=' + encodeURIComponent(v) : '')) }}>
        <Icon name="magnifying-glass" size={16} />
        <input class="input" name="q" type="search" placeholder="Rechercher" onFocus={() => r.name !== 'search' && go('search')} />
      </form>
      <div class="side-group">
        <SideLink to="" icon="house-fill" label="Accueil" active={is('home') || is('mix')} />
        <SideLink to="explore" icon="squares-four-fill" label="Explorer" active={is('explore') || is('genre') || is('cat') || is('radio')} />
        <SideLink to="swipe" icon="cards-three-fill" label="Swipe" active={is('swipe')} />
        <SideLink to="blindtest" icon="lightning-fill" label="Blind test" active={is('blindtest')} />
        <SideLink to="recap" icon="confetti-fill" label="Récap" active={is('recap') || is('stats')} />
        {isFamilyMember() && <SideLink to="famille" icon="users" label="Récap famille" active={is('famille')} />}
      </div>
      <div class="side-group">
        <div class="side-label">Bibliothèque</div>
        <SideLink to="library/songs" icon="music-note" label="Titres" active={is('library', 'songs')} />
        <SideLink to="library/albums" icon="vinyl-record" label="Albums" active={is('library', 'albums')} />
        <SideLink to="library/artists" icon="microphone-stage" label="Artistes" active={is('library', 'artists')} />
        <SideLink to="liked" icon="heart" label="Coups de cœur" active={is('liked')} count={likedTracks.value.length || null} />
        <SideLink to="library/downloads" icon="arrow-circle-down" label="Sur cet appareil" active={is('library', 'downloads')} />
      </div>
      <div class="side-group">
        <div class="side-label">Playlists</div>
        {playlistList.value.map((p) => <SideLink to={'playlist/' + p.id} label={p.name} art={p.cover || playlistTracks(p)[0]?.artwork || ''} active={is('playlist', p.id)} />)}
        <a class="side-link side-new" href={href('library/playlists')}><Icon name="plus" size={20} /><span>Toutes les playlists</span></a>
      </div>
      <div class="side-foot">
        <a class="side-link" href="#" onClick={(e) => { e.preventDefault(); openSheet('profiles') }}><Icon name="users" size={20} /><span>Profils</span></a>
        <SideLink to="settings" icon="gear" label="Réglages" active={is('settings')} />
      </div>
    </nav>
  )
}

function TabBar() {
  const n = route.value.name
  const tabs = [
    ['', 'home', 'house', 'Accueil'],
    ['explore', 'explore', 'squares-four', 'Explorer'],
    ['swipe', 'swipe', 'cards-three', 'Swipe'],
    ['blindtest', 'blindtest', 'lightning', 'Blind test'],
    ['library', 'library', 'books', 'Bibliothèque'],
    ['search', 'search', 'magnifying-glass', 'Recherche']
  ]
  const libLike = ['library', 'liked', 'playlist', 'album', 'artist'].includes(n)
  return (
    <nav class="tabbar">
      {tabs.map(([to, key, ic, label]) => {
        const on = n === key || (key === 'library' && libLike && n !== 'library' ? false : false) || (key === 'home' && (n === 'recap' || n === 'stats' || n === 'settings'))
        const active = n === key || (key === 'home' && ['recap', 'stats', 'settings', 'mix'].includes(n)) || (key === 'explore' && n === 'genre')
        return (
          <a aria-label={label} class={`tab ${active ? 'on' : ''}`} href={href(to)} onClick={(e) => { if (active && n !== 'mix') { e.preventDefault(); document.querySelector('.content')?.scrollTo({ top: 0, behavior: 'smooth' }) } }}>
            <Icon name={active ? ic + '-fill' : ic} size={26} />
            <span>{key === 'library' ? 'Biblio' : label}</span>
          </a>
        )
      })}
    </nav>
  )
}

export function SoundCloudDock() {
  const visible = mode.value === 'soundcloud'
  const link = visible && publicLink(current.value?.link || '')
  return <div class="sc-dock" hidden={!visible}>
    <div id="soundcloud-player" />
    {scMessage.value && <div class="sc-notice" role="status">{scMessage.value} {link && <a target="_blank" rel="noopener noreferrer" href={link}>Ouvrir SoundCloud</a>}</div>}
  </div>
}

function ResponsiveTopBar() {
  const [small, setSmall] = useState(() => matchMedia('(max-width: 899px)').matches)
  useEffect(() => {
    const mq = matchMedia('(max-width: 899px)')
    const update = () => setSmall(mq.matches)
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return small && energySaver.value ? null : <TopBar />
}

export function App() {
  const scroll = useRef()
  useEffect(() => { setScroller(scroll.current) }, [])
  useEffect(() => { nowOpen.value = false }, [route.value.key])
  if (!ready.value) return <Loading />
  // Réservé à la famille : sans compte membre (code d'accès), on ne voit que l'écran d'entrée.
  if (syncEnabled && !isFamilyMember()) return <Gate />
  const r = route.value
  const View = VIEWS[r.name] || Home
  return (
    <div class={`app ${displayedTrack.value ? 'has-player' : ''} ${isStandalone() ? 'installed' : ''} ${energySaver.value ? 'eco' : ''} ${asleep.value ? 'asleep' : ''} ${r.name === 'swipe' ? 'swipe-on' : ''}`}>
      <Sidebar />
      <div class="main">
        <ResponsiveTopBar />
        <SoundCloudDock />
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <main class={`content ${r.name === 'swipe' ? 'swipe-mode' : ''}`} ref={scroll}>
            <Safe key={r.name === 'search' ? 'search' : r.key || r.name + '/' + r.params.join('/')}><Suspense fallback={<Loading />}><View key={r.name + '/' + r.params.join('/')} /></Suspense></Safe>
          </main>
          <SidePanel />
        </div>
      </div>
      <MiniPlayer />
      <TabBar />
      <NowPlaying />
      <SoundPrompt />
      <Karaoke />
      <Overlays />
      <NightScreen />
    </div>
  )
}
