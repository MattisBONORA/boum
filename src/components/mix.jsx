import { version as scriptVersion } from '../../extension/manifest.json'
import { Icon } from './ui.jsx'
import { profiles, profile, boost, boostDb, chooseMix, mixActive } from '../lib/equalizer.js'
import { curvePath, xOf } from '../lib/eq-curve.js'
import { backgroundAudio, mode } from '../lib/player.js'
import { energySaver, ytExtVer, ytGain, ytEq, ytMix, setYtMix } from '../lib/youtube.js'
import { isHandheld } from '../lib/util.js'

// Mixage audio : le même bloc dans les Réglages et dans les réglages du morceau.
export function Switch({ checked, onChange, label }) {
  return <label class="switch"><input type="checkbox" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} /><span /></label>
}
const Line = ({ title, hint, children }) => <div class="set-row no-ic"><div class="set-title">{title}</div>{children}{hint && <div class="hint">{hint}</div>}</div>

export function MixSettings({ compact }) {
  const key = profile.value
  const active = mixActive.value && key !== 'original'
  const extra = key !== 'original' && boost.value
  const onYt = mode.value === 'yt' && (ytEq.value || ytGain.value > 0)
  const oldScript = !!ytExtVer.value && ytExtVer.value.localeCompare(scriptVersion, 'en', { numeric: true }) < 0
  const phone = isHandheld()
  const state = active ? 'Mix actif' : onYt ? 'YouTube · ' + [ytEq.value && 'mix actif', ytGain.value && `+${ytGain.value} dB` + (ytEq.value ? '' : ' actif')].filter(Boolean).join(' · ') : backgroundAudio.value ? 'Son d’origine · priorité à l’arrière-plan' : energySaver.value ? 'Son d’origine en mode éco' :
    mode.value === 'soundcloud' ? 'Son d’origine · SoundCloud ne permet pas le mixage' :
    mode.value === 'native' ? 'Son d’origine · piste audio du téléphone' :
    mode.value === 'yt' ? 'Lecteur YouTube intégré · son d’origine' :
    mode.value && key !== 'original' ? 'Son d’origine · prochain titre compatible' : 'Sur cet appareil'
  const W = 320, H = 112
  const live = active || onYt
  const line = curvePath(key, W, H)
  return <div class="set-group mix">
    {!compact && <h3>Mixage audio</h3>}
    <div class={'mix-hero' + (key === 'original' ? ' flat' : '')}>
      <div class="mix-top">
        <div class="mix-name">{profiles[key].name}</div>
        {extra && <span class="mix-gain">+{boostDb.value} dB</span>}
      </div>
      <svg class="mix-curve" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="mix-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".55" /><stop offset="1" stop-color="var(--accent)" stop-opacity="0" /></linearGradient></defs>
        {[60, 250, 1000, 4000].map(hz => <line key={hz} class="mix-grid" x1={xOf(hz, W)} x2={xOf(hz, W)} y1="0" y2={H} />)}
        <line class="mix-grid zero" x1="0" x2={W} y1={H / 2} y2={H / 2} />
        <path class="mix-area" d={line + `L${W} ${H}L0 ${H}Z`} />
        <path class="mix-line" d={line} />
      </svg>
      <div class="mix-scale" aria-hidden="true"><span>Graves</span><span>Voix</span><span>Aigus</span></div>
      <div class={'mix-state' + (live ? ' on' : '')}><i /><span role="status">{state}</span></div>
    </div>
    <div class="set-card">
      <div role="group" aria-label="Profil sonore">
        {Object.entries(profiles).map(([id, p]) =>
          <button key={id} class="mix-row" aria-label={p.name} aria-pressed={key === id} onClick={() => chooseMix(id)}>
            <svg viewBox="0 0 44 26" aria-hidden="true"><path d={curvePath(id, 44, 26, 5, 24)} /></svg>
            <span class="mix-txt"><b>{p.name}</b><small>{p.hint}</small></span>
            {key === id && <Icon name="check-bold" size={17} />}
          </button>)}
      </div>
    </div>
    {key !== 'original' && <div class="set-card mix-boost">
      <Line title="Gain supplémentaire"
        hint="Pour les morceaux faibles. Un limiteur réduit les crêtes. Commence à faible volume.">
        <Switch checked={boost.value} onChange={on => chooseMix(key, on)} label="Gain supplémentaire" />
      </Line>
      {extra && <div class="mix-level"><div class="segmented" role="group" aria-label="Niveau du gain">
        {[3, 5].map(db => <button key={db} class={boostDb.value === db ? 'on' : ''} aria-pressed={boostDb.value === db} onClick={() => chooseMix(key, true, db)}>+{db} dB</button>)}
      </div></div>}
    </div>}
    {phone && key !== 'original' && <div class="set-card mix-boost">
      <Line title="Mixage des vidéos YouTube"
        hint="Coupé, le son d’origine résiste mieux à l’écran verrouillé. Activé, le mixage suit aussi les vidéos si le navigateur le permet.">
        <Switch checked={ytMix.value} onChange={setYtMix} label="Mixage des vidéos YouTube" />
      </Line>
    </div>}
    {key !== 'original' && mode.value === 'yt' && !live && (!ytExtVer.value || oldScript) &&
      <div class="mix-need">
        <p>{oldScript ? `La version ${ytExtVer.value} du passe-pubs ne sait pas mixer les vidéos.` : 'Sur YouTube, le mixage passe par ' + (phone ? 'le script' : 'l’extension') + ' passe-pubs. ' + (phone ? 'Il n’est pas détecté : si tu viens de l’installer, recharge Boum.' : 'Elle n’est pas détectée : si tu viens de l’installer, recharge Boum.')}</p>
        {!oldScript && !phone && <button class="btn btn-tinted btn-sm" onClick={() => location.reload()}>Recharger Boum</button>}
        <a class="btn btn-tinted btn-sm" href={import.meta.env.BASE_URL + (phone ? 'boum-' + scriptVersion + '.user.js' : 'boum-extension.zip')}>Installer la version {scriptVersion}</a>
      </div>}
    {!compact && <p class="dim small" style={{margin: '8px 4px'}}>Le mixage s’applique à tes fichiers, à Audius, Jamendo, Internet Archive et aux extraits. Pour les vidéos YouTube, il faut l’extension ou le script {scriptVersion}. SoundCloud garde son son d’origine, car son lecteur est fermé. Le mode éco et la priorité à l’arrière-plan privilégient aussi le son d’origine.</p>}
  </div>
}
