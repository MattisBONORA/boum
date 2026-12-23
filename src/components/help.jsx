import { version as scriptVersion } from '../../extension/manifest.json'
import { Icon } from './ui.jsx'
import { closeSheet } from './menus.jsx'
import { InstallSteps, copyPage, inBraveAndroid } from './brave.jsx'
import { href } from '../lib/router.js'
import { isIOS, isStandalone } from '../lib/util.js'
import { isBrave, installer, installed, install } from '../lib/brave.js'
import { ytExtVer } from '../lib/youtube.js'

// Aide simple : une seule colonne, des mots de tous les jours, et seulement les étapes de l'appareil
// utilisé. À relire à voix haute avant de la changer : quelqu'un qui n'y connaît rien doit comprendre.
const ua = navigator.userAgent
const android = /Android/i.test(ua)
const safari = () => isIOS() && !isStandalone() && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) && !isBrave.value
const Out = ({ to, children }) => <a class="btn btn-fill help-btn" href={to} target="_blank" rel="noopener noreferrer">{children}</a>

function Ready({ children }) {
  return <p class="help-ok"><Icon name="check-circle-fill" size={24} /><span>{children}</span></p>
}

function Android() {
  return <ol>
    <li>Installe l’application <b>Brave</b>. Elle est gratuite.<Out to="https://play.google.com/store/apps/details?id=com.brave.browser">Installer Brave</Out></li>
    <li>Reviens ici, puis touche ce bouton.<a class="btn btn-fill help-btn" href={inBraveAndroid()}>Ouvrir Boum dans Brave</a></li>
    <li>Connecte-toi avec <b>le même compte</b>. Tu retrouves ta musique.</li>
    <li>Dans Brave, ouvre le menu <b>⋮</b> et touche <b>Ajouter à l’écran d’accueil</b>. Boum s’ouvre ensuite en plein écran, comme une application.</li>
  </ol>
}

function Iphone() {
  if (!safari()) return <ol>
    <li>Ouvre Boum dans <b>Safari</b>. C’est l’application avec une boussole bleue.<a class="btn btn-fill help-btn" href={(location.origin + location.pathname).replace(/^https:/, 'x-safari-https:')}>Ouvrir dans Safari</a></li>
    <li>Dans Safari, rouvre cette aide pour la suite.</li>
  </ol>
  return <>
    <p>À faire une seule fois. Compte 5 minutes. Demande de l’aide si tu bloques.</p>
    <ol>
      <li>Installe l’application <b>Userscripts</b>. Elle est gratuite.<Out to="https://apps.apple.com/app/id1463298887">Installer Userscripts</Out></li>
      <li>Ouvre-la une fois et choisis un dossier.</li>
      <li>Ouvre les <b>Réglages</b> de l’iPhone, puis <b>Apps → Safari → Extensions → Userscripts</b>. Active-la et choisis <b>Autoriser</b> pour tous les sites YouTube proposés.</li>
      <li>Reviens dans Safari et touche ce bouton, puis confirme dans Userscripts.<Out to={import.meta.env.BASE_URL + 'boum-' + scriptVersion + '.user.js'}>Ajouter le passe-pubs</Out></li>
      <li>Ferme Boum, rouvre-le et lance une musique.</li>
    </ol>
  </>
}

function Computer() {
  return <>
    <ol>
      <li>Installe <b>Brave</b>. C’est un navigateur gratuit, comme Chrome.<Out to="https://brave.com/fr/download/">Installer Brave</Out></li>
      <li>Copie l’adresse de Boum, puis colle-la en haut de Brave.<button class="btn btn-fill help-btn" onClick={copyPage}>Copier l’adresse</button></li>
      <li>Connecte-toi avec <b>le même compte</b>. Tu retrouves ta musique.</li>
    </ol>
    <p>Tu préfères garder ton navigateur ? <a class="link" href={href('settings')} onClick={closeSheet}>Ajoute l’extension Boum</a>.</p>
  </>
}

function Fewer() {
  if (ytExtVer.value) return <Ready>Le passe-pubs est actif. Rien à faire.</Ready>
  if (isBrave.value) return <Ready>Brave enlève les pubs. Rien à faire.</Ready>
  return isIOS() ? <Iphone /> : android ? <Android /> : <Computer />
}

function HomeIcon() {
  // Une icône garde pour toujours le navigateur qui l'a créée : depuis Chrome, elle garderait les pubs.
  if (android && !isBrave.value && !ytExtVer.value) return <>
    <p>Ajoute l’icône <b>depuis Brave</b>, avec l’étape 4 ci-dessus. Ainsi, elle passe par Brave sans que tu le voies.</p>
    <p>Tu as déjà une icône Boum ? Elle ouvre encore l’ancien navigateur. Utilise la nouvelle.</p>
  </>
  if (installed.value) return <Ready>L’icône est déjà installée.</Ready>
  if (isIOS()) return <>
    <ol>
      <li>Dans Safari, touche <b>Partager</b> : le carré avec une flèche vers le haut.</li>
      <li>Touche <b>Sur l’écran d’accueil</b>.</li>
      <li>Si tu vois « Ouvrir comme app web », choisis :
        <br /><b>Éteint</b> : le passe-pubs marche, mais la barre de Safari reste visible.
        <br /><b>Allumé</b> : plein écran, comme une application, mais le passe-pubs ne marche pas.</li>
      <li>Touche <b>Ajouter</b>.</li>
    </ol>
  </>
  if (installer.value) return <button class="btn btn-fill help-btn" onClick={install}>Installer Boum</button>
  return isBrave.value ? <InstallSteps /> : android
    ? <p>Ouvre le menu <b>⋮</b> en haut à droite, puis touche <b>Ajouter à l’écran d’accueil</b>.</p>
    : <p>Clique sur l’icône d’installation, à droite de l’adresse en haut de l’écran.</p>
}

export function HelpSheet() {
  return <div class="help">
    <h3 class="sheet-title">Aide simple</h3>
    <Ready><b>Boum marche ici, comme il est.</b> Tu peux écouter ta musique sans rien installer.</Ready>
    <h4>Moins de pubs</h4>
    {!ytExtVer.value && !isBrave.value && <p>YouTube met souvent une pub avant la musique. Pour l’éviter :</p>}
    <Fewer />
    <h4>Une icône pour ouvrir Boum</h4>
    <HomeIcon />
    <h4>Un souci ?</h4>
    <details><summary>La musique met du temps à partir</summary><p>C’est YouTube qui fait patienter, souvent moins de 10 secondes. Laisse la page ouverte. Ensuite, Boum prépare la musique suivante à l’avance.</p></details>
    <details><summary>Je n’entends rien</summary><p>Monte le son de l’appareil. Si le bouton « Activer le son » apparaît, touche-le.</p></details>
    <details><summary>Je ne retrouve pas ma musique</summary><p>Vérifie que tu es connecté avec la même adresse e-mail que d’habitude, dans les Réglages. Les fichiers que tu as importés restent sur l’appareil où tu les as ajoutés.</p></details>
  </div>
}
