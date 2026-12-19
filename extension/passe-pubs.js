// Boum · passe-pubs
// Tourne uniquement dans le lecteur YouTube intégré à Boum (sur tout autre site, ne fait rien).
// Pendant une pub : clique sur « Ignorer » dès qu'il apparaît, sinon avance la pub jusqu'à sa fin.
// Prévient Boum de sa présence et de ce qu'elle fait (pour l'écran Réglages et le journal).
;(() => {
  if (window.top === window) return
  const BOUM = ['https://mattisbonora.github.io', 'http://localhost:5173']
  const parent = (location.ancestorOrigins && location.ancestorOrigins[0]) || document.referrer || ''
  const boum = BOUM.find((o) => parent.startsWith(o))
  if (!boum) return

  const say = (type, extra) => {
    try { window.parent.postMessage({ source: 'boum-pubs', v: 1, type, ...extra }, boum) } catch {}
  }

  const SKIP = [
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-ad-skip-button-slot button',
    'button[id^="skip-button"]'
  ].join(',')

  let jumps = 0
  let sped = false
  let lastJump = 0

  function tick() {
    const player = document.querySelector('.html5-video-player')
    if (!player) return
    const video = player.querySelector('video')
    const ad = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')
    if (!ad) {
      // Fin de la pub : on remet la vitesse normale si on l'avait changée.
      if (sped && video) video.playbackRate = 1
      sped = false
      jumps = 0
      return
    }
    // 1) Bouton « Ignorer » affiché : on clique dessus.
    const btn = document.querySelector(SKIP)
    if (btn && btn.offsetParent !== null) {
      btn.click()
      say('skip')
    }
    // 2) Pub qu'on ne peut pas ignorer : on l'avance jusqu'au bout.
    if (video && isFinite(video.duration) && video.duration > 0 && Date.now() - lastJump > 600) {
      if (video.currentTime < video.duration - 0.3 && jumps < 6) {
        lastJump = Date.now()
        jumps++
        video.currentTime = Math.max(0, video.duration - 0.1)
        say('jump', { d: Math.round(video.duration) })
      } else if (!sped && jumps >= 6) {
        // YouTube refuse le saut : on accélère au maximum à la place.
        video.playbackRate = 16
        sped = true
        say('speed')
      }
    }
  }

  const start = () => {
    say('hello')
    setInterval(tick, 250)
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
