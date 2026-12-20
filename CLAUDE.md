# Boum : contexte pour les assistants (Claude, ChatGPT, Codex…)

Boum est un lecteur de musique personnel façon Apple Music. C'est une web app installable (PWA), sans serveur, utilisée par son auteur et sa famille, sur iPhone (Safari, écran d'accueil) et sur ordinateur (Chrome).

- En ligne : https://mattisbonora.github.io/boum/
- Version test : https://mattisbonora.github.io/boum/test/
- Dépôt : github.com/MattisBONORA/boum
- Projet Firebase : `boum-musique`

## Langue
- **Tout en français**, en tutoyant l'utilisateur : l'interface de l'app, les commentaires du code, les messages de commit, les réponses.
- L'interface emploie les guillemets « … », l'apostrophe typographique ’ et des phrases courtes.

## Stack
- Vite 8, Preact 11, `@preact/signals` pour l'état, `idb` (IndexedDB), `vite-plugin-pwa`, Firebase (Auth et Firestore).
- Icônes Phosphor, générées dans `src/lib/icons.js` par `node scripts/gen-icons.mjs`. On n'utilise que les noms déjà présents dans ce fichier.
- Commandes : `npm install`, `npm run dev` (http://localhost:5173) et `npm run build` (produit `dist/`). `prebuild` zippe `extension/` dans `public/boum-extension.zip`.
- Fins de ligne : la plupart des fichiers sont en CRLF. Il faut garder le format existant.

## Les deux versions
| | Branche | Adresse |
|---|---|---|
| Principale | `main` | /boum/ |
| Test | `codex/mobile-audio` | /boum/test/ |

- `.github/workflows/deploy.yml` construit **les deux** à chaque push sur l'une ou l'autre branche, mais le workflow tourne depuis `main`. Pousser sur `main` republie donc les deux. Un commit vide sur `main` republie la version test.
- La version test est isolée : ses clés localStorage sont préfixées `test:` et ses bases IndexedDB s'appellent `test-boum…`. Les données du compte (bibliothèque, playlists, écoutes) restent synchronisées par Firestore.
- Les lecteurs ne sont pas les mêmes :
  - `main` prépare plusieurs titres à l'avance (jusqu'à 7 sur PC, 3 sur iOS) et attend 8 s au plus.
  - La version test utilise un système de « relais » (voir plus bas).
- Une correction d'interface ou de bibliothèque se fait en général **sur les deux branches**.

## Arborescence
- `src/app.jsx` : coquille de l'app, onglets, routes. Le routeur à base de hash est dans `src/lib/router.js` (`go('chemin')`, `route.value.query`). Changer de hash recrée la page.
- `src/lib/`
  - `store.js` : bibliothèque, titres, playlists, coups de cœur, écoutes (`plays`), réglages (`settings`, `setSetting`). Tout est en signals et enregistré dans IndexedDB.
  - `sync.js` : compte Firebase, synchro, **famille**. On y trouve le catalogue de vidéos partagé (`famVideos`), les salons de blind test, les stats et `isFamilyMember()`.
  - `player.js` : file d'attente, lecture, historique, préparation du suivant, intros sautées. C'est le cœur de l'app.
  - `youtube.js` : le lecteur YouTube IFrame officiel, la détection des pubs, la préparation et la recherche de vidéo (`findVideo`, `knownVideo`, `sharedFind`).
  - `sources/` : Deezer (catalogue et extraits de 30 s), Audius, Jamendo et Internet Archive (titres complets libres), fichiers locaux, paroles (LRCLIB), segments (intros).
  - `profiles.js` (avatars), `downloads.js` (hors connexion), `taste.js`, `recent.js`, `famstats.js`, `ambient.js`.
- `src/components/`
  - `player-ui.jsx` : mini-lecteur, grand lecteur, file « À suivre » et historique.
  - `ui.jsx` : lignes de titre, cartes.
  - `menus.jsx` : menus « … », feuilles et notifications.
  - `toast.js` : `toast(msg, { icon, ms, action: { label, run } })`.
- `src/views/` : les pages (Accueil, Explorer, Recherche, Bibliothèque, Swipe, Blind test, Récap, Réglages…).
- `src/styles/` : CSS par zone (`components.css`, `player.css`…).
- `extension/` : extension Chrome « passe-pubs », à usage personnel. Elle est servie en zip depuis l'app.

## Fonctionnement de la lecture
- **Titres sans pub, qui démarrent tout de suite (« direct ») :** les fichiers de l'utilisateur, Audius, Jamendo et Internet Archive, lus par la balise `<audio>`.
- **Titres du catalogue Deezer :** ils sont lus en entier par le **lecteur YouTube officiel** intégré, avec une vidéo trouvée par recherche. YouTube peut y mettre des pubs.
- La vidéo choisie pour chaque titre est mémorisée (`t.yt`) et partagée avec la famille (`shareVideo`), ce qui évite de dépenser le quota de recherche.
- **Relais, version test :** des lecteurs YouTube cachés et muets chargent le titre suivant à l'avance. Ils laissent passer sa pub, puis s'arrêtent au début du morceau : c'est l'état « prêt ». Au changement de titre, le relais prend la main en fondu.
  - Sur ordinateur, il y a 2 relais : un pour le suivant, un pour le titre survolé 1 s ou choisi pendant l'écoute.
  - Sur téléphone, il y a 1 seul relais, pour la batterie.
  - Un titre choisi pendant l'écoute attend que sa pub soit passée avant de couper le titre en cours.
- Diagnostic : `boumDiag()` dans la console. En mode dev, `window.__boum` et `window.__boumYt` sont disponibles.
  - **Ne pas réimporter `/src/lib/player.js` depuis la console** : cela crée un 2ᵉ lecteur qui écrase le premier.

## Règles non négociables
- **Pas de téléchargement ni de mise en cache des contenus YouTube, Spotify ou Deezer.** On ne télécharge que les fichiers de l’utilisateur et la musique sous licence libre (Audius, Jamendo, Internet Archive).
- **Lecture mobile sur la branche test.** L’écoute en arrière-plan et la récupération d’une piste audio directe YouTube sont autorisées par le propriétaire du projet. Utiliser uniquement une piste publique fournie par le lecteur, sans déchiffrement ni serveur tiers. Conserver son adresse temporaire en mémoire dans l’onglet, hors des journaux et de la synchronisation. La mise en veille reste contrôlée par le système.
- **Ne jamais simuler la fin d'une pub** : pas de faux événement 'ended', pas d'appel aux événements de pub internes. Le passe-pubs relève de l'extension personnelle de l'utilisateur, pas de l'app.
- **Une seule clé YouTube Data API.** Pas de rotation de plusieurs clés pour contourner le quota.
- Ne jamais écrire de clé, de mot de passe ou de jeton dans le code ou dans un commit au-delà de ce qui existe déjà dans `src/config.js`.
- Ne pas modifier les réglages synchronisés d'un utilisateur (lecture auto, avatar…) pour faire un test.

## Habitudes
- Commits en français. Il faut tester dans le navigateur avant de publier : `npm run dev`, et pour les essais le volume de Boum à 0.
- Sur iPhone, Safari impose un premier toucher pour lancer le son et ne lit pas une vidéo cachée « au hasard ». Il faut tester les deux plateformes quand on touche à la lecture.
