# Boum

**▶ Ouvrir l’app : https://mattisbonora.github.io/boum/** (sur iPhone : Safari → Partager → « Sur l’écran d’accueil »)

Lecteur de musique personnel, gratuit et sans pub, façon Apple Music. Web app installable (iPhone et ordinateur), sans serveur.

## Ce qu'elle fait
- **Catalogue mondial** (recherche, artistes, albums, classements, genres) via l'API publique Deezer, avec extraits de 30 s.
- **Lecture intégrale** des vidéos disponibles via le lecteur YouTube intégré. Seule la recherche de nouvelles vidéos demande une clé API.
- **Tes fichiers** (MP3, M4A, FLAC…) importés dans l'app : lecture complète, hors connexion, écran verrouillé.
- **Audius** : titres complets gratuits, téléchargeables pour l'écoute hors connexion.
- Bibliothèque, playlists, coups de cœur, file d'attente, lecture aléatoire / répétition, paroles synchronisées (LRCLIB).
- **Blind test** (plusieurs modes) et **Récap annuel** façon Wrapped + statistiques.
- **Compte + synchro** iPhone ⇄ ordinateur via Firebase (config dans `src/config.js`).
- Export des playlists (CSV / TuneMyMusic) et liens « Ouvrir dans » Apple Music, Spotify, Deezer, YouTube Music, SoundCloud.

## Développer
```
npm install
npm run dev      # http://localhost:5173
npm run build    # génère dist/ (site statique)
```

## Mettre en ligne
`dist/` est un site statique : n'importe quel hébergeur gratuit convient (GitHub Pages, Firebase Hosting, Netlify…).

