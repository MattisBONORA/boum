import { openSheet, Overlays } from '../src/components/menus.jsx'
import { render } from 'preact'
import { SoundPrompt } from '../src/components/player-ui.jsx'
import { TransferBox } from '../src/views/TransferBox.jsx'

export function mountControls() {
  render(<><SoundPrompt /><TransferBox /></>, document.body.appendChild(document.createElement('div')))
}

export function openBackground() {
  render(<Overlays />, document.body.appendChild(document.createElement('div')))
  openSheet('background')
}
