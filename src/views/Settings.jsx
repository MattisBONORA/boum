import { openSheet } from '../components/menus.jsx'
import { isBrave } from '../lib/brave.js'
import { Guide } from './Guide.jsx'
import { version as scriptVersion } from '../../extension/manifest.json'
import { useEffect, useState } from 'preact/hooks'
import { MixSettings, Switch } from '../components/mix.jsx'
import { needsSafari, SafariButton, SafariSteps } from '../components/safari.jsx'
import { backgroundAudio, setBackgroundAudio, testSound, lastStart } from '../lib/player.js'
import { PageTitle, Icon, Btn, BackBar } from '../components/ui.jsx'
import { settings, setSetting, exportBackup, importBackup, offline, libraryTracks, playlistList, plays } from '../lib/store.js'
import { ACCENTS, APP_NAME, YT_KEY } from '../config.js'
import { syncEnabled, user, syncState, lastSync, syncError, signIn, signUp, signOut, resetPassword, syncNow, family, getFamilyCode, setFamilyCode, setFamilyKey, listMembers, removeMember } from '../lib/sync.js'
import { downloadFile, isIOS, isHandheld, isStandalone, plural } from '../lib/util.js'
import { autoNight, setAutoNight } from '../lib/night.js'
import { energySaver, setEnergySaver, ytKey, ytExtVer, reloadExtension, ytChecking, checkExtension, ytFailure, ytQuota, searchesOut, lastWarmMs, lastAdMs } from '../lib/youtube.js'
import { toast } from '../components/toast.js'
import { pickFiles } from './Library.jsx'
import { href } from '../lib/router.js'

function Row({ icon, color, title, hint, children, onClick }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag class={`set-row ${icon ? '' : 'no-ic'}`} onClick={onClick} style={onClick ? { width: '100%', textAlign: 'left' } : null}>
      {icon && <div class="set-ic" style={{ background: color }}><Icon name={icon} size={18} /></div>}
      <div class="set-title">{title}</div>
      {children}
      {hint && <div class="hint">{hint}</div>}
    </Tag>
  )
}

function Account() {
  const [mode, setMode] = useState('in')
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  if (!syncEnabled) {
    return (
      <div class="set-card"><div class="set-text">La synchronisation entre ton iPhone et ton ordinateur n’est pas encore branchée sur cette version. En attendant, tout est enregistré sur cet appareil, et tu peux transférer tes données avec la sauvegarde ci-dessous.</div></div>
    )
  }
  const u = user.value
  if (u) {
    const st = syncState.value
    const label = { syncing: 'Synchronisation…', idle: lastSync.value ? 'À jour · ' + new Date(lastSync.value).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : 'À jour', error: syncError.value || 'Erreur', offline: 'Hors connexion · synchronisation dès le retour du réseau' }[st] || ''
    return (
      <div class="set-card">
        <Row icon="user-circle-fill" color="var(--accent)" title={u.email} hint="Playlists, coups de cœur, historique et réglages synchronisés" />
        <Row icon={st === 'error' || st === 'offline' ? 'warning' : 'cloud-check-fill'} color={st === 'error' || st === 'offline' ? '#ff9f0a' : '#30d158'} title={label}>
          <Btn kind="gray" class="btn-sm" onClick={syncNow}>Synchroniser</Btn>
        </Row>
        <Row icon="sign-out" color="#636366" title="Se déconnecter" onClick={() => signOut().then(() => toast('Déconnecté · tes données restent sur cet appareil'))} />
      </div>
    )
  }
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await (mode === 'in' ? signIn(email, pass) : signUp(email, pass))
      toast(mode === 'in' ? 'Connecté · synchronisation en cours' : 'Compte créé · synchronisation activée', { icon: 'cloud-check-fill' })
    } catch (er) { toast(er.message) }
    setBusy(false)
  }
  return (
    <div class="set-card">
      <form class="set-text" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div>{mode === 'in' ? 'Connecte-toi pour retrouver ta musique sur tous tes appareils.' : 'Crée ton compte : utilise le même sur ton iPhone et ton ordinateur.'}</div>
        <input class="input" type="email" autocomplete="email" placeholder="E-mail" value={email} onInput={(e) => setEmail(e.target.value)} required />
        <input class="input" type="password" autocomplete={mode === 'in' ? 'current-password' : 'new-password'} placeholder="Mot de passe (6 caractères min.)" value={pass} onInput={(e) => setPass(e.target.value)} required />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button class="btn btn-fill" type="submit" disabled={busy}>{busy ? '…' : mode === 'in' ? 'Se connecter' : 'Créer mon compte'}</button>
          <button class="btn btn-plain" type="button" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>{mode === 'in' ? 'Créer un compte' : 'J’ai déjà un compte'}</button>
          {mode === 'in' && <button class="btn btn-plain" type="button" onClick={() => email ? resetPassword(email).then(() => toast('E-mail de réinitialisation envoyé'), (e) => toast(e.message)) : toast('Entre ton e-mail d’abord')}>Mot de passe oublié</button>}
        </div>
      </form>
    </div>
  )
}

