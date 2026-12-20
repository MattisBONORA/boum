import { useEffect, useRef, useState } from 'preact/hooks'
import { Btn, Icon } from '../components/ui.jsx'
import { offline } from '../lib/store.js'
import { user, syncNow, isFamilyMember } from '../lib/sync.js'
import { downloadFile, plural } from '../lib/util.js'
import { exchange, makePack, readPack } from '../lib/transfer.js'

export function TransferBox() {
  const account = user.value?.uid
  const [code, setCode] = useState('')
  const [display, setDisplay] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const job = useRef(null)
  const packInput = useRef(null)
  const count = offline.value.size
  const rtc = typeof RTCPeerConnection !== 'undefined'
  useEffect(() => () => job.current?.abort(), [account])
  if (!account || !isFamilyMember()) return null

  function cancel() {
    job.current?.abort()
    job.current = null
    setBusy(false)
    setDisplay('')
    setStatus('Transfert arrêté. Les fichiers déjà reçus sont conservés.')
  }

  async function run(action, file) {
    if (job.current) return
    const controller = job.current = new AbortController()
    const { signal } = controller
    setBusy(true)
    function progress(msg, pin = '') {
      if (signal.aborted) return
      setStatus(msg)
      setDisplay(pin)
    }
    progress('Préparation…')
    try {
      if (action === 'export') {
        await syncNow()
        const pack = await makePack(signal)
        if (!signal.aborted) downloadFile('Boum-mes-sons.boum', pack)
        progress('Paquet créé. Ouvre-le sur ton autre appareil.')
      } else {
        const n = action === 'import'
          ? await readPack(file, progress, signal)
          : await exchange({ code: action === 'receive' ? code : '', progress, signal })
        progress(n ? plural(n, 'fichier transféré', 'fichiers transférés') : 'Tous les fichiers sont déjà présents.')
        if (!signal.aborted) setCode('')
      }
    } catch (e) {
      if (e.name === 'QuotaExceededError') progress('Pas assez d’espace sur cet appareil.')
      else if (e.code || e.name !== 'Error') progress('Transfert impossible. Vérifie le compte et essaie avec un paquet.')
      else progress(e.message)
    } finally {
      if (job.current === controller) { job.current = null; setBusy(false) }
    }
  }

  return (
    <section class="transfer-box">
      <h3><Icon name="export" size={21} />Transférer mes sons</h3>
      <p class="dim small">Connecte le même compte Boum sur les deux appareils. Seuls les fichiers manquants sont copiés. Les liens YouTube se partagent déjà avec ta famille.</p>
      {rtc && !busy && <>
        <p class="small">Sur le même Wi-Fi, garde les deux pages ouvertes. Touche « Envoyer » dans le navigateur qui contient tes fichiers, puis saisis son code sur l’autre appareil.</p>
        <div class="transfer-actions">
          <Btn kind="tinted" class="btn-sm" disabled={!count} onClick={() => run('send')}>Envoyer ({count})</Btn>
          <input class="input" type="text" inputMode="numeric" autoComplete="off" maxLength={8} placeholder="Code à 8 chiffres" aria-label="Code de transfert" value={code}
            onInput={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))} />
          <Btn class="btn-sm" disabled={code.length !== 8} onClick={() => run('receive')}>Recevoir</Btn>
        </div>
      </>}
      <div role="status" class="transfer-status">
        {display && <strong>{display}</strong>}
        {status}
      </div>
      {busy
        ? <Btn kind="gray" class="btn-sm" onClick={cancel}>Annuler</Btn>
        : <details open={!rtc}>
          <summary>Transférer par fichier</summary>
          <p class="dim small">Enregistre un paquet .boum puis transfère-le par câble ou AirDrop. Il contient les sons en clair. Garde-le privé.</p>
          <div class="transfer-actions">
            <Btn kind="tinted" class="btn-sm" disabled={!count} onClick={() => run('export')}>Créer le paquet</Btn>
            <Btn kind="gray" class="btn-sm" onClick={() => packInput.current.click()}>Ouvrir un paquet</Btn>
            <input ref={packInput} type="file" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) run('import', f) }} />
          </div>
        </details>}
    </section>
  )
}
