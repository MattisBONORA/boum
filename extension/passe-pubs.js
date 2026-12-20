// Boum · passe-pubs 1.7
// Tourne uniquement dans le lecteur YouTube intégré à Boum (sur tout autre site, ne fait rien).
// Pendant une pub, elle l'avance jusqu'au bout :
// - par petits sauts, jusqu'où YouTube l'a déjà chargée (sauter d'un coup à la toute fin laissait
//   parfois le lecteur figé jusqu'à 15 s) ;
// - pour une pub très longue (certaines durent 20 min), d'abord un grand saut à 20 s de la fin.
// Sur mobile on accélère aussi la partie que le lecteur ne permet pas de sauter.
// Elle ne clique pas sur « Ignorer » : YouTube ne tient compte que des vrais clics de souris
// (essayé : le bouton cliqué par l'extension ne fait rien).
// Prévient Boum de ce qu'elle fait. Boum peut aussi lui demander un journal détaillé, ajuster
// sa façon de faire (pour les tests) ou la recharger quand ses fichiers ont été mis à jour.
;(() => {
  if (window.top === window) return
  const VER = '1.7'
  const BOUM = ['https://mattisbonora.github.io', 'http://localhost:5173']
  const parent = (location.ancestorOrigins && location.ancestorOrigins[0]) || document.referrer || ''
  let boum
  try { boum = new URL(parent).origin } catch { return }
  if (!BOUM.includes(boum)) return
  // Évite deux installations simultanées (extension et script utilisateur).
  if (document.documentElement?.hasAttribute('data-boum-pubs')) return
  document.documentElement?.setAttribute('data-boum-pubs', VER)

  function requestPlayback() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'
    } catch {}
  }
  requestPlayback()
  document.addEventListener('playing', requestPlayback, true)
  window.addEventListener('pageshow', requestPlayback)

  const say = (type, extra) => {
    try { window.parent.postMessage({ source: 'boum-pubs', v: 2, type, ...extra }, boum) } catch {}
  }

  // Le système peut donner les commandes multimédias à l'iframe qui émet le son.
  // Seul le lecteur actif les renvoie à Boum.
  const mobile = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  let active = false
  let clip = false
  let unlock = false
  let soundButton
  // Safari peut exiger un geste DANS l'iframe d'origine de la vidéo.
  function updateSoundButton() {
    if (!active || !unlock || inAd || !watched) { soundButton?.remove(); return }
    if (!soundButton) {
      soundButton = document.createElement('button')
      soundButton.textContent = 'Activer le son ici'
      soundButton.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483647;padding:12px 16px;border:0;border-radius:22px;background:#ff5c39;color:white;font:600 15px system-ui;white-space:nowrap'
      soundButton.onclick = async () => {
        if (!active || !unlock || inAd || inAdNow(playerEl()) || !watched) return
        const video = watched
        try {
          video.muted = false
          if (!video.volume) video.volume = 1
          await video.play()
          if (watched === video && !video.muted && active && !inAd) say('sound-on')
        } catch { soundButton.textContent = 'Réessayer le son' }
      }
    }
    if (!soundButton.isConnected) document.body.append(soundButton)
  }
  function mediaSession(d) {
    active = !!d.active
    clip = active && !!d.clip
    unlock = active && !!d.unlock
    updateSoundButton()
    updatePip()
    if (active) requestPlayback()
    const session = navigator.mediaSession
    if (!session) return
    try {
      session.metadata = active ? new MediaMetadata({ title: d.title, artist: d.artist }) : null
    } catch {}
    for (const action of ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto']) {
      try {
        session.setActionHandler(action, active ? (e) => say('media', { action, time: e.seekTime }) : null)
      } catch {}
    }
  }

  // Safari exige un toucher dans la fenêtre qui possède la vidéo pour le mode PiP.
  let pip
  function updatePip() {
    const v = watched
    const standard = document.pictureInPictureEnabled && v?.requestPictureInPicture
    let safari = false
    try { safari = v?.webkitSupportsPresentationMode?.('picture-in-picture') } catch {}
    if (!clip || !v || inAd || (!standard && !safari)) { pip?.remove(); return }
    if (!pip) {
      pip = document.createElement('button')
      pip.textContent = 'Mini-lecteur'
      pip.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483647;padding:10px 14px;border:0;border-radius:22px;background:#111e;color:white;font:600 14px system-ui'
      pip.onclick = async () => {
        if (!active || inAd || !watched) return
        try {
          if (document.pictureInPictureEnabled && watched.requestPictureInPicture) await watched.requestPictureInPicture()
          else watched.webkitSetPresentationMode('picture-in-picture')
        } catch { say('pip-error') }
      }
    }
    if (!pip.isConnected) document.body.append(pip)
  }

  // Réglages. Boum peut les changer pendant les tests (message « cfg »).
  // margin : on s'arrête un peu avant la fin de la partie chargée (secondes).
  // far : pub très longue → on saute d'un coup jusqu'à « far » secondes de la fin (0 = jamais).
  // rate : vitesse pendant la pub (0 = on n'y touche pas). jump : avancer la pub.
  // skip : cliquer « Ignorer » (sans effet aujourd'hui, gardé pour les tests). diag : journal détaillé.
  const cfg = { margin: 0.25, far: 20, rate: mobile ? 12 : 0, jump: true, skip: false, diag: false }

  addEventListener('message', (e) => {
    const d = e.data
    if (e.origin !== boum || e.source !== window.parent || !d || typeof d !== 'object' || d.source !== 'boum') return
    if (d.type === 'cfg' && d.cfg && typeof d.cfg === 'object') {
      for (const k of Object.keys(cfg)) if (k in d.cfg) cfg[k] = d.cfg[k]
      say('cfg', { cfg: { ...cfg } })
    } else if (mobile && d.type === 'session') {
      mediaSession(d)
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
  let originalRate = null
  let watched = null
  let skipAt = 0
  let skipSaid = false
  let adKey = ''
  let farDone = false
  let lastT = -1
  let movedAt = 0
  let stuckSaid = false

  // L'iframe peut décider de se mettre en pause quand l'onglet passe en
  // arrière-plan. Ne traiter que le morceau audible, jamais la page Boum,
  // ni une pause demandée. Le navigateur garde la main sur le média.
  if (mobile) document.addEventListener('visibilitychange', (event) => {
    if (active && document.hidden && !inAd && watched && !watched.paused && !watched.muted) {
      event.stopImmediatePropagation()
    }
  }, true)

  function normalSpeed(v) {
    if (originalRate == null) return
    try { if (v) v.playbackRate = originalRate } catch {}
    originalRate = null
  }

  function watch(v) {
    if (watched === v) return
    normalSpeed(watched)
    watched = v
    updateSoundButton()
    updatePip()
    if (mobile) v.playsInline = true
    if (mobile) v.addEventListener('progress', () => {
      if (watched === v && inAd && Date.now() - lastJump >= 90) tick()
    })
    for (const n of ['waiting', 'stalled', 'ended', 'seeking', 'seeked', 'emptied', 'loadedmetadata', 'playing', 'pause']) {
      v.addEventListener(n, () => {
        // Nouvelle source sans pub = le morceau : vitesse normale tout de suite.
        if (v === watched && !inAdNow(playerEl())) normalSpeed(v)
        if (n === 'loadedmetadata' && v === watched) updatePip()
        if (n === 'emptied') adKey = ''
        if (cfg.diag) say('ev', { n, t: +v.currentTime.toFixed(2), d: +(v.duration || 0).toFixed(2), rs: v.readyState })
      })
    }
  }

  function tick() {
    const p = playerEl()
    const v = p?.querySelector('video.html5-main-video') || p?.querySelector('video')
    if (v) watch(v)
    const now = Date.now()
    if (!inAdNow(p)) {
      if (inAd) {
        inAd = false
        clearInterval(timer)
        timer = null
        adKey = ''
        normalSpeed(watched)
        updateSoundButton()
        updatePip()
        say('end', { ms: now - adStart, jumps })
      }
      return
    }
    if (!inAd) {
      inAd = true
      adStart = now
      jumps = 0
      updateSoundButton()
      updatePip()
      say('start')
      timer = setInterval(tick, mobile ? 110 : 160)
    }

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
    const all = cfg.skip || cfg.diag ? [...p.querySelectorAll(SKIP)] : []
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
    if (cfg.rate && v.playbackRate !== cfg.rate) {
      if (originalRate == null) originalRate = v.playbackRate
      try { v.playbackRate = cfg.rate } catch {
        // Certains navigateurs refusent les vitesses élevées.
        if (mobile) {
          cfg.rate = cfg.rate > 8 ? 8 : cfg.rate > 4 ? 4 : 0
          if (cfg.rate) try { v.playbackRate = cfg.rate } catch {}
        }
      }
    }
    const end = Math.min(v.duration, loadedEnd(v))
    // Pub très longue (certaines durent 20 min) : un seul grand saut près de la fin, puis petits sauts.
    if (cfg.jump && cfg.far > 0 && !farDone && v.currentTime > 0.2 && v.duration - end > cfg.far + 15) {
      farDone = true
      lastJump = now
      jumps++
      try { v.currentTime = v.duration - cfg.far } catch { return }
      say('far', { d: Math.round(v.duration), to: +(v.duration - cfg.far).toFixed(1) })
      return
    }
    const target = end - cfg.margin
    if (cfg.jump && target > v.currentTime + 0.5 && now - lastJump > (mobile ? 85 : 150)) {
      lastJump = now
      jumps++
      try { v.currentTime = target } catch { return }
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

  // Aucun balayage périodique hors pub. Le lecteur signale une pub par sa
  // classe CSS. Un chargement de média permet de retrouver un lecteur remplacé.
  let timer = null
  let player = null
  const observer = new MutationObserver(tick)
  function attach() {
    const p = playerEl()
    if (p !== player) {
      observer.disconnect()
      player = p
      if (p) observer.observe(p, { attributes: true, attributeFilter: ['class'] })
    }
    tick()
  }
  const start = () => {
    say('hello', { ver: VER })
    document.addEventListener('loadstart', attach, true)
    document.addEventListener('loadedmetadata', attach, true)
    attach()
    if (!player) {
      const initial = new MutationObserver(() => {
        if (playerEl()) { initial.disconnect(); attach() }
      })
      initial.observe(document.documentElement, { childList: true, subtree: true })
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
