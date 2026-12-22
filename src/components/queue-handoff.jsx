import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { queue, qi, handoff } from '../lib/player.js'
import { ytKey, searchesOut } from '../lib/youtube.js'
import { queueForLink, fillIds, findMissing, linkFor } from '../lib/queue-link.js'
import { isIOS } from '../lib/util.js'
import { Icon } from './ui.jsx'

const inBrave = (url) => 'brave://open-url?url=' + encodeURIComponent(url)

// Toute la file d'un coup : une seule touche, puis les titres s'enchaînent écran verrouillé.
export function QueueHandoff() {
  const ios = isIOS()
  const [found, setFound] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const stop = useRef(null)
  useEffect(() => () => stop.current?.(), [])
  const { ids, missing } = queueForLink()
  // Le complément ne change pas à chaque affichage, seulement avec la file.
  const extra = useMemo(() => fillIds(ids), [queue.value, qi.value, found])
  const all = [...ids, ...extra]
  if (!all.length && !missing.length) return null
  const url = linkFor(all)

  // Boum ne se coupe que si le téléphone a vraiment changé d'app.
  const leaving = () => {
    stop.current?.()
    setMessage('')
    const hidden = () => { if (document.hidden) { clean(); handoff() } }
    const clean = () => { clearTimeout(timer); document.removeEventListener('visibilitychange', hidden); stop.current = null }
    const timer = setTimeout(() => { clean(); setMessage(ios ? 'Rien ne s’ouvre ? Installe Brave, plus bas, ou copie le lien.' : 'Rien ne s’ouvre ? Copie le lien.') }, 3500)
    stop.current = clean
    document.addEventListener('visibilitychange', hidden)
  }
  const copy = () => navigator.clipboard?.writeText(url).then(() => setMessage('Lien de la file copié.'), () => setMessage('Copie impossible.'))
  const search = async () => {
    setBusy(true)
    const n = await findMissing(missing.slice(0, 10), setFound)
    setFound((x) => x + 1)
    setBusy(false)
    if (!n) setMessage('Recherche impossible pour le moment.')
  }

  return <div class="queue-handoff">
    {!!all.length && <>
      <a class="openin-btn queue-go" href={ios ? inBrave(url) : url} target={ios ? undefined : '_blank'} rel="noopener noreferrer" onClick={leaving}>
        <Icon name="queue" size={20} /><span>{ios ? 'Toute la file dans Brave' : 'Toute la file sur YouTube'} · {all.length} titre{all.length > 1 ? 's' : ''}</span>
      </a>
      <p class="dim small">Une seule touche, puis les titres s’enchaînent.{ios ? ' Lance la lecture dans Brave et verrouille ton écran.' : ''}{extra.length ? ` ${extra.length} titre${extra.length > 1 ? 's' : ''} que tu écoutes déjà complète${extra.length > 1 ? 'nt' : ''} ta file.` : ''} La lecture repart au début du titre.</p>
    </>}
    {!!missing.length && ytKey() && !searchesOut() && <button class="openin-btn" disabled={busy} onClick={search}>
      <Icon name="magnifying-glass" size={20} /><span>{busy ? 'Recherche…' : `Ajouter ${Math.min(10, missing.length)} titre${missing.length > 1 ? 's' : ''} encore sans vidéo`}</span>
    </button>}
    <details>
      <summary>Première fois ? À régler une fois</summary>
      <div class="ext-steps"><ol>
        {ios ? <>
          <li>Installe <a class="link" href="https://apps.apple.com/app/id1052879175" target="_blank" rel="noopener noreferrer">Brave</a>, gratuit.</li>
          <li>Dans Brave : <b>Réglages → Media → Enable Background Audio</b> (lecture en arrière-plan). Active-le.</li>
          <li>Reviens ici et touche « Toute la file dans Brave ».</li>
        </> : <li>Avec YouTube Premium, l’app YouTube continue écran verrouillé.</li>}
        <li>Sur l’écran verrouillé, tu as pause et, selon le lecteur, titre suivant.</li>
      </ol></div>
      <div class="openin">
        {ios && !navigator.brave && <a class="openin-btn" href={inBrave(location.origin + location.pathname)}><Icon name="arrow-square-out" size={20} /><span>Essayer Boum dans Brave</span></a>}
        {ios && !navigator.brave && <p class="dim small">Pour tout garder caché : si Brave laisse Boum jouer écran verrouillé, tu n’as plus besoin de la page YouTube. À essayer, le résultat dépend de ton iPhone.</p>}
        {ios && !!all.length && <a class="openin-btn youtube" href={url} target="_blank" rel="noopener noreferrer" onClick={leaving}><Icon name="youtube-logo" size={20} /><span>Toute la file sur YouTube (Premium)</span></a>}
        {!!all.length && <button class="openin-btn" onClick={copy}><Icon name="link" size={20} /><span>Copier le lien de la file</span></button>}
      </div>
    </details>
    {message && <p role="status" class="small">{message}</p>}
  </div>
}
