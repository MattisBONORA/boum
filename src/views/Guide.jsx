import { href } from '../lib/router.js'

const cloud = (path, title) => <a href={'https://console.cloud.google.com/' + path} target="_blank" rel="noopener noreferrer">{title}</a>

function Steps({ title, children }) {
  return <details name="boum-help">
    <summary>{title}</summary>
    <ol>{children.map((step, i) => <li key={i}>{step}</li>)}</ol>
  </details>
}

export function Guide() {
  return <details class="set-group set-card guide">
    <summary>Notice d’installation et d’utilisation</summary>
    <p>Choisis une rubrique. Touche son titre une deuxième fois pour la fermer. Pour commencer, il suffit du lien Boum et du code de ta famille.</p>
    <Steps title="Première connexion et famille">
      <>Ouvre <b>{location.origin + location.pathname}</b> dans ton navigateur. Ajoute cette page à tes favoris pour la retrouver.</>
      <>Crée ton compte avec ton adresse e-mail et un mot de passe personnel. Sur un deuxième appareil, connecte-toi au même compte.</>
      <>Demande le code à la personne qui organise la famille. Elle le retrouve dans <b>Réglages → Famille → Voir le code actuel</b>. Saisis ce code à la première connexion.</>
      <>Dans <b>Recherche</b>, tape un artiste puis touche un titre. La famille réutilise les liens déjà trouvés. Chacun garde sa bibliothèque et ses propres fichiers.</>
    </Steps>
    <Steps title="iPhone et iPad · installer Boum ou utiliser Safari">
      <>Dans Safari, ouvre Boum. Touche <b>Partager</b> (le carré avec une flèche vers le haut), puis <b>Sur l’écran d’accueil → Ajouter</b>. Fais défiler les actions si besoin.</>
      <>Ouvre la nouvelle icône et connecte-toi. Pour utiliser le passe-pubs, ouvre plutôt Boum dans un onglet Safari. L’icône peut fonctionner sans les extensions.</>
      <>Pour le passe-pubs, installe <a target="_blank" rel="noopener" href="https://apps.apple.com/app/id1463298887">Userscripts</a>. Ouvre cette app, choisis un dossier dans Fichiers et retiens son nom.</>
      <>Dans les réglages de l’iPhone, ouvre <b>Apps → Safari → Extensions → Userscripts</b>. Active l’extension et autorise son accès à Boum et aux lecteurs www.youtube.com et www.youtube-nocookie.com.</>
      <>Dans Safari, reviens dans <b>Boum → Réglages → Lecture → Passe-pubs mobile</b>. Touche « Installer la version… ». Ouvre Userscripts depuis le menu de la page Safari et confirme. Si un fichier est téléchargé, déplace-le dans le dossier choisi. Garde une seule version active.</>
      <>Rouvre Boum dans Safari et lance un titre YouTube. Vérifie la mention <b>Actif</b> dans les réglages de Boum. Elle confirme la connexion du script. Certaines pubs restent imposées par le lecteur.</>
    </Steps>
    <Steps title="Android · écran d’accueil et Firefox">
      <>Dans Chrome, ouvre Boum puis le menu <b>⋮ → Ajouter à l’écran d’accueil</b>. Choisis « Installer » ou « Créer un raccourci » selon le téléphone.</>
      <>Pour le passe-pubs, installe Firefox pour Android. Dans Firefox, ouvre <a target="_blank" rel="noopener" href="https://addons.mozilla.org/android/addon/tampermonkey/">Tampermonkey</a> et touche « Ajouter à Firefox ». Chrome sur Android ne charge pas cette extension.</>
      <>Toujours dans Firefox, ouvre Boum, puis <b>Réglages → Lecture → Passe-pubs mobile → Installer la version…</b>. Confirme dans Tampermonkey et désactive toute ancienne copie du script Boum.</>
      <>Rouvre Boum dans Firefox. Lance une musique YouTube et vérifie que le bouton indique <b>Actif</b>. Pour garder cette fonction, continue à écouter dans Firefox.</>
    </Steps>
    <Steps title="Ordinateur · Chrome et Edge">
      <>Ouvre Boum. Pour lui donner sa propre fenêtre, clique sur l’icône <b>Installer</b> à droite de l’adresse si elle apparaît.</>
      <>Pour ajouter le passe-pubs, <a href={import.meta.env.BASE_URL + 'boum-extension.zip'} download>télécharge l’extension Boum</a>. Dans Téléchargements, fais un clic droit sur le fichier puis « Extraire tout ». Sur Mac, double-clique sur le fichier.</>
      <>Dans un nouvel onglet, écris <b>chrome://extensions</b> pour Chrome ou <b>edge://extensions</b> pour Edge. Appuie sur Entrée et active « Mode développeur ».</>
      <>Clique sur « Charger l’extension non empaquetée ». Choisis le dossier extrait <b>boum-extension</b> qui contient manifest.json. Garde ce dossier sur ton ordinateur.</>
      <>Recharge la page Boum. Lance un titre YouTube puis vérifie « Active » sous <b>Réglages → Lecture</b>.</>
    </Steps>
    <Steps title="YouTube · où trouver la clé de recherche">
      <>Regarde d’abord dans <b>Réglages → Famille</b>. Si une clé est partagée, tu peux déjà t’en servir. Les nouvelles recherches utilisent le quota du projet Google, commun aux utilisateurs de cette clé.</>
      <>Pour créer ta clé, ouvre {cloud('', 'Google Cloud')}. En haut, clique sur le nom du projet, puis « Nouveau projet ». Nomme-le et sélectionne-le une fois créé.</>
      <>Ouvre {cloud('apis/library/youtube.googleapis.com', 'YouTube Data API v3')} et clique sur <b>Activer</b>. Vérifie que le même projet reste sélectionné.</>
      <>Ouvre {cloud('apis/credentials', 'Identifiants')}, puis <b>Créer des identifiants → Clé API</b>. Dans les restrictions de l’application, choisis « Sites Web » et ajoute <b>{location.origin}/*</b>. Dans les restrictions d’API, sélectionne uniquement YouTube Data API v3. Enregistre.</>
      <>Copie la clé. Dans Boum, active <b>Réglages → Lecture → Lecture intégrale</b>, colle la clé dans le champ juste dessous et touche « OK ». Garde cette clé privée. L’organisateur peut la partager dans « Famille ».</>
      <>Si la clé est refusée, attends quelques minutes et vérifie le projet, l’API et l’adresse avec /*. Si le quota est épuisé, essaie un titre déjà trouvé. Le menu « Changer de version » permet de choisir un autre lien.</>
    </Steps>
    <Steps title="SoundCloud, Deezer, Audius et Jamendo">
      <>Dans Recherche, tape un artiste, touche <b>SoundCloud → Chercher sur SoundCloud</b>. Sur un morceau, choisis « Partager → Copier le lien ». Colle ce lien public dans Boum et touche « Ajouter et écouter ». Le lecteur officiel décide si la lecture est complète, limitée ou indisponible.</>
      <>L’onglet Catalogue utilise Deezer pour trouver les titres et les extraits. Boum cherche la version complète sur YouTube si la lecture intégrale est activée.</>
      <>Essaie <b>Audius</b> ou <b>Libre</b> pour Internet Archive. Ces recherches fonctionnent sans clé personnelle.</>
      <>Pour ajouter Jamendo, ouvre le <a href="https://devportal.jamendo.com/" target="_blank" rel="noopener">portail Jamendo</a>. Connecte-toi, crée une application et ouvre sa fiche. Copie son <b>Client ID</b>. Colle-le dans « Réglages → Lecture → Musique libre · Jamendo », touche « OK » puis essaie « Libre ».</>
    </Steps>
    <Steps title="Google Drive · créer l’identifiant et relier deux appareils">
      <>Si tu as déjà l’identifiant public de Boum qui finit par <b>.apps.googleusercontent.com</b>, va à l’étape 5. Chaque membre utilise son propre compte Google et l’espace disponible dessus.</>
      <>Dans Google Cloud, sélectionne le projet de l’application. Active {cloud('apis/library/drive.googleapis.com', 'Google Drive API')}. Ouvre {cloud('auth/overview', 'Google Auth Platform')}. Si « Premiers pas » apparaît, indique le nom de l’application, ton adresse de contact et le public concerné.</>
      <>Dans {cloud('auth/audience', 'Audience')}, si le projet est en test externe, ajoute chaque adresse Google autorisée dans <b>Utilisateurs tests → Add users</b>. Enregistre.</>
      <>Dans {cloud('auth/clients', 'Clients')}, ouvre le nom du client de type <b>Application Web</b>. Si ce type manque, crée un client de ce type. Dans « Origines JavaScript autorisées », ajoute exactement <b>{location.origin}</b> sans chemin ni barre à la fin. Enregistre et copie uniquement l’ID client. Ne communique jamais le secret client.</>
      <>Dans Boum, ouvre <a href={href('library/downloads')}>Sur cet appareil</a> puis Google Drive. Si le champ apparaît, colle l’ID. Touche « Connecter Google Drive ». Vérifie le projet et le compte avant d’autoriser l’accès aux données de l’application. En cas de doute, annule.</>
      <>Sur le deuxième appareil, ouvre les mêmes comptes Boum et Google. Connecte Drive de la même façon. Importe un petit fichier sur le premier appareil et garde les pages ouvertes. Sur le second, touche « Récupérer les fichiers manquants » si besoin.</>
      <>Les fichiers sont dans l’espace privé de Boum sur Drive. Une suppression locale conserve la copie distante. Google peut demander une reconnexion. Les liens de streaming restent des liens.</>
    </Steps>
    <Steps title="Écoute hors connexion, transfert et sauvegarde">
      <>Choisis <b>Réglages → Ma musique → Importer des fichiers audio</b>. Sélectionne tes fichiers dans Téléchargements ou Fichiers. Vérifie leur présence dans « Sur cet appareil ».</>
      <>Sans Drive, ouvre « Sur cet appareil » des deux côtés avec le même compte et le même Wi-Fi. Touche <b>Envoyer</b> sur la source. Saisis le code à huit chiffres sur l’autre appareil et touche <b>Recevoir</b>. Garde les pages ouvertes.</>
      <>Dans <b>Réglages → Lecture</b>, active « Priorité à l’arrière-plan » puis lance un titre. Boum essaie le lecteur audio du téléphone et garde ta file intacte. L’égaliseur est suspendu pour les pistes lues ainsi. Pour éviter les flux MP4 plus lourds, active aussi le mode éco.</>
      <>Pour écouter toute ta file écran verrouillé, ouvre <b>Arrière-plan</b> puis touche <b>Toute la file dans Brave</b> (sur Android, « Toute la file sur YouTube »). Boum envoie jusqu’à 50 titres d’un coup et ils s’enchaînent sans revenir dans l’app. La première fois, active « Enable Background Audio » dans les réglages Media de Brave.</>
      <>Pour un seul titre avec un lien YouTube, ouvre <b>Arrière-plan</b>. Touche « Installer » pour trouver le site officiel. Sur iPhone, choisis <b>Ouvrir dans Brave</b>, ajoute la vidéo à la playlist depuis la barre d’adresse puis lance-la dans Playlist. Sur Android, choisis <b>Ouvrir dans NewPipe</b> puis « Arrière-plan ». Vérifie que le son continue en verrouillant l’écran.</>
      <>Si ton navigateur refuse d’ouvrir l’app, copie le lien depuis le même menu. Colle-le dans la barre d’adresse de Brave ou la recherche NewPipe. Tu peux aussi copier les liens connus de ta file et les ajouter un à un. Certaines vidéos peuvent être indisponibles.</>
      <>Si la vidéo reste nécessaire, touche <b>Arrière-plan</b> dans le grand lecteur. Si « Utiliser la mini-fenêtre » apparaît, touche ce bouton puis « Mini-fenêtre » en haut de l’écran avant de changer d’app. Cette option ne garantit pas la lecture en veille.</>
      <>Essaie un fichier importé en mode avion puis verrouille l’écran. C’est le moyen le plus fiable pour écouter sans réseau. Les lecteurs intégrés peuvent s’arrêter en arrière-plan.</>
      <>Avant d’effacer les données du navigateur, utilise « Sauvegarder mes données » et conserve aussi tes fichiers audio séparément. Pour réimporter les données, choisis « Restaurer une sauvegarde » puis le fichier .json.</>
    </Steps>
    <Steps title="Batterie, son et chargement lent">
      <>Baisse le volume avant l’essai. Dans <b>Réglages → Mixage audio</b>, choisis « Équilibré », « Techno » ou « Voix ». Active « Gain supplémentaire » puis touche <b>+5 dB</b> ou <b>+8 dB</b>. Pour le lecteur YouTube, mets à jour le script ou l’extension et vérifie « YouTube · mix actif » pendant la musique. Le même mixage s’ouvre depuis le grand lecteur, avec l’icône de curseurs. Si le navigateur refuse le traitement, le son reste d’origine. Choisis « Original » pour revenir à une écoute sans gain.</>
      <>Sur téléphone, active <b>Réglages → Lecture → Économie d’énergie</b>. Le lecteur devient noir et jaune. Garde Boum visible pour préparer le suivant dans les 30 dernières secondes. Active « Lecture automatique » pour enchaîner.</>
      <>Si tu n’entends rien, touche « Tester » dans Lecture. Vérifie le volume multimédia et la sortie Bluetooth. Si les deux notes passent, reviens au morceau et touche « Activer le son » si proposé. Boum retient ce choix deux heures sur ce navigateur. Si le téléphone refuse la reprise, un nouveau toucher reste nécessaire.</>
      <>Si un titre est lent, regarde les temps sous « Passe-pubs mobile ». Compare un titre connu et un nouveau. Pour demander de l’aide, indique le navigateur et les durées, sans envoyer de clé ni de mot de passe.</>
      <>Pour identifier une musique sur iPhone, suis les étapes « Reconnaître un son » plus bas dans les réglages. Elles expliquent comment créer le raccourci Shazam.</>
    </Steps>
    <Steps title="Blind test en famille et revanche">
      <>Dans <b>Blind test → En famille, à distance</b>, une personne crée la partie et choisit le thème. Les autres ouvrent Blind test et touchent « Rejoindre » sur le même salon.</>
      <>L’hôte lance la partie. Les titres sont visibles dès le départ. Les noms des artistes apparaissent après six secondes d’écoute.</>
      <>À la fin, reste sur le classement. L’hôte touche « Revanche ». Les autres touchent « Rejoindre la revanche ». Vérifie que tout le monde est présent avant de relancer.</>
    </Steps>
  </details>
}
