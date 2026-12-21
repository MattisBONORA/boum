import { useState, useEffect } from 'preact/hooks'
import { Btn } from '../components/ui.jsx'
import { connectDrive, disconnectDrive, driveBusy, driveClient, driveConnected, driveStatus, loadGoogle, syncDrive, validClient } from '../lib/drive.js'

export function DriveBox() {
  const [custom, setCustom] = useState('')
  const [state, setState] = useState('')
  const client = driveClient.value || custom.trim()
  const valid = validClient(client)
  const busy = driveBusy.value
  useEffect(() => {
    if (!valid) return
    let mounted = true
    loadGoogle().then(() => mounted && setState('ready'), () => mounted && setState('error'))
    return () => { mounted = false }
  }, [valid])
  return <section class="transfer-box">
    <h3>Google Drive{driveConnected.value && ' · Connecté'}</h3>
    <p class="dim small">Chaque membre connecte son propre compte Google. Boum synchronise tes fichiers hors connexion entre tes appareils. Retirer un fichier ici conserve sa copie sur Drive. Les liens de streaming restent des liens.</p>
    {!driveClient.value && <>
      <label class="small">ID client OAuth Web de Boum
        <input class="input" style={{ fontSize: 16, marginTop: 6 }} placeholder="…apps.googleusercontent.com" disabled={busy} value={custom} onInput={e => setCustom(e.target.value)} />
      </label>
      <details>
        <summary>Où trouver cet identifiant ?</summary>
        <p class="small dim">Dans le projet Boum, active <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com?project=boum-musique" target="_blank" rel="noopener noreferrer">Google Drive API</a>. Dans <a href="https://console.cloud.google.com/auth/clients?project=boum-musique" target="_blank" rel="noopener noreferrer">Clients OAuth</a>, crée ou ouvre une application Web. Autorise l’origine JavaScript <strong style={{overflowWrap: 'anywhere'}}>{location.origin}</strong>. En mode test, ajoute ton compte Google dans Audience.</p>
        <p class="small dim">Colle uniquement l’identifiant public du projet Boum. Aucun secret client. Le premier Drive connecté sera associé à ton compte Boum.</p>
      </details>
    </>}
    <p class="small dim">Garde Boum ouvert pendant le transfert. Le réseau mobile peut être utilisé. Google peut demander une nouvelle connexion après environ une heure ou à la réouverture.</p>
    <div class="transfer-actions">
      {driveConnected.value
        ? <Btn class="btn-sm" disabled={busy} onClick={() => syncDrive(true)}>Récupérer les fichiers manquants</Btn>
        : <Btn class="btn-sm" disabled={busy || !valid || state !== 'ready'} onClick={() => connectDrive(client)}>Connecter Google Drive</Btn>}
      {(driveConnected.value || busy) && <Btn class="btn-sm" kind="tinted" onClick={() => driveConnected.value ? disconnectDrive() : disconnectDrive('Connexion annulée.')}>{driveConnected.value ? 'Déconnecter ici' : 'Annuler'}</Btn>}
    </div>
    <p class="small" role="status">{state === 'error' ? 'Google est indisponible. Rouvre cette page en ligne.' : driveStatus.value}</p>
  </section>
}
