import { runImport } from './views/Library.jsx'
import { render } from 'preact'
import '@fontsource-variable/inter'
import '@fontsource-variable/bricolage-grotesque'
import './styles/base.css'
import './styles/layout.css'
import './styles/components.css'
import './styles/player.css'
import './styles/views.css'
import './lib/brave.js'
import './lib/brave-ads.js'
import './lib/audius-find.js'
import { App } from './app.jsx'
import { initStore } from './lib/store.js'
import { initPlayer } from './lib/player.js'
import { initSync } from './lib/sync.js'
import { updateReady } from './lib/update.js'
import { registerSW } from 'virtual:pwa-register'

render(<App />, document.getElementById('app'))
setTimeout(() => sessionStorage.removeItem('boum-chunk-reload'), 15000)
initStore().then(() => {
  initPlayer()
  initSync()
})
// Mise à jour automatique : on vérifie au lancement, à chaque retour sur l'app et toutes les 30 min.
if (import.meta.env.PROD) registerSW({
  immediate: true,
  onNeedReload: () => updateReady(),
  onRegisteredSW(_url, reg) {
    if (!reg) return
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}) }
    setInterval(check, 30 * 60 * 1000)
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
  }
})

// Glisser-déposer des fichiers audio n'importe où sur ordinateur
addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault() })
addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files?.length || e.defaultPrevented) return
  e.preventDefault()
  const files = [...e.dataTransfer.files]
  runImport(files)
})
