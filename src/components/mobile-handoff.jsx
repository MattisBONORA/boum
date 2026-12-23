import { useEffect, useRef, useState } from 'preact/hooks'
import { current, handoff, upNext, videoOf } from '../lib/player.js'
import { isIOS } from '../lib/util.js'
import { Icon } from './ui.jsx'

export function MobileHandoff({ track, url }) {
  const apple = isIOS()
  const app = apple ? 'Brave' : 'NewPipe'
  const [message, setMessage] = useState('')
  const [manual, setManual] = useState('')
  const cancel = useRef(null)
  useEffect(() => () => cancel.current?.(), [])
  const dest = apple
    ? 'brave://open-url?url=' + encodeURIComponent(url)
    : url.replace('https://', 'intent://') + '#Intent;scheme=https;package=org.schabi.newpipe;S.browser_fallback_url=https%3A%2F%2Fnewpipe.net%2F;end'

  function open() {
    cancel.current?.()
    setMessage('')
    // Une tentative de lancement peut être refusée. Ne couper Boum que
    // si le téléphone quitte effectivement la page dans les secondes qui suivent.
    const stop = () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', leave)
      cancel.current = null
    }
    const leave = () => {
      stop()
      if (current.value === track) handoff()
    }
    const hidden = () => { if (document.hidden) leave() }
    const timer = setTimeout(() => {
      stop()
      setMessage('Si rien ne s’ouvre, copie le lien et colle-le dans ' + app + '.')
    }, 3500)
    cancel.current = stop
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', leave)
  }

  async function copy(queue) {
    cancel.current?.()
    const links = [url]
    const next = upNext.value
    if (queue) for (const t of next) {
      if (!['deezer', 'youtube'].includes(t.src)) continue
      const id = videoOf(t)
      if (/^[\w-]{11}$/.test(id || '')) links.push('https://www.youtube.com/watch?v=' + id)
    }
    const text = links.join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setManual('')
      setMessage(queue ? links.length + ' lien(s) copié(s) sur ' + (next.length + 1) + ' titres. Ajoute-les un par un dans ' + app + '.' : 'Lien copié.')
    } catch {
      setManual(text)
      setMessage('Sélectionne le texte pour le copier.')
    }
  }

  return <>
    <a class="openin-btn" href={dest} onClick={open}><Icon name="play-circle-fill" size={20} /><span>Ouvrir dans {app}</span></a>
    <p class="dim small">{apple
      ? 'Dans Brave, ajoute la vidéo à la playlist depuis la barre d’adresse. Lance-la depuis Playlist avant de verrouiller l’écran.'
      : 'Dans NewPipe, choisis « Arrière-plan » pour écouter écran verrouillé.'} La file reste dans Boum.</p>
    <details>
      <summary>Installer {app} ou copier les liens</summary>
      <div class="openin">
        <a class="openin-btn" href={apple ? 'https://brave.com/playlist/' : 'https://newpipe.net/'} target="_blank" rel="noopener noreferrer">Site officiel de {app}</a>
        <button class="openin-btn" onClick={() => copy(false)}>Copier le lien du titre</button>
        {!!upNext.value.length && <button class="openin-btn" onClick={() => copy(true)}>Copier les liens connus de la file</button>}
        <p class="small dim">Seuls les liens YouTube déjà trouvés sont copiés, dans l’ordre et sans dépenser de crédit.</p>
      </div>
    </details>
    {message && <p role="status" class="small">{message}</p>}
    {manual && <textarea readOnly aria-label="Liens à copier" value={manual} onFocus={e => e.target.select()} />}
  </>
}
