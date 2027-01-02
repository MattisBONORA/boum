import { useEffect, useState } from 'preact/hooks'
import { family, user, signIn, signUp, signOut, resetPassword, joinFamily, createFamily, recheck } from '../lib/sync.js'
import { online } from '../lib/net.js'
import { APP_NAME } from '../config.js'
import { activeApp, profileList, switchProfile } from '../lib/profiles.js'

/*
  Écran d'entrée : Boum est réservé à la famille (15 personnes au plus).
  1. Se connecter (ou créer son compte) avec son e-mail.
  2. La première fois, entrer le code d'accès donné par l'organisateur.
  Sans code, on ne peut rien faire : ni écouter en entier, ni voir les données.
*/
export function Gate() {
  const st = family.value.state
  // Sans réseau, la vérification du compte peut durer une minute : ne pas laisser une roue tourner sans rien dire.
  const [slow, setSlow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(t) }, [])
  const waiting = st === 'unknown' && (slow || !online.value)
  if (st === 'unknown' && !waiting) return <div class="gate"><div class="spinner" style={{ width: 30, height: 30 }} /></div>
  return (
    <div class="gate">
      <div class="gate-card">
        <div class="gate-logo">{APP_NAME}</div>
        {waiting || st === 'offline' ? <NoNetwork retry={!waiting} /> : st === 'signedout' ? <Login /> : <Code />}
        <Others />
      </div>
    </div>
  )
}

function NoNetwork({ retry }) {
  const [busy, setBusy] = useState(false)
  const again = async () => { setBusy(true); try { await recheck() } finally { setBusy(false) } }
  return (
    <div class="gate-form">
      <p class="gate-text">Pas de connexion Internet. Boum doit vérifier ton compte une première fois sur cet appareil. Ensuite, il s’ouvre aussi sans réseau.</p>
      {retry && <button class="btn btn-fill" disabled={busy} onClick={again}>{busy ? '…' : 'Réessayer'}</button>}
    </div>
  )
}

// Les autres profils déjà connectés sur cet appareil : on y revient en un toucher.
function Others() {
  const list = profileList().filter((p) => p.uid && p.app !== activeApp())
  if (!list.length) return null
  return (
    <div class="gate-others">
      <p class="gate-who">Ou reprendre un profil de cet appareil :</p>
      {list.map((p) => <button class="btn btn-gray btn-sm" onClick={() => switchProfile(p.app)}>{p.name || (p.email || '').split('@')[0]}</button>)}
    </div>
  )
}

function Login() {
  const [mode, setMode] = useState('in')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    const f = e.target
    setBusy(true); setMsg('')
    try {
      if (mode === 'in') await signIn(f.email.value, f.pass.value)
      else await signUp(f.email.value, f.pass.value)
    } catch (err) { setMsg(err.message) } finally { setBusy(false) }
  }
  const forgot = async (e) => {
    const email = e.target.closest('form')?.email?.value
    if (!email) { setMsg('Écris ton e-mail, puis touche « Mot de passe oublié »'); return }
    try { await resetPassword(email); setMsg('E-mail envoyé pour choisir un nouveau mot de passe') } catch (err) { setMsg(err.message) }
  }
  return (
    <form class="gate-form" onSubmit={submit}>
      {!online.value && <p class="gate-msg">Tu es hors connexion : il faut Internet pour te connecter.</p>}
      <p class="gate-text">Application privée, réservée à la famille. {mode === 'in' ? 'Connecte-toi.' : 'Crée ton compte : il te faudra ensuite le code d’accès.'}</p>
      <input class="input" name="email" type="email" placeholder="E-mail" autocomplete="email" required />
      <input class="input" name="pass" type="password" placeholder="Mot de passe" autocomplete={mode === 'in' ? 'current-password' : 'new-password'} required minLength={6} />
      <button class="btn btn-fill" type="submit" disabled={busy}>{busy ? '…' : mode === 'in' ? 'Se connecter' : 'Créer mon compte'}</button>
      {msg && <p class="gate-msg">{msg}</p>}
      <div class="gate-links">
        <button type="button" class="btn btn-plain btn-sm" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg('') }}>{mode === 'in' ? 'Créer un compte' : 'J’ai déjà un compte'}</button>
        {mode === 'in' && <button type="button" class="btn btn-plain btn-sm" onClick={forgot}>Mot de passe oublié</button>}
      </div>
    </form>
  )
}

function Code() {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [first, setFirst] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    const f = e.target
    setBusy(true); setMsg('')
    try {
      if (first) await createFamily(f.code.value, f.name.value)
      else await joinFamily(f.code.value, f.name.value)
    } catch (err) { setMsg(err.message) } finally { setBusy(false) }
  }
  return (
    <form class="gate-form" onSubmit={submit}>
      <p class="gate-text">
        {first
          ? 'Tu crées la famille : choisis le code d’accès que tu donneras aux personnes de ton choix (tu pourras le changer dans Réglages).'
          : 'Entre le code d’accès qu’on t’a donné. Sans lui, l’app reste fermée.'}
      </p>
      <p class="gate-who">Connecté : {user.value?.email}</p>
      <input class="input" name="name" placeholder="Ton prénom" autocomplete="given-name" required />
      <input class="input" name="code" placeholder="Code d’accès" autocomplete="off" required minLength={4} />
      <button class="btn btn-fill" type="submit" disabled={busy}>{busy ? '…' : first ? 'Créer la famille' : 'Entrer'}</button>
      {msg && <p class="gate-msg">{msg}</p>}
      <div class="gate-links">
        <button type="button" class="btn btn-plain btn-sm" onClick={() => signOut()}>Changer de compte</button>
        <button type="button" class="btn btn-plain btn-sm dim2" onClick={() => { setFirst(!first); setMsg('') }}>{first ? 'J’ai un code' : 'Je suis l’organisateur'}</button>
      </div>
    </form>
  )
}
