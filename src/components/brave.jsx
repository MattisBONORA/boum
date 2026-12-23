import { signal } from '@preact/signals'
import { Icon } from './ui.jsx'
import { toast } from './toast.js'
import { isIOS } from '../lib/util.js'
import { isBrave, installer, installed, install } from '../lib/brave.js'

const KEY = 'boum-brave-vu'
const hidden = signal(false)
try { hidden.value = localStorage.getItem(KEY) === '1' } catch {}
const hide = () => { hidden.value = true; try { localStorage.setItem(KEY, '1') } catch {} }
const page = () => location.origin + location.pathname
const android = /Android/i.test(navigator.userAgent)

function OpenInBrave() {
  // Android sait ouvrir une page dans une app précise. Sur ordinateur, aucun lien ne le permet.
  const url = page()
  return <div class="safari-act">
    {android && <a class="btn btn-tinted btn-sm" href={'intent://' + url.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.brave.browser;end'}><Icon name="arrow-square-out" size={16} />Ouvrir dans Brave</a>}
    <button class={'btn btn-sm ' + (android ? 'btn-gray' : 'btn-tinted')} onClick={() => navigator.clipboard?.writeText(url).then(() => toast('Lien copié : colle-le dans Brave', { icon: 'check-circle-fill' }), () => toast('Copie impossible'))}>Copier le lien</button>
  </div>
}

export function InstallSteps() {
  return android
    ? <p>Dans le menu de Brave, touche <b>Ajouter à l’écran d’accueil</b>, puis <b>Installer</b>.</p>
    : <p>Clique sur l’icône d’installation à droite de la barre d’adresse. Une fois Boum ouvert, clic droit sur son icône dans la barre des tâches, puis <b>Épingler</b>.</p>
}

// Accueil : une seule carte, selon ce qu'il reste à faire. Rien sur iPhone, où une icône
// d'écran d'accueil n'utilise jamais Brave.
export function BraveCard() {
  if (isIOS() || hidden.value || (isBrave.value && installed.value)) return null
  return <section class="safari-card" aria-label="Boum dans Brave">
    <button class="safari-close" aria-label="Masquer" onClick={hide}><Icon name="x-bold" size={13} /></button>
    {isBrave.value ? <>
      <b>Installe Boum comme une application</b>
      <p>Boum s’ouvre dans sa propre fenêtre, sans barre d’adresse. Brave bloque les pubs en arrière-plan.</p>
      {installer.value ? <div class="safari-act"><button class="btn btn-tinted btn-sm" onClick={() => install().then((ok) => ok && toast('Boum est installé', { icon: 'check-circle-fill' }))}>Installer Boum</button></div> : <InstallSteps />}
    </> : <>
      <b>Ouvre cette version dans Brave</b>
      <p>Test 3 est faite pour Brave, qui bloque les pubs YouTube. Ouvre-la une fois dans Brave pour l’installer comme une application.</p>
      <OpenInBrave />
    </>}
  </section>
}
