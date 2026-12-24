// Dessine toutes les icônes de Boum : un « b » en forme d'écouteur, avec un vinyle dedans.
// Lancer « node scripts/gen-logo.mjs » après un changement. Le logo du menu est dans src/app.jsx (Logo).
import { writeFileSync } from 'node:fs'
import sharp from 'sharp'

const OUT = 'public/icons/'
const RED = '#ff3d55'
// Branche courte, sans trou ni anneau au milieu : sinon on croit voir un phare.
const SHELL = 'M14.500 16.750A4.750 4.750 0 0 1 24 16.750V19.410A3 3 0 0 0 27.615 22.350A16.500 16.500 0 1 1 14.500 38.500Z'

const defs = `<defs>
<linearGradient id="fond" x1=".2" y1="0" x2=".6" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#e9ebf0"/></linearGradient>
<linearGradient id="coque" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a4d57"/><stop offset=".5" stop-color="#1e2027"/><stop offset="1" stop-color="#0b0c10"/></linearGradient>
<linearGradient id="disque" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a3c46"/><stop offset="1" stop-color="#0e0f14"/></linearGradient>
<linearGradient id="metal"><stop offset="0" stop-color="#7f8794"/><stop offset=".35" stop-color="#f7f8fa"/><stop offset="1" stop-color="#767e8b"/></linearGradient>
<linearGradient id="tube"><stop offset="0" stop-color="#8b93a3" stop-opacity=".5"/><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset=".62" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#7d8595" stop-opacity=".6"/></linearGradient>
<linearGradient id="fondu" x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stop-color="#fff"/><stop offset="1"/></linearGradient>
<mask id="haut"><rect x="10" y="12" width="20" height="15" fill="url(#fondu)"/></mask><clipPath id="bord"><path d="${SHELL}"/></clipPath>
<filter id="flou" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.300"/></filter>
</defs>`

const mark = `<path d="${SHELL}" transform="translate(0 1.400)" opacity=".22" filter="url(#flou)"/>
<path d="${SHELL}" fill="url(#coque)"/>
<g clip-path="url(#bord)"><rect x="14.500" y="12" width="9.500" height="15" fill="url(#tube)" mask="url(#haut)"/><rect x="14.500" y="12" width="9.500" height="2.600" fill="url(#metal)"/></g>
<path d="M37.831 25.653A14.550 14.550 0 0 1 43.847 31.669" fill="none" stroke="#111319" stroke-width="2.100" stroke-linecap="round"/>
<circle cx="31" cy="38.500" r="12.600" fill="url(#disque)"/>
<g fill="none" stroke="#fff"><g stroke-width=".7" opacity=".2"><circle cx="31" cy="38.500" r="10.460"/><circle cx="31" cy="38.500" r="8.440"/></g>
<g stroke-width="1.700" stroke-linecap="round"><path d="M20.900 36.300A10.300 10.300 0 0 1 28.300 28.600" opacity=".5"/><path d="M41.100 40.700A10.300 10.300 0 0 1 33.700 48.400" opacity=".28"/></g></g>
<circle cx="31" cy="38.500" r="4.910" fill="${RED}"/><circle cx="31" cy="38.500" r="1.150" fill="#fff"/>`

// Version sombre : fond noir, écouteur blanc.
const night = (s) => s
  .replace('<stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#e9ebf0"/>', '<stop offset="0" stop-color="#2f313b"/><stop offset="1" stop-color="#0b0c10"/>')
  .replace('<stop offset="0" stop-color="#4a4d57"/><stop offset=".5" stop-color="#1e2027"/><stop offset="1" stop-color="#0b0c10"/>', '<stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#f6f7f9"/><stop offset="1" stop-color="#cfd4dc"/>')
  .replace('opacity=".22"', 'opacity=".6"')

// Très petit (onglet du navigateur) : plus grand et sans détails, sinon tout se brouille.
// Le navigateur choisit tout seul la version claire ou sombre.
const tiny = `<path class="b" d="${SHELL}" fill="#16171d"/><circle class="d" cx="31" cy="38.500" r="11.500" fill="#16171d"/><circle cx="31" cy="38.500" r="6.500" fill="${RED}"/><circle cx="31" cy="38.500" r="2" fill="#fff"/>`

const svg = (art, { rx = 0, scale = 1 } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${art === tiny ? '<style>@media (prefers-color-scheme:dark){.f{fill:#0e0f14}.b{fill:#fff}}</style>' : defs}<rect class="f" width="64" height="64" rx="${rx}" fill="${art === tiny ? '#fff' : 'url(#fond)'}"/><g transform="translate(32 32) scale(${scale}) translate(-31 -33.500)">${art}</g></svg>`
const png = (s, size) => sharp(Buffer.from(s), { density: 72 * size / 64 * 2 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer()

// L'icône installée est la sombre : une app web n'en a qu'une, elle ne suit pas le thème du téléphone.
const square = night(svg(mark, { scale: 1.26 })) // iPhone : il arrondit lui-même
const round = night(svg(mark, { rx: 14.4, scale: 1.26 })) // ordinateur : affichée telle quelle
const safe = night(svg(mark, { scale: 0.99 })) // Android : découpée en rond ou en goutte
const tab = svg(tiny, { rx: 14.4, scale: 1.16 })

writeFileSync(OUT + 'icon.svg', square + '\n')
writeFileSync(OUT + 'favicon.svg', tab + '\n')
for (const [name, s, size] of [
  ['apple-touch-icon-180x180.png', square, 180],
  ['pwa-64x64.png', round, 64],
  ['pwa-192x192.png', round, 192],
  ['pwa-512x512.png', round, 512],
  ['maskable-icon-512x512.png', safe, 512]
]) writeFileSync(OUT + name, await png(s, size))

// favicon.ico : une seule image de 48 px.
const p = await png(tab, 48)
const h = Buffer.alloc(22)
h.writeUInt16LE(1, 2); h.writeUInt16LE(1, 4)
h[6] = 48; h[7] = 48
h.writeUInt16LE(1, 10); h.writeUInt16LE(32, 12)
h.writeUInt32LE(p.length, 14); h.writeUInt32LE(22, 18)
writeFileSync(OUT + 'favicon.ico', Buffer.concat([h, p]))
console.log('Icônes créées dans ' + OUT)
