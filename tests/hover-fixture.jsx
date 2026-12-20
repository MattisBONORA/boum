import { render } from 'preact'
import '../src/styles/base.css'
import '../src/styles/layout.css'
import '../src/styles/components.css'
import '../src/styles/player.css'
import '../src/styles/views.css'
import { SidePanel, sidePanel, MiniPlayer, TopBar, NowPlaying } from '../src/components/player-ui.jsx'
import { Overlays } from '../src/components/menus.jsx'
import { Home } from '../src/views/Home.jsx'
import { Album, Mix } from '../src/views/Collection.jsx'
import { route } from '../src/lib/router.js'

const root = document.body.appendChild(document.createElement('div'))

export function mountQueue() {
  sidePanel.value = 'queue'
  render(<div style={{ height: '800px' }}><SidePanel /></div>, root)
}

export function mountAlbum() {
  route.value = { name: 'album', params: ['lib:Boum|Album'] }
  render(<Album />, root)
}

export function mountPlayer() {
  render(<><TopBar /><MiniPlayer /><NowPlaying /><Overlays /></>, root)
}

export function mountMix() {
  function View() {
    return route.value.name === 'mix' ? <Mix /> : <Home />
  }
  render(<View />, root)
}