// Famille : 15 personnes au plus. L'organisateur gère le code d'accès, la clé YouTube commune
// et les membres ; chacun peut aussi mettre sa propre clé (ses 100 recherches à lui).
function Family() {
  const f = family.value
  const admin = f.state === 'admin'
  const [code, setCode] = useState(null)
  const [members, setMembers] = useState(null)
  const showCode = async () => { try { setCode(await getFamilyCode()) } catch { toast('Impossible de lire le code') } }
  const loadMembers = async () => { try { setMembers(await listMembers()) } catch { toast('Impossible de lire les membres') } }
  if (!admin) {
    return (
      <div class="set-card"><div class="set-text">
        Tu fais partie de la famille ({(f.size || 0) + 1} personne{f.size ? 's' : ''}). {f.ytKey ? 'La clé YouTube de la famille est utilisée pour toi, sauf si tu mets la tienne dans « Lecture intégrale » : tu auras alors tes 100 recherches à toi.' : 'L’organisateur n’a pas encore partagé de clé YouTube : mets la tienne dans « Lecture intégrale ».'} Les vidéos trouvées par l’un servent à tous, sans rien dépenser.
      </div></div>
    )
  }
  return (
    <div class="set-card">
      <div class="set-text">
        Tu es l’organisateur. {(f.size || 0) + 1} personne{f.size ? 's' : ''} sur 15. Seuls ceux qui ont le code d’accès peuvent entrer ; les autres ne voient que l’écran de connexion.
      </div>
      <div class="set-text">
        <form style={{ display: 'flex', gap: 8 }} onSubmit={async (e) => { e.preventDefault(); const v = e.target.code.value.trim(); if (v.length < 4) { toast('4 caractères au moins'); return } await setFamilyCode(v); setCode(v); e.target.reset(); toast('Nouveau code enregistré : ceux qui sont déjà entrés restent') }}>
          <input class="input" name="code" placeholder="Nouveau code d’accès" autocomplete="off" />
          <button class="btn btn-gray" type="submit">Changer</button>
        </form>
        <div class="dim2" style={{ fontSize: 12.5, marginTop: 8 }}>
          {code != null ? <>Code actuel : <b>{code}</b></> : <button class="btn btn-plain btn-sm" onClick={showCode}>Voir le code actuel</button>}
        </div>
      </div>
      <div class="set-text">
        {f.ytKey ? 'Ta clé YouTube est partagée avec la famille (pour ceux qui n’ont pas la leur).' : 'Ta clé YouTube n’est pas encore partagée avec la famille.'}
        <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button class="btn btn-gray btn-sm" onClick={async () => { const k = settings.value.ytKey || ''; if (!k) { toast('Mets d’abord ta clé dans « Lecture intégrale »'); return } await setFamilyKey(k); toast('Clé partagée avec la famille') }}>{f.ytKey ? 'Mettre à jour la clé partagée' : 'Partager ma clé avec la famille'}</button>
          {f.ytKey && <button class="btn btn-plain btn-sm" onClick={async () => { await setFamilyKey(''); toast('Clé retirée') }}>Ne plus partager</button>}
        </div>
      </div>
      <div class="set-text">
        {members == null ? <button class="btn btn-plain btn-sm" onClick={loadMembers}>Voir les membres</button> : (
          <div class="fam-members">
            {members.map((m) => (
              <div class="fam-row">
                <span><b>{m.name || 'Sans prénom'}</b> <span class="dim2">{m.email}</span>{m.admin ? ' · organisateur' : ''}</span>
                {!m.admin && <button class="btn btn-plain btn-sm" onClick={async () => { if (!confirm(`Retirer ${m.name || m.email} de la famille ?`)) return; await removeMember(m.uid); loadMembers() }}>Retirer</button>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// Le script mobile et le ZIP sont générés depuis la même extension.
// Journal de lecture (dernières minutes) à coller dans la conversation pour comprendre un blocage.
function copyDiag() {
  const rows = (window.boumDiag?.() || []).slice(-80)
  const text = [
    'Boum ' + (typeof __BUILD__ !== 'undefined' ? __BUILD__ : ''),
    navigator.userAgent,
    'script : ' + (ytExtVer.value || 'non détecté') + ' · erreur : ' + (ytFailure.value || 'aucune'),
    ...rows.map((r) => JSON.stringify(r))
  ].join('\n')
  const done = () => toast('Journal copié : colle-le dans la conversation')
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => prompt('Copie ce texte :', text))
  else prompt('Copie ce texte :', text)
}

// Brave s'occupe des pubs. L'extension y reste utile pour le gain et le mixage des vidéos.
function BraveRow() {
  return <Row icon="check-circle-fill" color="#30d158" title="Pubs bloquées par Brave"
    hint="Si une pub passe, recharge Boum : Brave a besoin d’une minute après son installation ou une mise à jour. Vérifie aussi que l’icône du lion est active sur cette page.">
    <button class="btn btn-gray btn-sm" onClick={copyDiag}>Copier le journal</button>
  </Row>
}

export function ExtRow() {
  useEffect(() => {
    if (!isHandheld()) return
    const verify = () => { if (!document.hidden) checkExtension() }
    verify()
    document.addEventListener('visibilitychange', verify)
    const timer = energySaver.value ? null : setInterval(verify, 15000)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', verify)
    }
  }, [energySaver.value])
  const [open, setOpen] = useState(false)
  const on = !!ytExtVer.value
  const brave = isBrave.value && !on
  // La 1.15 n'ajoute que l'économie d'énergie sur téléphone : sur ordinateur, la 1.14 suffit.
  const old = on && ytExtVer.value.localeCompare('1.14', 'en', { numeric: true }) < 0
  const delay = lastStart.value
  const seconds = (ms) => ms < 100 ? 'moins de 0,1 s' : (ms / 1000).toFixed(1).replace('.', ',') + ' s'
  const edge = /Edg\//.test(navigator.userAgent)
  const page = (isBrave.value ? 'brave' : edge ? 'edge' : 'chrome') + '://extensions'
  const copy = () => { navigator.clipboard?.writeText(page).then(() => toast('Adresse copiée : colle-la dans un nouvel onglet'), () => {}) }
  if (isHandheld()) {
    const ios = isIOS()
    const outdated = on && ytExtVer.value.localeCompare(scriptVersion, 'en', { numeric: true }) < 0
    const scriptUrl = import.meta.env.BASE_URL + 'boum-' + scriptVersion + '.user.js'
    const manager = ios ? 'Userscripts' : 'Tampermonkey'
    const browser = ios ? 'Safari' : 'Firefox pour Android'
    const url = ios ? 'https://apps.apple.com/app/id1463298887' : 'https://addons.mozilla.org/android/addon/tampermonkey/'
    return (
      <>
        <Row icon="speaker-high" color="#30b0c7" title="Priorité à l’arrière-plan"
          hint="Sur ce téléphone, privilégie la lecture sans égaliseur. Un flux MP4 léger peut être utilisé à défaut de piste séparée, sauf en mode éco. La lecture en veille dépend de la source.">
          <Switch checked={backgroundAudio.value} onChange={setBackgroundAudio} label="Priorité à l’arrière-plan" />
        </Row>
        <Row icon="lightning-fill" color="#e2a126" title="Économie d’énergie"
          hint="Lecteur noir et jaune, sans clip, sans flou ni animation, petites pochettes. La vidéo YouTube cachée passe en 144p, avec le même son (script 1.15). Le titre suivant se prépare dans les 30 dernières secondes.">
          <Switch checked={energySaver.value} onChange={setEnergySaver} label="Économie d’énergie" />
        </Row>
        {energySaver.value && <Row icon="moon" color="#3a3a3c" title="Écran noir pendant l’écoute"
          hint="Après 30 secondes sans toucher l’écran, il ne reste que l’heure et le titre, presque éteints. Un toucher rallume. Les titres YouTube continuent, car Boum reste ouvert.">
          <Switch checked={autoNight.value} onChange={setAutoNight} label="Écran noir pendant l’écoute" />
        </Row>}
        {brave ? <BraveRow /> : <Row icon="puzzle-piece" color={outdated ? '#ff9f0a' : '#30d158'} title="Passe-pubs mobile"
          hint={on ? `Script ${ytExtVer.value} connecté au lecteur YouTube. ${outdated ? 'Version ' + scriptVersion + ' disponible.' : ''}` : needsSafari() ? 'Boum est ouvert depuis son icône en plein écran. L’iPhone n’y lance pas les scripts, donc les pubs durent en entier. Ouvre Boum dans Safari.' : !ios && !/Firefox/i.test(navigator.userAgent) ? 'Ce navigateur ne lance pas les scripts, donc les pubs durent en entier. Ouvre Boum dans ' + browser + '.' : 'Pas détecté : sans lui, les pubs durent en entier. Lance un titre YouTube dans ' + browser + ' pour vérifier la connexion.'}>
          <button class={`btn btn-sm ${on && !outdated ? 'ext-active' : 'btn-tinted'}`} aria-expanded={open}
            aria-label={outdated ? 'Mettre à jour le passe-pubs mobile' : on ? 'Actif · Passe-pubs mobile' : 'Guide du passe-pubs mobile'}
            onClick={() => { checkExtension(); setOpen(!open) }}>
            {outdated ? 'Mettre à jour' : on ? <><Icon name="check-bold" size={15} />Actif</> : ytChecking.value ? 'Vérification…' : open ? 'Fermer' : 'Guide'}
          </button>
        </Row>}
        {needsSafari() && <div class="set-text ext-steps"><SafariButton /><p>Pour garder une icône qui marche avec le passe-pubs :</p><SafariSteps /></div>}
        {(open || outdated || !on) && !needsSafari() && !brave && <div class="set-text">
          <a class="btn btn-tinted btn-sm" href={scriptUrl}>Installer la version {scriptVersion}</a>
          {outdated && <p>Remplace la version {ytExtVer.value} dans {manager}. Si les deux copies existent, désactive l’ancienne. Ferme ensuite les onglets Boum et rouvre le site dans {browser}.</p>}
        </div>}
        {ytFailure.value && <div class="set-text" role="status">{ytFailure.value}</div>}
        <div class="set-text"><button class="btn btn-gray btn-sm" onClick={copyDiag}>Copier le journal de lecture</button></div>
        {delay && <div class="set-text">
          Dernière lecture YouTube · morceau complet en {seconds(delay.full)}.
          {delay.beforePlayer != null && <div>Recherche et préparation avant le lecteur · {seconds(delay.beforePlayer)}. Démarrage du lecteur · {seconds(delay.full - delay.beforePlayer)}.</div>}
          {lastWarmMs.value != null && <div>Préparation du dernier titre · {seconds(lastWarmMs.value)}.</div>}
          {lastAdMs.value != null && <div>Dernière coupure publicitaire détectée · {seconds(lastAdMs.value)}.</div>}
        </div>}
        {open && <div class="set-text ext-steps">
          <ol>
            <li>Ouvre Boum dans <b>{browser}</b>{isStandalone() ? ' depuis le navigateur, en dehors de l’app installée' : ''}. Installe <a class="link" href={url} target="_blank" rel="noopener">{manager}</a>.</li>
            {ios && <li>Dans Userscripts, choisis un dossier pour tes scripts. Active l’extension dans les réglages de Safari.</li>}
            <li><a class="btn btn-tinted btn-sm" href={scriptUrl}>Ouvrir le script {scriptVersion}</a><br />
              {ios ? 'Dans le menu de Safari, ouvre Userscripts et confirme l’installation. Si Safari télécharge le fichier, place-le dans le dossier choisi et garde une seule copie active.' : 'Confirme l’installation dans Tampermonkey.'}</li>
            <li>Autorise l’extension sur Boum et les lecteurs intégrés de www.youtube.com et www.youtube-nocookie.com. Recharge Boum et lance un titre YouTube.</li>
          </ol>
          <div class="dim2">Reviens ici après la première lecture pour vérifier la détection.{!ios && ' Chrome sur Android ne prend pas en charge ce script.'}</div>
        </div>}
        <Row icon="picture-in-picture" color="#0a84ff" title="Écoute en arrière-plan"
          hint={'Laisse « Afficher le clip » désactivé. Avec le script ' + scriptVersion + ', Boum essaie la piste audio quand elle est accessible. Dans le grand lecteur, « Arrière-plan » indique les options pour écouter écran verrouillé. La vidéo seule peut être suspendue par le téléphone.'} />
      </>
    )
  }
  return (
    <>
      {isBrave.value && <BraveRow />}
      <Row icon="puzzle-piece" color={old ? '#ff9f0a' : '#30d158'} title={isBrave.value ? 'Extension pour le gain et le mixage' : 'Extension passe-pubs'} hint={isBrave.value && !on ? 'Pas détectée. Brave bloque les pubs, mais il faut l’extension pour le gain et le mixage des vidéos YouTube.' : old ? `${isBrave.value ? 'Brave' : 'Chrome'} utilise encore la version ${ytExtVer.value}. La ${scriptVersion} est disponible.` : on ? 'Détectée pendant cette session. Elle tente d’avancer les pubs YouTube.' : 'Sur ordinateur (Chrome ou Edge), elle passe les pubs YouTube toute seule. Les titres démarrent beaucoup plus vite.'}>
        {old ? <button class="btn btn-tinted btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Fermer' : 'Mettre à jour'}</button>
          : on ? <span class="dim2" style={{ fontSize: 13 }}>{'Active' + (ytExtVer.value ? ' · ' + ytExtVer.value : '')}</span>
          : <button class="btn btn-tinted btn-sm" onClick={() => setOpen(!open)}>{open ? 'Fermer' : 'Activer'}</button>}
      </Row>
      {old && open && (
        <div class="set-text ext-steps">
          <ol>
            <li><a class="btn btn-tinted btn-sm" href={import.meta.env.BASE_URL + 'boum-extension.zip'} download>Télécharger la {scriptVersion}</a></li>
            <li>Ouvre le fichier et copie ce qu’il y a dans <b>boum-extension</b>.</li>
            <li>Colle-le dans le dossier <b>que Chrome utilise déjà</b>, en remplaçant les fichiers. Si tu l’extrais ailleurs, par exemple dans « boum-extension (1) », Chrome garde l’ancienne version.</li>
            <li><button class="btn btn-tinted btn-sm" onClick={() => { reloadExtension(); setTimeout(() => location.reload(), 2000) }}>Recharger l’extension</button></li>
          </ol>
          <div class="dim2">Tu ne sais plus où est ce dossier ? Va à l’adresse <b>{page}</b> <button class="link" onClick={copy}>copier</button>, puis ouvre « Détails » sous Boum : le chemin est indiqué.</div>
        </div>
      )}
      {!on && open && (
        <div class="set-text ext-steps">
          <p>Tu l’as déjà installée ? <button class="btn btn-tinted btn-sm" onClick={() => location.reload()}>Recharger Boum</button> puis lance un titre YouTube.</p>
          <ol>
            <li><a class="btn btn-tinted btn-sm" href={import.meta.env.BASE_URL + 'boum-extension.zip'} download>Télécharger l’extension</a></li>
            <li>Ouvre le fichier téléchargé et fais glisser le dossier <b>boum-extension</b> sur ton Bureau (ou clic droit → Extraire tout).</li>
            <li>Ouvre un nouvel onglet et va à l’adresse <b>{page}</b> <button class="link" onClick={copy}>copier</button></li>
            <li>Active le <b>Mode développeur</b> (interrupteur {edge ? 'à gauche' : 'en haut à droite'}).</li>
            <li>Clique sur <b>Charger l’extension non empaquetée</b> et choisis le dossier <b>boum-extension</b>.</li>
            <li>Recharge Boum, lance un titre YouTube puis vérifie la mention « Active ».</li>
          </ol>
          <div class="dim2">Garde le dossier : si tu le supprimes, l’extension s’arrête. Elle n’agit que sur les vidéos YouTube lues dans Boum.</div>
        </div>
      )}
    </>
  )
}

export { MixSettings }

export function Settings() {
  const s = settings.value
  const [key, setKey] = useState(s.ytKey || '')
  // Sur cet appareil seulement : index.html le lit avant que le compte soit chargé.
  const [launchSound, setLaunchSound] = useState(() => { try { return localStorage.getItem('boum-son-lancement') !== '0' } catch { return true } })
  const restore = () => {
    const inp = document.createElement('input')
    inp.type = 'file'; inp.accept = 'application/json,.json'
    inp.onchange = async () => {
      try { const n = importBackup(await inp.files[0].text()); toast(`Sauvegarde restaurée (${n} éléments)`, { icon: 'check-circle-fill' }) } catch (e) { toast('Fichier invalide : ' + e.message) }
    }
    inp.click()
  }
  const hasKey = !!ytKey()
  return (
    <div class="view settings">
      <BackBar />
      <PageTitle>Réglages</PageTitle>
      <button class="help-open" onClick={() => openSheet('help')}><Icon name="question" size={26} /><span><b>Aide simple</b><small>Moins de pubs, icône, son : pas à pas</small></span><Icon name="caret-right" size={18} /></button>
      <Guide />

      <div class="set-group"><h3>Compte et synchronisation</h3><Account /></div>
      {syncEnabled && <div class="set-group"><h3>Famille</h3><Family /></div>}

      <MixSettings />
      <div class="set-group">
        <h3>Lecture</h3>
        <div class="set-card">
          <Row icon="speaker-high-fill" color="#30b0c7" title="Tester le son" hint="Deux notes locales, sans connexion ni crédit. Si tu ne les entends pas, vérifie le volume multimédia et la sortie Bluetooth.">
            <Btn class="btn-sm" kind="tinted" onClick={testSound}>Tester</Btn>
          </Row>
          <Row icon="play-circle-fill" color="#ff3b30" title="Lecture intégrale" hint={hasKey ? 'Boum cherche le titre complet sur YouTube. L’extrait Deezer sert uniquement si la version complète est indisponible.' : 'Les liens trouvés par la famille sont lisibles sans clé. Ajoute une clé pour chercher de nouvelles vidéos.'}>
            <Switch checked={s.fullPlayback !== false} onChange={(v) => setSetting('fullPlayback', v)} label="Lecture intégrale" />
          </Row>
          <div class="set-text">
            <form style={{ display: 'flex', gap: 8 }} onSubmit={(e) => { e.preventDefault(); setSetting('ytKey', key.trim()); toast(key.trim() ? 'Clé enregistrée' : 'Clé supprimée') }}>
              <input class="input" placeholder={YT_KEY ? 'Clé intégrée à l’app (facultatif)' : 'Clé YouTube Data API v3'} value={key} onInput={(e) => setKey(e.target.value)} autocomplete="off" spellcheck={false} />
              <button class="btn btn-gray" type="submit">OK</button>
            </form>
            {hasKey && (
              <div class="dim2" style={{ fontSize: 12.5, marginTop: 8 }}>
                {ytQuota.value && searchesOut()
                  ? 'Recherches épuisées pour cette clé. Les titres trouvés par la famille restent disponibles. Tu peux aussi coller un lien via « Changer de version ».'
                  : `Recherches de vidéos aujourd’hui sur cet appareil : ${ytQuota.value.s || 0} sur 100 environ. Un lien déjà identifié est réutilisé. Si YouTube refuse cette vidéo, Boum peut chercher une autre version.`}
              </div>
            )}
          </div>
          <ExtRow />
          <Row icon="music-notes" color="#ff5c39" title="Musique libre · Jamendo" hint={s.jamendoKey ? 'Clé enregistrée : la recherche (onglet « Libre ») inclut Jamendo.' : 'Clé gratuite pour chercher dans 600 000 titres complets d’artistes indépendants, souvent téléchargeables. Internet Archive, lui, marche sans clé.'}>
            <a class="btn btn-gray btn-sm" href="https://devportal.jamendo.com/" target="_blank" rel="noopener">Créer ma clé</a>
          </Row>
          <div class="set-text">
            <form style={{ display: 'flex', gap: 8 }} onSubmit={(e) => { e.preventDefault(); const v = e.target.jk.value.trim(); setSetting('jamendoKey', v); toast(v ? 'Clé Jamendo enregistrée' : 'Clé Jamendo supprimée') }}>
              <input class="input" name="jk" placeholder="Clé Jamendo (Client ID)" defaultValue={s.jamendoKey || ''} autocomplete="off" spellcheck={false} />
              <button class="btn btn-gray" type="submit">OK</button>
            </form>
          </div>
          <Row icon="clock-clockwise" color="#64d2ff" title="Sauter les intros parlées des clips" hint="D’après SponsorBlock (base collaborative) : le morceau démarre sur la musique et les paroles restent calées.">
            <Switch checked={s.skipIntros !== false} onChange={(v) => setSetting('skipIntros', v)} label="Sauter les intros parlées des clips" />
          </Row>
          <Row icon="film-strip" color="#ff9f0a" title="Afficher le clip" hint="La vidéo remplace la pochette dans le grand lecteur.">
            <Switch checked={!!s.ytVideo} onChange={(v) => setSetting('ytVideo', v)} label="Afficher le clip" />
          </Row>
          <Row icon="infinity" color="#5e5ce6" title="Lecture automatique" hint="Activée : le titre suivant démarre tout seul, et des titres similaires s’ajoutent à la fin de la file. Coupée : la musique se met en pause à la fin de chaque titre (ou recommence si Répéter est activé).">
            <Switch checked={s.autoplay} onChange={(v) => setSetting('autoplay', v)} label="Lecture automatique" />
          </Row>
        </div>
      </div>

      <div class="set-group">
        <h3>Apparence</h3>
        <div class="set-card">
          <div class="swatches">
            {ACCENTS.map((a) => <button class={`swatch ${s.accent === a.value ? 'on' : ''}`} style={{ background: a.value }} title={a.name} aria-label={a.name} onClick={() => setSetting('accent', a.value)} />)}
          </div>
          {!isIOS() && <Row icon="waveform" color="#ff3d55" title="Bruit au lancement" hint="Pendant l’animation d’ouverture, si le navigateur l’autorise">
            <Switch checked={launchSound} onChange={(v) => { setLaunchSound(v); try { localStorage.setItem('boum-son-lancement', v ? '1' : '0') } catch {} }} label="Bruit au lancement" />
          </Row>}
        </div>
      </div>

      <div class="set-group">
        <h3>Ma musique</h3>
        <div class="set-card">
          <Row icon="upload-simple" color="#0a84ff" title="Importer des fichiers audio" hint="Lecture complète, hors connexion, écran verrouillé" onClick={pickFiles}><Icon name="caret-right" size={16} class="dim2" /></Row>
          <a href={href('library/downloads')} class="set-row"><div class="set-ic" style={{ background: '#30d158' }}><Icon name="arrow-circle-down-fill" size={18} /></div><div class="set-title">Sur cet appareil</div><Icon name="caret-right" size={16} class="dim2" /><div class="hint">{plural(offline.value.size, 'titre disponible hors connexion', 'titres disponibles hors connexion')} · Google Drive et transferts</div></a>
          <Row icon="export" color="#8e8e93" title="Sauvegarder mes données" hint={`${plural(libraryTracks.value.length, 'titre', 'titres')}, ${plural(playlistList.value.length, 'playlist', 'playlists')}, ${plural(plays.value.length, 'écoute', 'écoutes')}`} onClick={() => downloadFile(`boum-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`, exportBackup(), 'application/json')}><Icon name="caret-right" size={16} class="dim2" /></Row>
          <Row icon="download-simple" color="#8e8e93" title="Restaurer une sauvegarde" onClick={restore}><Icon name="caret-right" size={16} class="dim2" /></Row>
        </div>
      </div>

      {!isStandalone() && (
        <div class="set-group">
          <h3>Installer {APP_NAME}</h3>
          <div class="set-card"><div class="set-text">
            {isIOS()
              ? <>Sur iPhone : ouvre ce site dans <b>Safari</b>, touche <b>Partager</b> <Icon name="export" size={14} style={{ display: 'inline', verticalAlign: -2 }} /> puis <b>Sur l’écran d’accueil</b>. Si « Ouvrir comme app web » apparaît, <b>désactive-le</b> : l’icône ouvrira Safari et le passe-pubs pourra fonctionner. Si tu le laisses activé, {APP_NAME} s’ouvre en plein écran, mais sans passe-pubs.</>
              : <>Sur ordinateur (Chrome ou Edge) : clique sur l’icône <b>Installer</b> à droite de la barre d’adresse. {APP_NAME} s’ouvrira dans sa propre fenêtre.</>}
          </div></div>
        </div>
      )}

      <div class="set-group">
        <h3>Reconnaître un son (comme Shazam)</h3>
        <div class="set-card"><div class="set-text">
          Sur iPhone, crée ce raccourci une fois pour toutes (3 minutes). Pour chaque action : <b>Ajouter une action</b> (ou la barre de recherche en bas), tape le mot indiqué, puis touche l’action.
          <ol>
            <li>Ouvre l’app <b>Raccourcis</b>, onglet <b>Raccourcis</b>, puis <b>+</b> en haut à droite.</li>
            <li>Tape « Shazam » → action <b>Reconnaître la musique</b>.</li>
            <li>Tape « texte » → action <b>Texte</b>. Dans sa case, touche <b>Variables</b> au-dessus du clavier et choisis le résultat de Shazam ; touche-le et prends <b>Titre</b>. Tape une espace, puis ajoute encore le résultat de Shazam, cette fois avec <b>Artiste</b>.</li>
            <li>Tape « encoder » → action <b>Encoder l’URL</b> (elle prend le Texte de l’étape 3 : les espaces et accents passeront).</li>
            <li>Tape « ouvrir l’URL » → action <b>Ouvrir les URL</b>. Dans sa case, écris <b>{location.origin + location.pathname}#/search?q=</b> puis, juste après le « = », ajoute la variable de l’étape 4 (texte encodé).</li>
            <li>En haut, touche le nom du raccourci → <b>Renommer</b> → « Boum, c’est quoi ? ».</li>
            <li>Pour le lancer d’un geste : bouton de partage du raccourci → <b>Ajouter à l’écran d’accueil</b> ; ou <b>Réglages → Bouton Action → Raccourci</b> (iPhone 15 Pro et plus récents) ; ou « Dis Siri, Boum c’est quoi ».</li>
          </ol>
          La première fois, l’iPhone demande d’autoriser le micro et l’ouverture du lien : touche <b>Autoriser</b>. Le son reconnu s’ouvre dans {APP_NAME}, dans Safari (iOS n’ouvre pas les apps installées depuis un lien) : connecte-toi une fois à ton compte dans Safari pour y retrouver ta bibliothèque. Un toucher pour l’écouter ou l’ajouter à une playlist.
        </div></div>
      </div>

      <div class="set-group">
        <h3>À propos</h3>
        <div class="set-card"><div class="set-text">
          {APP_NAME} est une app personnelle, gratuite et sans publicité. Catalogue et extraits : Deezer. Titres complets gratuits : Audius, Jamendo et Internet Archive (musique libre). Lecture intégrale : lecteur YouTube officiel. Paroles : LRCLIB. Intros des clips : SponsorBlock. Icônes : Phosphor. Tu peux transférer tes fichiers entre tes appareils depuis « Sur cet appareil ».
          <div class="dim2" style={{ marginTop: 8 }}>Version du {__BUILD__}</div>
        </div></div>
      </div>
    </div>
  )
}
