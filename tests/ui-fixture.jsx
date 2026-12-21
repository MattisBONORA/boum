import '../src/styles/base.css'
import '../src/styles/layout.css'
import '../src/styles/components.css'
import '../src/styles/player.css'

import { openSheet, Overlays } from '../src/components/menus.jsx'
import { render } from 'preact'
import { NowPlaying, SoundPrompt } from '../src/components/player-ui.jsx'
import { TransferBox } from '../src/views/TransferBox.jsx'

export function mountControls() {
  render(<><SoundPrompt /><TransferBox /></>, document.body.appendChild(document.createElement('div')))
}

export function openBackground() {
  render(<Overlays />, document.body.appendChild(document.createElement('div')))
  openSheet('background')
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

export async function mountMix() {
  const { MixSettings } = await import('../src/views/Settings.jsx')
  render(<MixSettings />, document.body.appendChild(document.createElement('div')))
}
