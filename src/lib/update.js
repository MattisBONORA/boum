// Mise à jour de l'app : une nouvelle version recharge la page seulement à un moment calme,
// jamais pendant l'écoute ni pendant qu'on se sert de Boum. Sinon, elle sert à la prochaine ouverture.
import { playing } from './player.js'
import { route } from './router.js'
import { isHandheld } from './util.js'

let used = false // on s'est servi de Boum depuis son ouverture ou depuis le dernier retour dessus
let pending = false
const reloadPage = () => location.reload()
let reload = reloadPage

const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')
const busy = () => playing.value || typing() || ['swipe', 'blindtest', 'recap'].includes(route.value.name)

function apply() {
  if (!pending || busy()) return
  // Laisser finir l'animation de lancement (index.html) au lieu de la couper.
  if (document.getElementById('lancement')) return addEventListener('boum:lancement-fini', apply, { once: true })
  // Sur téléphone, recharger une page cachée ferait perdre les commandes de l'écran verrouillé.
  if (document.hidden ? isHandheld() : used) return
  pending = false
  reload()
}

export function updateReady(run = reloadPage) {
  reload = run
  pending = true
  apply()
}

for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { used = true }, { capture: true, passive: true })
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) used = false
  apply()
})
