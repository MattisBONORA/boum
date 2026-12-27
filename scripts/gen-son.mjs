// Crée public/son-lancement.wav, le bruit de l'animation d'ouverture. Les moments suivent les animations de index.html.
// Un .wav léger (16 kHz) : contrairement au .webm enregistré par Chrome, on peut le reprendre en cours de route.
// Lancer : CHROMIUM_PATH=…/chrome.exe node scripts/gen-son.mjs
import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'

// z : heure du début de l'animation. saut : ce qui est déjà passé.
function jingle(a, z, saut) {
  var out = a.createGain(), fin = a.createDynamicsCompressor()
  out.gain.value = .5; fin.threshold.value = -9; fin.ratio.value = 8; out.connect(fin); fin.connect(a.destination)
  function note(type, f, a0, duree, fort, f2, chute) {
    if (a0 < saut) return
    var o = a.createOscillator(), g = a.createGain(), t = z + a0
    o.type = type; o.frequency.setValueAtTime(f, t)
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + chute)
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(fort, t + .006); g.gain.exponentialRampToValueAtTime(.0001, t + duree)
    o.connect(g); g.connect(out); o.start(t); o.stop(t + duree + .02)
  }
  if (saut < .5) {
    var n = a.createBufferSource(), b = a.createBuffer(1, a.sampleRate * 1.2, a.sampleRate), d = b.getChannelData(0), p = a.createBiquadFilter(), v = a.createGain(), t = z + saut
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    n.buffer = b; p.type = 'bandpass'; p.Q.value = 1.4
    p.frequency.setValueAtTime(500, t); p.frequency.exponentialRampToValueAtTime(2600, z + .7); p.frequency.exponentialRampToValueAtTime(380, z + 1.12)
    v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(.3, z + .72); v.gain.linearRampToValueAtTime(0, z + 1.14)
    n.connect(p); p.connect(v); v.connect(out); n.start(t); n.stop(z + 1.16)
  }
  [[587.33, 1.12], [739.99, 1.2], [880, 1.28]].forEach(function (x) { note('triangle', x[0], x[1], .34, .2); note('sine', x[0] * 2, x[1], .16, .05) })
  note('sine', 165, 1.4, .75, 1, 46, .13); note('triangle', 92, 1.4, .3, .32, 46, .1)
  ;[146.83, 220, 369.99, 587.33].forEach(function (f, i) { note('sine', f, 1.41 + i * .012, 1.3, .24 - i * .035) })
  return out
}

const RATE = 16000, LONG = 2.1
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const page = await browser.newPage()
const pcm = await page.evaluate(async ([code, RATE, LONG]) => {
  const off = new OfflineAudioContext(1, RATE * LONG, RATE)
  const out = new Function(code + '; return jingle')()(off, 0, 0)
  out.gain.setValueAtTime(0.5, LONG - 0.25); out.gain.linearRampToValueAtTime(0, LONG - 0.01)
  return Array.from((await off.startRendering()).getChannelData(0), (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767))
}, [jingle.toString(), RATE, LONG])
await browser.close()
const w = Buffer.alloc(44 + pcm.length * 2)
w.write('RIFF', 0); w.writeUInt32LE(36 + pcm.length * 2, 4); w.write('WAVEfmt ', 8); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22)
w.writeUInt32LE(RATE, 24); w.writeUInt32LE(RATE * 2, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write('data', 36); w.writeUInt32LE(pcm.length * 2, 40)
pcm.forEach((v, i) => w.writeInt16LE(v, 44 + i * 2))
writeFileSync(new URL('../public/son-lancement.wav', import.meta.url), w)
console.log('son-lancement.wav :', w.length, 'octets, « boum » à', (pcm.findIndex((v) => Math.abs(v) > 11500) / RATE).toFixed(3), 's, crête', (Math.max(...pcm.map(Math.abs)) / 32767).toFixed(2))
process.exit(0)
