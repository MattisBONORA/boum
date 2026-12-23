import { effect, signal } from '@preact/signals'
import { search, sameTrack, sameCopy } from './sources/audius.js'
import { current, playing, mode, audioMatch, selectAudioMatch, localId } from './player.js'
import { toast } from '../components/toast.js'

// « Ce son est sur Audius » : Audius n'a pas de pub et démarre tout de suite.
// Une seule petite recherche par titre, après 4 s d'écoute. Trouvé : gardé 30 jours. Rien trouvé : 7 jours,
// car des artistes arrivent sur Audius. Boum ne change jamais de version tout seul.
const DAY = 86400000
const KEY = 'boum-audius-vus3', KEEP = 30 * DAY, MISS = 7 * DAY, MAX = 600, WAIT = 4000
let seen = {}
try { seen = JSON.parse(localStorage.getItem(KEY)) || {} } catch {}
const found = signal(seen)

// [version Audius ou 0, date, 1 si c'est une copie et non le compte de l'artiste]
function remember(id, au, copy) {
  const now = Date.now()
  const list = Object.entries({ ...found.value, [id]: [au || 0, now, copy ? 1 : 0] }).filter(([, v]) => now - v[1] < KEEP)
  found.value = Object.fromEntries(list.sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX))
  try { localStorage.setItem(KEY, JSON.stringify(found.value)) } catch {}
}
const fresh = (id) => { const v = found.value[id]; return v && Date.now() - v[1] < (v[0] ? KEEP : MISS) ? v : null }

// Le message revient à chaque écoute d'un titre trouvé, mais une seule fois par visite.
const told = new Set()
function tell(t) {
  if (told.has(t.id) || current.value?.id !== t.id || !onAudius(t)) return
  told.add(t.id)
  toast(isCopy(t) ? 'Une copie de ce son est sur Audius, sans pub' : 'Ce son est sur Audius, sans pub', { icon: 'music-notes', ms: 9000, action: { label: 'Écouter', run: () => useAudius(t) } })
}

// Version Audius connue de ce titre, si on ne l'écoute pas déjà. Sert aussi au menu « … ».
export const onAudius = (t) => (t?.src === 'deezer' && !audioMatch(t) && !localId(t) && fresh(t.id)?.[0]) || null

export const isCopy = (t) => !!fresh(t?.id)?.[2]

export function useAudius(t) {
  const id = onAudius(t)
  if (!id) return
  selectAudioMatch(t, id)
  toast('Version Audius choisie', { icon: 'check-circle-fill', ms: 6000, action: { label: 'Annuler', run: () => selectAudioMatch(t, null) } })
}

async function look(t) {
  if (!navigator.onLine || localId(t) || audioMatch(t)) return
  if (!fresh(t.id)) {
    let hit, copy = false
    // Sans les parenthèses ni les invités, qui font échouer la recherche d'Audius.
    const title = t.title.replace(/\s*[([](feat|ft|with|avec|from)\b[^)\]]*[)\]]/gi, '').trim()
    try {
      const list = await search(t.artist + ' ' + (title || t.title), 12)
      hit = sameTrack(t, list)
      if (!hit) copy = !!(hit = sameCopy(t, list))
    } catch { return } // réessayé à la prochaine écoute
    remember(t.id, hit?.id, copy)
  }
  tell(t)
}

let timer = 0
effect(() => {
  const t = current.value
  clearTimeout(timer)
  if (t?.src !== 'deezer' || !playing.value || !['yt', 'preview'].includes(mode.value)) return
  timer = setTimeout(() => look(t), WAIT)
})
