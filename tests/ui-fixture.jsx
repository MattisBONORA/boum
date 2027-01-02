import '../src/styles/base.css'
import '../src/styles/layout.css'
import '../src/styles/components.css'
import '../src/styles/player.css'
import '../src/styles/views.css'

import { openSheet, Overlays } from '../src/components/menus.jsx'
import { render } from 'preact'
import { NowPlaying, SoundPrompt } from '../src/components/player-ui.jsx'
import { TransferBox } from '../src/views/TransferBox.jsx'

export function mountControls() {
  render(<><SoundPrompt /><TransferBox /></>, document.body.appendChild(document.createElement('div')))
}

// Les options secondaires sont repliées : les ouvrir, sauf pour tester l'écran simple.
export function openBackground(simple = false) {
  render(<Overlays />, document.body.appendChild(document.createElement('div')))
  openSheet('background')
  if (!simple) setTimeout(() => document.querySelectorAll('.bg-more, .queue-handoff details').forEach(d => { d.open = true }), 50)
}

export function mountOverlays() {
  render(<Overlays />, document.body.appendChild(document.createElement('div')))
}

export async function mountSafari() {
  const { SafariCard } = await import('../src/components/safari.jsx')
  render(<SafariCard />, document.body.appendChild(document.createElement('div')))
}

export async function mountButtons(track) {
  const { Btn } = await import('../src/components/ui.jsx')
  const { PlayBtn } = await import('../src/components/player-ui.jsx')
  render(<><Btn prep={track}>Lire</Btn><PlayBtn /></>, document.body.appendChild(document.createElement('div')))
}

export async function mountBrave() {
  const { BraveCard } = await import('../src/components/brave.jsx')
  const { ExtRow } = await import('../src/views/Settings.jsx')
  render(<><BraveCard /><ExtRow /></>, document.body.appendChild(document.createElement('div')))
}

export function mountPlayer() {
  render(<NowPlaying />, document.body.appendChild(document.createElement('div')))
}

export async function mountExtension() {
  const { ExtRow } = await import('../src/views/Settings.jsx')
  render(<ExtRow />, document.body.appendChild(document.createElement('div')))
}

export async function mountDownloads() {
  const { Library } = await import('../src/views/Library.jsx')
  const { route } = await import('../src/lib/router.js')
  route.value = { name: 'library', params: ['downloads'], query: {}, key: 'library/downloads' }
  render(<Library />, document.body.appendChild(document.createElement('div')))
}

export async function mountHome() {
  const { Home } = await import('../src/views/Home.jsx')
  render(<Home />, document.body.appendChild(document.createElement('div')))
}

export async function mountMix() {
  const { MixSettings } = await import('../src/views/Settings.jsx')
  render(<MixSettings />, document.body.appendChild(document.createElement('div')))
}

export async function mountSoundCloud(term) {
  const { Search } = await import('../src/views/Search.jsx')
  const { SoundCloudDock } = await import('../src/app.jsx')
  const { replace } = await import('../src/lib/router.js')
  replace('search?tab=soundcloud&q=' + encodeURIComponent(term))
  render(<><SoundCloudDock /><Search /></>, document.body.appendChild(document.createElement('div')))
}

export async function mountApp(path) {
  const { App } = await import('../src/app.jsx')
  const { replace } = await import('../src/lib/router.js')
  const { family } = await import('../src/lib/sync.js')
  window.store.ready.value = true
  family.value = { state: 'member' }
  replace(path)
  render(<App />, document.body.appendChild(document.createElement('div')))
}

export async function mountFamily() {
  const { FamilyGame } = await import('../src/views/blindtest/Family.jsx')
  const clip = { prepare: async () => {}, stop() {}, unlock() {}, start: async () => {} }
  render(<FamilyGame code="ABCD" clip={clip} onJoin={code => { window.joined = code }} />, document.body.appendChild(document.createElement('div')))
}

export async function mountHelp() {
  const { BraveCard } = await import('../src/components/brave.jsx')
  render(<><BraveCard /><Overlays /></>, document.body.appendChild(document.createElement('div')))
}

export async function mountList(tracks) {
  const { TrackList } = await import('../src/components/ui.jsx')
  render(<div id="defile" style={{ padding: '0 16px', height: '100vh', overflowY: 'auto' }}><TrackList tracks={tracks} /></div>, document.body.appendChild(document.createElement('div')))
}
