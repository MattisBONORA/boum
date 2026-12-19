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
