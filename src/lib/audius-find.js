import { effect, signal } from '@preact/signals'
import { search, sameTrack } from './sources/audius.js'
import { current, playing, mode, audioMatch, selectAudioMatch, localId } from './player.js'
import { energySaver } from './mobile-audio.js'
import { toast } from '../components/toast.js'

// « Ce son est sur Audius » : Audius n'a pas de pub et démarre tout de suite.
// Une seule petite recherche par titre, après 8 s d'écoute, puis la réponse est gardée 30 jours.
// Boum ne change jamais de version tout seul.
const KEY = 'boum-audius-vus', KEEP = 30 * 86400000, MAX = 600, WAIT = 8000
let seen = {}
try { seen = JSON.parse(localStorage.getItem(KEY)) || {} } catch {}
const found = signal(seen)

function remember(id, au) {
  const now = Date.now()
  const list = Object.entries({ ...found.value, [id]: [au || 0, now] }).filter(([, v]) => now - v[1] < KEEP)
  found.value = Object.fromEntries(list.sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX))
  try { localStorage.setItem(KEY, JSON.stringify(found.value)) } catch {}
}
const fresh = (id) => { const v = found.value[id]; return v && Date.now() - v[1] < KEEP ? v : null }

// Version Audius connue de ce titre, si on ne l'écoute pas déjà. Sert aussi au menu « … ».
export const onAudius = (t) => (t?.src === 'deezer' && !audioMatch(t) && !localId(t) && fresh(t.id)?.[0]) || null

export function useAudius(t) {
  const id = onAudius(t)
  if (!id) return
  selectAudioMatch(t, id)
  toast('Version Audius choisie', { icon: 'check-circle-fill', ms: 6000, action: { label: 'Annuler', run: () => selectAudioMatch(t, null) } })
}

async function look(t) {
  if (!navigator.onLine || localId(t) || audioMatch(t) || fresh(t.id)) return
  let hit
  try { hit = sameTrack(t, await search(t.artist + ' ' + t.title, 6)) } catch { return } // réessayé à la prochaine écoute
  remember(t.id, hit?.id)
  if (hit && current.value?.id === t.id) toast('Ce son est sur Audius, sans pub', { icon: 'music-notes', ms: 9000, action: { label: 'Écouter', run: () => useAudius(t) } })
}

let timer = 0
effect(() => {
  const t = current.value
  clearTimeout(timer)
  if (t?.src !== 'deezer' || !playing.value || energySaver.value || !['yt', 'preview'].includes(mode.value)) return
  timer = setTimeout(() => look(t), WAIT)
})
