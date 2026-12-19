# Boum

**▶ Ouvrir l’app : https://mattisbonora.github.io/boum/** (sur iPhone : Safari → Partager → « Sur l’écran d’accueil »)

Lecteur de musique personnel, gratuit et sans pub, façon Apple Music. Web app installable (iPhone et ordinateur), sans serveur.

## Ce qu'elle fait
- **Catalogue mondial** (recherche, artistes, albums, classements, genres) via l'API publique Deezer, avec extraits de 30 s.
- **Lecture intégrale** de n'importe quel titre via le lecteur YouTube officiel intégré (clé YouTube Data API gratuite, dans `src/config.js` ou Réglages).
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
- Autorise le gestionnaire sur Boum et les lecteurs intégrés de `www.youtube.com` et `www.youtube-nocookie.com`. Recharge la page et lance un titre YouTube. Reviens dans Réglages pour vérifier la détection dans cette session. Utilise le navigateur, car l’app installée sur l’écran d’accueil peut ne pas exécuter les extensions.

Le lecteur privilégie une copie locale du titre. Sinon, pour un titre du catalogue, il lance l’extrait Deezer pendant la recherche et le chargement de YouTube. Une vidéo déjà préparée démarre directement. Le script tente d’avancer les pubs dans la partie chargée puis rétablit la vitesse normale. La disponibilité des extraits, le réseau, les restrictions de lecture automatique et le lecteur YouTube peuvent allonger le délai. Cinq secondes est un objectif.

**Données et batterie.** Boum prépare jusqu’à cinq titres suivants, deux à la fois. Sur téléphone, il arrête les préparations en cours à la pause et en arrière-plan, tout en gardant les titres déjà prêts en pause. Le réglage mobile est indépendant du réglage ordinateur. La préparation est désactivée par défaut si le navigateur signale l’économiseur de données ou une connexion 2G. Touche la pastille dans le lecteur pour modifier la limite.

**Écran verrouillé.** Les fichiers importés, les téléchargements et les flux audio directs utilisent le lecteur audio du navigateur. Les commandes disponibles dépendent du système. Pour une vidéo YouTube, active **Afficher le clip** puis touche **Mini-lecteur** dans la vidéo si le navigateur le propose. Le script peut éviter une pause décidée par le lecteur intégré en arrière-plan. Le système reste libre de suspendre l’onglet ou la vidéo, notamment au verrouillage.

## Valider une version

- Lance une file de six titres ou plus. Chronomètre le départ à froid, attends la pastille « +5 », puis passe quatre titres rapidement. Vérifie la pause, la reprise et le morceau suivant après verrouillage et après retour à l’écran. Recommence avec la préparation coupée et avec un fichier local.
- Sur téléphone, Réglages affiche les derniers délais mesurés dans cet onglet. Le premier part de la demande de lecture et va jusqu’au démarrage de l’extrait et à la confirmation du morceau complet par le lecteur. Le temps de préparation d’un titre suivant part de l’affectation de la vidéo à un lecteur. Ces mesures locales ne mesurent pas la sortie audio physique.
- `npm run dev` et `npm run build` génèrent le ZIP et le script depuis `extension/`. Pour une prévisualisation privée, `BOUM_PREVIEW_ORIGIN=https://hote-de-test.example npm run build` ajoute uniquement cette origine HTTPS au script mobile de cette version.
- Pour les tests après `npm ci`, installe les navigateurs avec `npx playwright install chromium firefox webkit`. Libère le port 5173 puis lance `npm test`, `BROWSER=firefox npm test` et `BROWSER=webkit npm test`. Les tests utilisent une iframe YouTube simulée et un WAV local sans appeler les services externes. Ils ne reproduisent pas les contraintes matérielles d’un téléphone.
