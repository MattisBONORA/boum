import { signal } from '@preact/signals'
import { Icon } from './ui.jsx'
import { toast } from './toast.js'
import { isIOS, isStandalone } from '../lib/util.js'
import { ytExtVer } from '../lib/youtube.js'

// Ouvert depuis l’icône en plein écran, l’iPhone ne lance pas les extensions de Safari : le passe-pubs
// ne peut pas tourner. Aucun code de la page ne peut changer cela. On aide donc à ouvrir Boum dans Safari.
const KEY = 'boum-safari-vu'
const hidden = signal(false)
try { hidden.value = localStorage.getItem(KEY) === '1' } catch {}
export const needsSafari = () => isIOS() && isStandalone() && !ytExtVer.value

const page = () => location.origin + location.pathname
export function SafariButton() {
  return <div class="safari-act">
    <a class="btn btn-tinted btn-sm" href={page().replace(/^https:/, 'x-safari-https:')}><Icon name="arrow-square-out" size={16} />Ouvrir dans Safari</a>
    <button class="btn btn-gray btn-sm" onClick={() => navigator.clipboard?.writeText(page()).then(() => toast('Lien copié : colle-le dans Safari', { icon: 'check-circle-fill' }), () => toast('Copie impossible'))}>Copier le lien</button>
  </div>
}

export function SafariSteps() {
  return <ol>
    <li>Ouvre Boum dans <b>Safari</b> et vérifie que le passe-pubs est « Actif » dans Réglages → Lecture.</li>
    <li>Touche <b>Partager</b>, puis <b>Sur l’écran d’accueil</b>.</li>
    <li>Si « Ouvrir comme app web » apparaît, <b>désactive-le</b>, puis touche <b>Ajouter</b>.</li>
    <li>Supprime l’ancienne icône seulement après avoir vérifié que tes fichiers importés sont ailleurs : ils restent dans l’ancienne.</li>
  </ol>
}

export function SafariCard() {
  if (hidden.value || !needsSafari()) return null
  return <section class="safari-card" aria-label="Passe-pubs sur iPhone">
    <button class="safari-close" aria-label="Masquer" onClick={() => { hidden.value = true; try { localStorage.setItem(KEY, '1') } catch {} }}><Icon name="x-bold" size={13} /></button>
    <b>Des pubs trop longues ?</b>
    <p>Depuis cette icône, l’iPhone ne lance pas le passe-pubs. Dans Safari, il peut fonctionner.</p>
    <SafariButton />
    <details><summary>Faire une icône qui ouvre Safari</summary><SafariSteps /></details>
  </section>
}
