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
      includeAssets: ['icons/*.png', 'icons/*.svg'],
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
        // « ?v=2 » : l'adresse change avec le dessin, sinon les applications déjà installées gardent l'ancienne icône.
        icons: [
          { src: 'icons/pwa-192x192.png?v=2', sizes: '192x192', type: 'image/png' },
          { src: 'icons/pwa-512x512.png?v=2', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-icon-512x512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        // Les gestionnaires de scripts doivent recevoir le fichier du réseau.
        globIgnores: ['**/*.user.js'],
        // La version principale ne doit pas répondre à la place des versions test, rangées dans ses sous-dossiers.
        navigateFallbackDenylist: [/\.user\.js(?:\?|$)/, ...(DIR ? [] : [/\/test[23]?\//])],
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: ({ url, request }) => request.destination === 'image',
            handler: 'CacheFirst',
            options: { cacheName: 'images', expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 60 } }
          }
        ]
      }
    })
  ],
  build: { target: 'es2020', chunkSizeWarningLimit: 1200, assetsDir: '' }
})
