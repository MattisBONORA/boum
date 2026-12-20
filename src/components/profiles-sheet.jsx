import { useState } from 'preact/hooks'
import { Icon } from './ui.jsx'
import { settings, setSetting } from '../lib/store.js'
import { closeSheet } from './menus.jsx'
import { go } from '../lib/router.js'
import { user, signOut } from '../lib/sync.js'
import { activeApp, profileList, switchProfile, addProfile, forgetProfile, rememberProfile, AVATARS } from '../lib/profiles.js'

// Les profils de cet appareil : un toucher pour passer à quelqu'un d'autre de la famille.
export function ProfilesSheet() {
  const cur = activeApp()
  const list = profileList().filter((p) => p.uid)
  const label = (p) => p.name || (p.email || '').split('@')[0] || 'Profil'
  const [picking, setPicking] = useState(false)
  const mine = settings.value.avatar || ''
  const avOf = (p) => (p.app === cur ? mine : p.avatar) || ''
  const choose = (a) => {
    setSetting('avatar', a)
    rememberProfile({ app: cur, avatar: a })
    setPicking(false)
  }
  return (
    <>
      <h3 class="sheet-title">Profils sur cet appareil</h3>
      <div class="prof-list">
        {list.map((p) => (
          <button class={`prof-row ${p.app === cur ? 'on' : ''}`} onClick={() => p.app !== cur && switchProfile(p.app)}>
            <span class={`prof-av ${avOf(p) ? 'emoji' : ''}`}>{avOf(p) || label(p).slice(0, 1).toUpperCase()}</span>
            <span class="prof-txt"><b>{label(p)}</b><span class="dim small">{p.email}</span></span>
            {p.app === cur ? <span class="prof-now">Actuel</span> : <Icon name="caret-right" size={16} class="dim2" />}
          </button>
        ))}
        {user.value && <button class="prof-row" onClick={() => setPicking(!picking)}>
          <span class="prof-av emoji">{mine || '🙂'}</span>
          <span class="prof-txt"><b>{picking ? 'Choisis ton avatar' : 'Changer mon avatar'}</b><span class="dim small">Visible sur l’accueil et dans les profils</span></span>
          <Icon name={picking ? 'caret-down' : 'caret-right'} size={16} class="dim2" />
        </button>}
        {picking && (
          <div class="av-grid">
            {AVATARS.map((a) => <button class={`av-pick ${a === mine ? 'on' : ''}`} aria-label={'Avatar ' + a} onClick={() => choose(a)}>{a}</button>)}
            <button class={`av-pick letter ${!mine ? 'on' : ''}`} title="Initiale" onClick={() => choose('')}>Aa</button>
          </div>
        )}
        <button class="prof-row" onClick={() => addProfile()}>
          <span class="prof-av add"><Icon name="plus-bold" size={18} /></span>
          <span class="prof-txt"><b>Ajouter un profil</b><span class="dim small">Une autre personne de la famille, sur cet appareil</span></span>
        </button>
      </div>
      <div class="prof-foot">
        <button class="btn btn-plain btn-sm" onClick={() => { closeSheet(); go('settings') }}>Réglages</button>
        {user.value && (
          <button class="btn btn-plain btn-sm" onClick={async () => {
            if (!confirm('Déconnecter ce profil de cet appareil ?')) return
            const other = list.find((p) => p.app !== cur)
            await signOut()
            forgetProfile(cur)
            if (other) switchProfile(other.app)
            else closeSheet()
          }}>Se déconnecter de ce profil</button>
        )}
      </div>
    </>
  )
}