## Réglages à connaître
- `src/config.js` : nom de l'app, clé YouTube, configuration Firebase, couleurs.
- Icônes : `node scripts/gen-icons.mjs` (Phosphor Icons) et `npx pwa-assets-generator` (icône d'app depuis `public/icons/icon.svg`).

## Écouter sur téléphone

Ouvre [Boum test](https://mattisbonora.github.io/boum/test/) dans ton navigateur. Dans **Réglages → Lecture → Passe-pubs mobile → Guide**, ouvre le [script 1.14](https://mattisbonora.github.io/boum/test/boum.user.js). Si tu as déjà le script, remplace l’ancienne version puis recharge Boum.

- Sur iPhone ou iPad, active [Userscripts](https://apps.apple.com/app/id1463298887) dans Safari. Ouvre le script puis confirme son installation dans le menu Userscripts. Si Safari télécharge le fichier, place-le dans le dossier indiqué par Userscripts.
- Sur Android, installe [Tampermonkey pour Firefox](https://addons.mozilla.org/android/addon/tampermonkey/) puis ouvre le script dans Firefox. Chrome Android ne charge pas l’extension de bureau.
- Autorise le gestionnaire sur Boum et les lecteurs intégrés de `www.youtube.com` et `www.youtube-nocookie.com`. Recharge la page et lance un titre YouTube. Dans Réglages → Lecture, le bouton vert **Actif** confirme que le script a répondu depuis le lecteur intégré. Touche-le pour ouvrir le guide et vérifier à nouveau la connexion. Utilise le navigateur, car l’app installée sur l’écran d’accueil peut ne pas exécuter les extensions.

Boum utilise en priorité les fichiers de l’appareil et les versions audio que tu as associées à tes titres. Pour une vidéo, laisse **Afficher le clip** désactivé afin de garder la pochette à l’écran. Le script essaie d’avancer dans la partie déjà chargée de la publicité et rétablit ensuite la vitesse normale. L’extrait Deezer de 30 secondes sert de secours si le morceau complet est indisponible. Le délai dépend du lecteur, du réseau et des restrictions de lecture automatique. Dans **Réglages → Lecture**, tu peux voir les dernières durées de démarrage, de préparation et de coupure détectées.

**En cas d’erreur.** Les crédits servent à rechercher une vidéo. Si le lecteur refuse une vidéo du catalogue, Boum essaie une autre version déjà connue, puis peut demander une recherche si aucune alternative n’est enregistrée. Un choix manuel reste prioritaire. Les erreurs de lecture et les extraits expirés ne doivent pas faire défiler la file. Le dernier problème est indiqué dans Réglages → Lecture sur mobile.

**Mixage et volume.** Dans le grand lecteur (bouton **Réglages** en haut à droite sur ordinateur, icône de curseurs en bas sur téléphone) ou dans **Réglages → Mixage audio**, choisis Original, Équilibré, Techno ou Voix, puis active « Gain supplémentaire » si un titre est trop faible. Le profil et le gain s’appliquent aux fichiers, à Audius, Jamendo, Internet Archive et aux extraits. Pour les vidéos YouTube, il faut l’extension ou le script 1.14 et un navigateur compatible. Sur téléphone, « Mixage des vidéos YouTube » est coupé au départ, car le son d’origine résiste mieux à l’écran verrouillé. SoundCloud garde son son d’origine. Un limiteur contient les crêtes.

**Données et batterie.** Sur téléphone, un seul lecteur secondaire prépare le titre suivant. Quand tu choisis un autre titre, il devient prioritaire. La préparation vidéo automatique s’interrompt en pause ou quand tu quittes l’écran. Elle ne démarre pas si le navigateur signale une connexion 2G ou le mode économie de données. Boum peut aussi préparer un fichier local pour le lire dès la fin du morceau en cours.

**Écran verrouillé.** Les fichiers importés et les flux audio directs passent par le lecteur audio du téléphone. Sur mobile, le script peut aussi proposer une piste audio si le lecteur intégré fournit une adresse publique temporaire et compatible. Cette adresse reste en mémoire dans l’onglet. Elle ne rejoint ni le compte ni la bibliothèque. Si la piste échoue, Boum reprend la vidéo en mode normal. Le téléphone peut suspendre une vidéo en veille. Le script ne garantit ni l’absence de pub ni l’écoute écran verrouillé pour tous les titres.

### Mode famille et écoute sur téléphone

- **Safari et Android.** Sur iPhone, Boum demande le mode de lecture musicale même lorsque la sonnerie est coupée. Dans Réglages → Lecture, touche **Tester** pour entendre deux notes locales sans clé. Si le navigateur demande un geste, touche **Activer le son**.
- **Arrière-plan.** Dans le grand lecteur, ouvre **Arrière-plan**. Touche **Continuer en audio** si une piste s’est rendue disponible après le démarrage. Tu peux aussi associer un fichier au titre ou sélectionner une version Audius gratuite. L’association Audius suit ton compte. Le mode **Audio seul** saute les vidéos et les extraits sans les enlever de la file. Active la lecture auto pour enchaîner les morceaux. Tu peux aussi exporter un fichier vers VLC ou ouvrir le titre dans une autre app.
- **Recherches.** Les liens identifiés pour un même titre du catalogue sont partagés avec les membres et les playlists famille. Un choix manuel reste prioritaire chez toi. Lire une vidéo déjà identifiée ne consomme aucune recherche API. Dans l’onglet YouTube, les recherches explicites identiques réutilisent les résultats communs pendant 28 jours. La liste publique de vidéos trouvées est accessible à la famille, sans associer le nom du membre ni enregistrer les mots saisis en clair. Elle peut révéler le sujet recherché.
- **Transfert.** Ouvre Bibliothèque → Sur cet appareil dans les deux navigateurs avec le même compte synchronisé et sur le même Wi-Fi. Choisis **Envoyer** à la source puis **Recevoir** avec le code à huit chiffres sur l’autre appareil. Garde les pages ouvertes. Firestore sert à connecter les navigateurs pendant cinq minutes, puis les fichiers passent directement par WebRTC. Aucun son ne transite par Firestore. Sur un réseau qui bloque cette connexion, crée un paquet .boum et transfère-le par câble ou AirDrop. Ce paquet en clair est privé. Boum vérifie le compte et ignore les titres déjà copiés. Le stockage est propre au navigateur et au domaine. Un site de test ne peut pas récupérer automatiquement les fichiers du site principal.

## Valider une version

- En mode silencieux, vérifie les deux notes du test, un fichier importé, puis une vidéo connue. Passe quatre titres rapidement et vérifie que la pochette reste visible et que seul le dernier titre démarre. Ouvre « À suivre », fais défiler la file dans les deux sens et vérifie les commandes. Vérifie la pause, la reprise et le morceau suivant après verrouillage et après retour à l’écran.
- Sur téléphone, Réglages affiche le délai entre la demande de lecture et la confirmation du morceau complet par le lecteur YouTube. Cette mesure locale exclut la latence de la sortie audio physique.
- `npm run dev` et `npm run build` génèrent le ZIP et le script depuis `extension/`. Pour une prévisualisation privée, `BOUM_PREVIEW_ORIGIN=https://hote-de-test.example npm run build` ajoute uniquement cette origine HTTPS au script mobile de cette version.
- Pour les tests après `npm ci`, installe les navigateurs avec `npx playwright install chromium firefox webkit`. Libère le port 5173 puis lance `npm test`, `BROWSER=firefox npm test` et `BROWSER=webkit npm test`. Les tests utilisent une iframe YouTube simulée et un WAV local sans appeler les services externes. Ils ne reproduisent pas les contraintes matérielles d’un téléphone.
