// Écran noir (mode éco, téléphone) : pendant une écoute, l'écran ne montre plus que l'heure et le
// titre, à peine éclairés. Sur un écran OLED, un pixel noir est éteint. Un titre YouTube a besoin
// que Boum reste ouvert : c'est donc le moyen de l'écouter en dépensant le moins possible.
import { signal, effect } from '@preact/signals'
import { energySaver, ytNeedsTap, ytManual, ytUnlock } from './youtube.js'
import { audioNeedsTap, loading, mode, pendingTrack, playing } from './player.js'
import { route } from './router.js'
import { isHandheld } from './util.js'

const KEY = 'boum-mobile-nuit'
export const NIGHT_AFTER = 30000
export const asleep = signal(false)
export const autoNight = signal(true)
if (isHandheld()) { try { autoNight.value = localStorage.getItem(KEY) !== '0' } catch {} }
export function setAutoNight(on) {
  autoNight.value = !!on
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch {}
}

// Ces pages se regardent ou se jouent : jamais d'écran noir tout seul.
const WATCHED = ['blindtest', 'swipe', 'recap', 'stats', 'famille']
const needsHand = () => ytNeedsTap.value || audioNeedsTap.value || ytManual.value || ytUnlock.value
const canSleep = () => energySaver.value && playing.value && !loading.value && !pendingTrack.value && !needsHand() &&
  !document.hidden && !WATCHED.includes(route.value.name) && !document.querySelector('.sheet, .menu, .karaoke, input:focus, textarea:focus')

export function sleepScreen() { if (energySaver.value) asleep.value = true }
export function wakeScreen() { asleep.value = false; lastTouch = Date.now(); arm() }

// Une seule minuterie, relancée à l'échéance : les touchers ne font que noter l'heure.
let lastTouch = Date.now()
let timer = null
function arm(ms = NIGHT_AFTER) {
  clearTimeout(timer)
  timer = null
  if (!energySaver.value || !autoNight.value || !playing.value || asleep.value) return
  timer = setTimeout(() => {
    const left = NIGHT_AFTER - (Date.now() - lastTouch)
    if (left > 200) return arm(left)
    if (canSleep()) sleepScreen()
    else arm()
  }, ms)
}

// Garder l'écran allumé (mais noir) seulement si la source en a besoin : un fichier ou une piste
// audio continue écran verrouillé, et le verrouillage dépense encore moins.
let lock = null
let asking = false
async function holdScreen(want) {
  if (!want) { const l = lock; lock = null; l?.release().catch(() => {}); return }
  if (lock || asking || !navigator.wakeLock) return
  asking = true
  try {
    const l = await navigator.wakeLock.request('screen')
    if (!wanted()) l.release().catch(() => {})
    else { lock = l; l.addEventListener('release', () => { if (lock === l) lock = null }) }
  } catch { /* refusé (batterie faible) : le téléphone garde son propre réglage */ }
  asking = false
}
const wanted = () => asleep.value && playing.value && mode.value === 'yt' && !document.hidden

if (isHandheld()) {
  for (const ev of ['pointerdown', 'keydown', 'scroll']) addEventListener(ev, () => { lastTouch = Date.now() }, { capture: true, passive: true })
  effect(() => {
    if (energySaver.value && autoNight.value && playing.value && !asleep.value) { lastTouch = Date.now(); arm() }
    else { clearTimeout(timer); timer = null }
  })
  // Boum a besoin d'un toucher, ou le mode éco s'arrête : on rallume.
  effect(() => { if (asleep.value && (!energySaver.value || needsHand())) asleep.value = false })
  effect(() => { holdScreen(wanted()) })
  document.addEventListener('visibilitychange', () => holdScreen(wanted()))
}
