import { signal } from '@preact/signals'
import { Icon } from './ui.jsx'
import { toast } from './toast.js'
import { openSheet } from './menus.jsx'
import { needsSafari } from './safari.jsx'
import { ytExtVer } from '../lib/youtube.js'
import { isBrave, installer, installed, install } from '../lib/brave.js'

const KEY = 'boum-brave-vu'
const hidden = signal(false)
try { hidden.value = localStorage.getItem(KEY) === '1' } catch {}
const hide = () => { hidden.value = true; try { localStorage.setItem(KEY, '1') } catch {} }
const page = () => location.origin + location.pathname
const android = /Android/i.test(navigator.userAgent)

// Android sait ouvrir une page dans une app précise. Sur ordinateur, aucun lien ne le permet.
export const inBraveAndroid = () => 'intent://' + page().replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.brave.browser;end'
export const copyPage = () => navigator.clipboard?.writeText(page()).then(() => toast('Adresse copiée', { icon: 'check-circle-fill' }), () => toast('Copie impossible'))

export function InstallSteps() {
  return android
    ? <p>Ouvre le menu <b>⋮</b> de Brave, puis touche <b>Ajouter à l’écran d’accueil</b>. Si Boum s’ouvre quand même avec la barre d’adresse, mets Brave à jour et refais l’icône.</p>
    : <p>Clique sur l’icône d’installation à droite de la barre d’adresse. Une fois Boum ouvert, clic droit sur son icône dans la barre des tâches, puis <b>Épingler</b>.</p>
}

// Accueil : une seule carte à la fois. Elle propose de l'aide, sans jamais dire qu'un navigateur est obligatoire.
export function BraveCard() {
  if (hidden.value || needsSafari() || (isBrave.value ? installed.value : ytExtVer.value)) return null
  return <section class="safari-card" aria-label="Aide pour bien démarrer">
    <button class="safari-close" aria-label="Masquer" onClick={hide}><Icon name="x-bold" size={13} /></button>
    {isBrave.value ? <>
      <b>Installe Boum comme une application</b>
      <p>Boum s’ouvre dans sa propre fenêtre, sans barre d’adresse. Brave bloque les pubs en arrière-plan.</p>
      {installer.value ? <div class="safari-act"><button class="btn btn-tinted btn-sm" onClick={() => install().then((ok) => ok && toast('Boum est installé', { icon: 'check-circle-fill' }))}>Installer Boum</button></div> : <InstallSteps />}
    </> : <>
      <b>Besoin d’un coup de main ?</b>
      <p>Boum marche ici, sans rien installer. On te montre aussi comment avoir moins de pubs.</p>
      <div class="safari-act"><button class="btn btn-tinted" onClick={() => openSheet('help')}>Voir l’aide simple</button></div>
    </>}
  </section>
}
