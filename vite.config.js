import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'
import { VitePWA } from 'vite-plugin-pwa'

// Numéro de version affiché dans Réglages (date de construction + commit), pour savoir quelle version tourne.
const stamp = new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const BUILD = stamp + (process.env.GITHUB_SHA ? ' · ' + process.env.GITHUB_SHA.slice(0, 7) : ' · local')

// Le même code sert à la version principale et à test 3. En ligne, les versions test se construisent dans
// un dossier « test…-src » (voir .github/workflows/deploy.yml) : c'est ce qui les distingue.
const DIR = /(test\d?)-src$/.exec(process.cwd())?.[1]
const NAME = DIR === 'test3' ? 'Boum 3' : 'Boum'

export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [
    preact(),
    VitePWA({
      registerType: 'autoUpdate',
      // Les icônes sont déjà dans globPatterns. Les lister deux fois bloquait tout le cache : Boum ne s'ouvrait pas sans réseau.
      includeManifestIcons: false,
      manifest: {
        // Nom propre à test 3, pour la reconnaître une fois installée.
        name: NAME,
        short_name: NAME,
        description: 'Ta musique, toute ta musique. Gratuit.',
        lang: 'fr',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#000000',
        theme_color: '#000000',
        // « ?v=4 » : l'adresse change avec le dessin, sinon les applications déjà installées gardent l'ancienne icône.
        icons: [
          { src: 'icons/pwa-192x192.png?v=4', sizes: '192x192', type: 'image/png' },
          { src: 'icons/pwa-512x512.png?v=4', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-icon-512x512.png?v=4', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        // Les gestionnaires de scripts doivent recevoir le fichier du réseau.
        globIgnores: ['**/*.user.js'],
        // Seuls les fichiers au nom unique (« index-Ab12Cd34.js ») se passent de numéro de version.
        // Par défaut, index.html aussi serait gardé pour toujours, sans jamais se mettre à jour.
        dontCacheBustURLsMatching: /-[\w-]{8}\.(?:js|css|woff2)$/,
        // Un fichier demandé directement (extension en zip, icône…) n'est pas une page de Boum.
        // La version principale ne doit pas répondre à la place des versions test, rangées dans ses sous-dossiers.
        navigateFallbackDenylist: [/\.user\.js(?:\?|$)/, /\.(?:zip|svg|png|ico|webmanifest)(?:\?|$)/, ...(DIR ? [] : [/\/test[23]?(?:\/|\?|$)/])],
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,wav}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // Rien d'autre que les fichiers de l'app : pochettes, YouTube et musique passent en direct, comme avant.
        navigateFallback: 'index.html'
      }
    })
  ],
  build: { target: 'es2020', chunkSizeWarningLimit: 1200, assetsDir: '' }
})
