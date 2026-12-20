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

Dans **Réglages → Lecture → Passe-pubs mobile → Guide**, ouvre `boum.user.js` dans le navigateur qui servira à écouter la musique.

- Sur iPhone ou iPad, active [Userscripts](https://apps.apple.com/app/id1463298887) dans Safari. Ouvre le script puis confirme son installation dans le menu Userscripts. Si Safari télécharge le fichier, place-le dans le dossier indiqué par Userscripts.
- Sur Android, installe [Tampermonkey pour Firefox](https://addons.mozilla.org/android/addon/tampermonkey/) puis ouvre le script dans Firefox. Chrome Android ne charge pas l’extension de bureau.
- Autorise le gestionnaire sur Boum et les lecteurs intégrés de `www.youtube.com` et `www.youtube-nocookie.com`. Recharge la page et lance un titre YouTube. Dans Réglages → Lecture, le bouton vert **Actif** confirme que le script a répondu depuis le lecteur intégré. Touche-le pour ouvrir le guide et vérifier à nouveau la connexion. Utilise le navigateur, car l’app installée sur l’écran d’accueil peut ne pas exécuter les extensions.

Boum privilégie les fichiers disponibles sur l’appareil. Pour les titres du catalogue, un seul lecteur YouTube démarre à la demande. La pochette reste visible et la lecture attend en silence pendant une éventuelle publicité. L’extrait Deezer de 30 secondes sert de secours si le morceau complet est indisponible. Le script essaie d’avancer dans la partie déjà chargée de la publicité puis rétablit la vitesse normale. Le délai dépend de YouTube, du réseau et des restrictions de lecture automatique.

**En cas d’erreur.** Les crédits servent à rechercher une vidéo. Si le lecteur refuse une vidéo du catalogue, Boum essaie une autre version déjà connue, puis peut demander une recherche si aucune alternative n’est enregistrée. Un choix manuel reste prioritaire. Les erreurs de lecture et les extraits expirés ne doivent pas faire défiler la file. Le dernier problème est indiqué dans Réglages → Lecture sur mobile.

**Données et batterie.** Aucun autre lecteur ne charge les prochains morceaux. Les recherches YouTube ne partent plus au survol ni en parcourant les titres dans Swipe.

**Écran verrouillé.** Les fichiers importés, les téléchargements et les flux audio directs utilisent le lecteur audio du navigateur. Les commandes disponibles dépendent du système. Pour une vidéo YouTube, active **Afficher le clip** puis touche **Mini-lecteur** dans la vidéo si le navigateur le propose. Le script peut éviter une pause décidée par le lecteur intégré en arrière-plan. Le système reste libre de suspendre l’onglet ou la vidéo, notamment au verrouillage.

### Mode famille et écoute sur téléphone

- **Safari et Android.** Sur iPhone, Boum demande le mode audio de lecture musicale même lorsque la sonnerie est coupée. Dans Réglages → Lecture, touche **Tester** pour entendre deux notes locales sans clé. Si la vidéo avance en silence, touche **Activer le son** ou, avec le script 1.7, **Activer le son ici** dans le clip. Mets à jour le script depuis le guide sur le site utilisé. La vitesse demandée pendant une pub peut être limitée par le navigateur et par les données chargées.
- **Arrière-plan.** Dans le grand lecteur, ouvre **Arrière-plan**. Associe un fichier au titre ou sélectionne une version Audius disponible. L’association Audius suit ton compte. Le mode **Audio seul** saute les vidéos et les extraits sans les enlever de la file. Active la lecture auto pour enchaîner les morceaux. Tu peux aussi exporter un fichier vers VLC ou ouvrir le titre dans une autre app. L’écoute verrouillée sur YouTube dépend de Premium. Aucune app ne lit lorsque le téléphone est complètement éteint.
- **Recherches.** Les liens identifiés pour un même titre du catalogue sont partagés avec les membres et les playlists famille. Un choix manuel reste prioritaire chez toi. Lire une vidéo déjà identifiée ne consomme aucune recherche API. Dans l’onglet YouTube, les recherches explicites identiques réutilisent les résultats communs pendant 28 jours. La liste publique de vidéos trouvées est accessible à la famille, sans associer le nom du membre ni enregistrer les mots saisis en clair. Elle peut révéler le sujet recherché.
- **Transfert.** Ouvre Bibliothèque → Sur cet appareil dans les deux navigateurs avec le même compte synchronisé et sur le même Wi-Fi. Choisis **Envoyer** à la source puis **Recevoir** avec le code à huit chiffres sur l’autre appareil. Garde les pages ouvertes. Firestore sert à connecter les navigateurs pendant cinq minutes, puis les fichiers passent directement par WebRTC. Aucun son ne transite par Firestore. Sur un réseau qui bloque cette connexion, crée un paquet .boum et transfère-le par câble ou AirDrop. Ce paquet en clair est privé. Boum vérifie le compte et ignore les titres déjà copiés. Le stockage est propre au navigateur et au domaine. Un site de test ne peut pas récupérer automatiquement les fichiers du site principal.

## Valider une version

- En mode silencieux, vérifie les deux notes du test, un fichier importé, puis une vidéo connue. Passe quatre titres rapidement et vérifie que la pochette reste visible et que seul le dernier titre démarre. Ouvre « À suivre », fais défiler la file dans les deux sens et vérifie les commandes. Vérifie la pause, la reprise et le morceau suivant après verrouillage et après retour à l’écran.
- Sur téléphone, Réglages affiche le délai entre la demande de lecture et la confirmation du morceau complet par le lecteur YouTube. Cette mesure locale exclut la latence de la sortie audio physique.
- `npm run dev` et `npm run build` génèrent le ZIP et le script depuis `extension/`. Pour une prévisualisation privée, `BOUM_PREVIEW_ORIGIN=https://hote-de-test.example npm run build` ajoute uniquement cette origine HTTPS au script mobile de cette version.
- Pour les tests après `npm ci`, installe les navigateurs avec `npx playwright install chromium firefox webkit`. Libère le port 5173 puis lance `npm test`, `BROWSER=firefox npm test` et `BROWSER=webkit npm test`. Les tests utilisent une iframe YouTube simulée et un WAV local sans appeler les services externes. Ils ne reproduisent pas les contraintes matérielles d’un téléphone.
