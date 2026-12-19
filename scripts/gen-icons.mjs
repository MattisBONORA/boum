// Génère src/lib/icons.js à partir de Phosphor Icons (MIT). Ajouter un nom ici puis relancer : node scripts/gen-icons.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
const base = 'node_modules/@phosphor-icons/core/assets'
const regular = `house magnifying-glass squares-four music-notes playlist gear plus dots-three heart download-simple check-circle caret-left caret-right caret-down caret-up x shuffle repeat repeat-once queue quotes speaker-high speaker-low speaker-x upload-simple link share-network trash pencil-simple user-circle cloud-check cloud-slash sparkle trophy timer lightning vinyl-record disc music-note list arrow-square-out file-audio folder-open export clock chart-bar star waveform users check warning info arrows-clockwise sign-out youtube-logo spotify-logo soundcloud-logo apple-logo play pause skip-back skip-forward microphone-stage fire crown headphones radio dots-six-vertical arrow-circle-down globe-simple keyboard hand-tap books cards stack arrow-right image gift calendar-blank moon sun shuffle-angular confetti question eye eye-slash copy download arrow-u-up-left infinity user user-plus key lock film-strip puzzle-piece clock-clockwise cards-three speaker-slash paper-plane-tilt picture-in-picture arrows-out tray moon-stars microphone`.split(/\s+/)
const fill = `play pause skip-back skip-forward heart house squares-four music-notes magnifying-glass star check-circle arrow-circle-down vinyl-record playlist trophy lightning sparkle user-circle cloud-check microphone-stage quotes crown fire headphones radio waveform books cards stack gift speaker-high queue x-circle play-circle pause-circle cards-three confetti`.split(/\s+/)
const bold = `plus x check caret-left caret-right caret-down dots-three shuffle repeat repeat-once magnifying-glass arrow-left`.split(/\s+/)
const out = {}
const clean = (s) => s.replace(/<svg[^>]*>/, '').replace('</svg>', '').trim()
for (const n of regular) { const p = `${base}/regular/${n}.svg`; existsSync(p) ? out[n] = clean(readFileSync(p, 'utf8')) : console.warn('missing', n) }
for (const n of fill) { const p = `${base}/fill/${n}-fill.svg`; existsSync(p) ? out[n + '-fill'] = clean(readFileSync(p, 'utf8')) : console.warn('missing fill', n) }
for (const n of bold) { const p = `${base}/bold/${n}-bold.svg`; existsSync(p) ? out[n + '-bold'] = clean(readFileSync(p, 'utf8')) : console.warn('missing bold', n) }
writeFileSync('src/lib/icons.js', '// Généré par scripts/gen-icons.mjs — Phosphor Icons (MIT)\nexport default ' + JSON.stringify(out) + '\n')
console.log(Object.keys(out).length, 'icons')
