// Boum · passe-pubs 1.4
// Tourne uniquement dans le lecteur YouTube intégré à Boum (sur tout autre site, ne fait rien).
// Pendant une pub, elle l'avance jusqu'au bout :
// - par petits sauts, jusqu'où YouTube l'a déjà chargée (sauter d'un coup à la toute fin laissait
//   parfois le lecteur figé jusqu'à 15 s) ;
// - pour une pub très longue (certaines durent 20 min), d'abord un grand saut à 20 s de la fin.
// Une pub passe ainsi en une seconde environ (mesuré le 19/12/2026 sur 9 séries de pubs réelles).
// Elle ne clique pas sur « Ignorer » : YouTube ne tient compte que des vrais clics de souris
// (essayé : le bouton cliqué par l'extension ne fait rien).
// Prévient Boum de ce qu'elle fait. Boum peut aussi lui demander un journal détaillé, ajuster
// sa façon de faire (pour les tests) ou la recharger quand ses fichiers ont été mis à jour.
;(() => {
  if (window.top === window) return
  const VER = '1.4'
  const BOUM = ['https://mattisbonora.github.io', 'http://localhost:5173']
  const parent = (location.ancestorOrigins && location.ancestorOrigins[0]) || document.referrer || ''
  const boum = BOUM.find((o) => parent.startsWith(o))
  if (!boum) return

  const say = (type, extra) => {
    try { window.parent.postMessage({ source: 'boum-pubs', v: 2, type, ...extra }, boum) } catch {}
  }

  // Réglages. Boum peut les changer pendant les tests (message « cfg »).
  // margin : on s'arrête un peu avant la fin de la partie chargée (secondes).
  // far : pub très longue → on saute d'un coup jusqu'à « far » secondes de la fin (0 = jamais).
  // rate : vitesse pendant la pub (0 = on n'y touche pas). jump : avancer la pub.
  // skip : cliquer « Ignorer » (sans effet aujourd'hui, gardé pour les tests). diag : journal détaillé.
  const cfg = { margin: 0.25, far: 20, rate: 0, jump: true, skip: false, diag: false }

  addEventListener('message', (e) => {
    const d = e.data
    if (e.origin !== boum || e.source !== window.parent || !d || typeof d !== 'object' || d.source !== 'boum') return
    if (d.type === 'cfg' && d.cfg && typeof d.cfg === 'object') {
      for (const k of Object.keys(cfg)) if (k in d.cfg) cfg[k] = d.cfg[k]
      say('cfg', { cfg: { ...cfg } })
    } else if (d.type === 'reload-ext') {
      // Les fichiers de l'extension ont changé : on la recharge (Boum recharge ensuite la page).
      try { chrome.runtime.sendMessage('reload') } catch {}
    }
  })

  const SKIP = [
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-ad-skip-button-slot button',
    'button[id^="skip-button"]'
  ].join(',')

  // Le bouton est-il vraiment là et cliquable ? (YouTube le met parfois en place, invisible ou
  // inactif, pendant le compte à rebours : cliquer dessus ne fait alors rien.)
  const clickable = (el) => {
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true })
    if (el.offsetParent === null) return false
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n)
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false
    }
    return true
  }

  const playerEl = () => document.querySelector('.html5-video-player')
  const inAdNow = (p) => !!p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting'))

  // Jusqu'où la vidéo est chargée sans trou, à partir de la position actuelle.
  function loadedEnd(v) {
    const t = v.currentTime
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= t + 0.3 && v.buffered.end(i) >= t) return v.buffered.end(i)
    }
    return t
  }

  let inAd = false
  let adStart = 0
  let jumps = 0
  let lastJump = 0
  let sped = false
  let watched = null
  let skipAt = 0
  let skipSaid = false
  let adKey = ''
  let farDone = false
  let lastT = -1
  let movedAt = 0
  let stuckSaid = false

  const normalSpeed = (v) => { if (v && sped) { v.playbackRate = 1; sped = false } }

  function watch(v) {
    if (watched === v) return
    watched = v
    for (const n of ['waiting', 'stalled', 'ended', 'seeking', 'seeked', 'emptied', 'loadedmetadata', 'playing', 'pause']) {
      v.addEventListener(n, () => {
        // Nouvelle source sans pub = le morceau : vitesse normale tout de suite.
        if (!inAdNow(playerEl())) normalSpeed(v)
        if (n === 'emptied') adKey = ''
        if (cfg.diag) say('ev', { n, t: +v.currentTime.toFixed(2), d: +(v.duration || 0).toFixed(2), rs: v.readyState })
      })
    }
  }

  function tick() {
    const p = playerEl()
    if (!p) return
    const v = p.querySelector('video')
    if (v) watch(v)
    const now = Date.now()
    if (!inAdNow(p)) {
      if (inAd) {
        inAd = false
        normalSpeed(v)
        say('end', { ms: now - adStart, jumps })
      }
      return
    }
    if (!inAd) { inAd = true; adStart = now; jumps = 0; say('start') }

    // Plusieurs pubs peuvent se suivre : chacune a sa durée.
    const key = v && isFinite(v.duration) && v.duration > 0 ? v.duration.toFixed(2) : ''
    if (key && key !== adKey) {
      adKey = key
      skipSaid = false
      farDone = false
      stuckSaid = false
      say('ad', { d: Math.round(v.duration) })
    }

    // Bouton « Ignorer » (seulement si Boum le demande, pour les tests : YouTube ignore ce clic).
    const all = [...document.querySelectorAll(SKIP)]
    const btn = all.find(clickable)
    if (cfg.skip && btn && now - skipAt > 500) {
      skipAt = now
      btn.click()
      if (!skipSaid) { skipSaid = true; say('skip', { d: v && Math.round(v.duration) }) }
    }
    if (!v || !isFinite(v.duration) || v.duration <= 0) return

    // Pub figée (rien ne bouge depuis 2 s alors qu'elle n'est pas en pause) : on le signale.
    if (Math.abs(v.currentTime - lastT) > 0.01 || v.paused) { lastT = v.currentTime; movedAt = now; stuckSaid = false }
    else if (now - movedAt > 2000 && !stuckSaid) {
      stuckSaid = true
      say('stuck', { d: Math.round(v.duration), t: +v.currentTime.toFixed(2), rs: v.readyState })
    }

    // On avance la pub jusqu'à la fin de ce qui est chargé. YouTube charge la suite aussitôt
    // (il voit qu'il n'a plus rien d'avance) ; on recommence jusqu'à la fin.
    if (cfg.rate && v.playbackRate !== cfg.rate) { v.playbackRate = cfg.rate; sped = true }
    const end = Math.min(v.duration, loadedEnd(v))
    // Pub très longue (certaines durent 20 min) : un seul grand saut près de la fin, puis petits sauts.
    if (cfg.jump && cfg.far > 0 && !farDone && v.currentTime > 0.2 && v.duration - end > cfg.far + 15) {
      farDone = true
      lastJump = now
      jumps++
      v.currentTime = v.duration - cfg.far
      say('far', { d: Math.round(v.duration), to: +(v.duration - cfg.far).toFixed(1) })
      return
    }
    const target = end - cfg.margin
    if (cfg.jump && target > v.currentTime + 0.5 && now - lastJump > 150) {
      lastJump = now
      jumps++
      v.currentTime = target
      say('jump', { d: Math.round(v.duration), to: +target.toFixed(1) })
    }
    if (cfg.diag) {
      say('diag', {
        t: +v.currentTime.toFixed(2), d: +v.duration.toFixed(2), be: +end.toFixed(2), rs: v.readyState, ns: v.networkState,
        p: v.paused, e: v.ended, r: v.playbackRate, cls: [...p.classList].filter((c) => /mode|^ad-/.test(c)).join(' '),
        sk: all.length + '/' + (btn ? 1 : 0) + (all[0] ? ' ' + (all[0].textContent || '').trim().slice(0, 20) : '')
      })
    }
  }

  const start = () => {
    say('hello', { ver: VER })
    setInterval(tick, 100)
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
