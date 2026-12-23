import { useEffect, useState } from 'preact/hooks'
import { displayedTrack, mode, playing } from '../lib/player.js'
import { asleep, wakeScreen } from '../lib/night.js'
import { useTrackSwipe } from './player-ui.jsx'

const clock = () => new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

// Presque tous les pixels sont éteints. Le texte change de place chaque minute, pour ne pas marquer l'écran.
function Night() {
  const swipe = useTrackSwipe()
  const [n, setN] = useState(0)
  const [hint, setHint] = useState(true)
  useEffect(() => {
    let t
    const next = () => { t = setTimeout(() => { setN((x) => x + 1); next() }, 60000 - Date.now() % 60000 + 50) }
    next()
    const h = setTimeout(() => setHint(false), 6000)
    return () => { clearTimeout(t); clearTimeout(h) }
  }, [])
  const t = displayedTrack.value
  return (
    <div class="night" role="button" tabIndex={0} aria-label="Rallumer l’écran" onClick={wakeScreen} onKeyDown={wakeScreen} {...swipe}>
      <div class="night-txt" style={{ transform: `translate(${(n * 37) % 60 - 30}px, ${(n * 53) % 220 - 110}px)` }}>
        <b>{clock()}</b>
        {t && <span>{playing.value ? '' : 'En pause · '}{t.title}</span>}
        {t && <span>{t.artist}</span>}
      </div>
      {hint && <p>Touche l’écran pour rallumer. Glisse à gauche ou à droite pour changer de titre.{['file', 'stream', 'native'].includes(mode.value) ? ' Ce titre continue aussi téléphone verrouillé.' : ''}</p>}
    </div>
  )
}
export const NightScreen = () => asleep.value ? <Night /> : null
