import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { chromium, firefox, webkit } from 'playwright'

const server = await createServer({ server: { host: '127.0.0.1', port: 5173, strictPort: true, hmr: false } })
const engine = process.env.BROWSER || 'chromium'
const ios = engine === 'webkit'
const origin = 'http://localhost:5173'
let browser
before(async () => {
  await server.listen()
  browser = await ({ chromium, firefox, webkit })[engine].launch({
    executablePath: engine === 'chromium' ? process.env.CHROMIUM_PATH : undefined
  })
})
after(async () => { await browser?.close(); await server.close() })

// Vraie iframe d'une autre origine, contenu local. Aucune clé, aucun compte ni réseau externe.
const script = readFileSync('public/boum.user.js', 'utf8')
const embed = `<html><body><div class="html5-video-player"><video></video></div>
  <script>
    const v = document.querySelector('video')
    window.pip = false
    v.webkitSupportsPresentationMode = () => true
    v.webkitSetPresentationMode = () => { window.pip = true }
    v.requestPictureInPicture = async () => { window.pip = true }
    Object.defineProperties(v, {
      duration: { value: 40 },
      buffered: { value: { length: 1, start: () => 0, end: () => 40 } }
    })
    window.actions = {}
    Object.defineProperty(navigator, 'mediaSession', { value: {
      setActionHandler: (name, fn) => actions[name] = fn
    } })
  </script><script>${script}</script></body></html>`

async function setup(t) {
  const page = await browser.newPage({
    userAgent: ios ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
      : 'Mozilla/5.0 (Android 14; Mobile) Gecko/123.0 Firefox/123.0',
    viewport: { width: 390, height: 844 }, hasTouch: true
  })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  page.setDefaultTimeout(12000)
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) {
      if (url.pathname === '/test') return route.fulfill({ contentType: 'text/html', body: '<button>Lecture</button>' })
      return route.continue()
    }
    if (url.host === 'www.youtube.com') return route.fulfill({ contentType: 'text/html', body: embed })
    return route.abort()
  })
  await page.goto(origin + '/test')
  await page.evaluate(async () => {
    window.store = await import('/src/lib/store.js')
    window.p = await import('/src/lib/player.js')
    window.yt = await import('/src/lib/youtube.js')
    store.settings.value = { ...store.settings.value, ytKey: 'fixture', autoplay: false, skipIntros: false }
    window.events = []
    window.peak = 0
    yt.ytReady.subscribe((r) => {
      peak = Math.max(peak, Object.values(r).filter((state) => ['loading', 'ad'].includes(state)).length)
    })
    window.YT = { Player: class {
      constructor(id, opts) {
        this.events = opts.events
        this.frame = document.createElement('iframe')
        this.frame.src = 'https://www.youtube.com/embed/' + id
        document.getElementById(id).replaceWith(this.frame)
        this.frame.onload = () => opts.events.onReady()
      }
      getIframe() { return this.frame }
      loadVideoById({ videoId }) { this.id = videoId; this.t = 0; events.push(videoId); this.playVideo() }
      state(n) { this.st = n; this.events.onStateChange({ data: n }) }
      playVideo() { this.state(1) }
      pauseVideo() { this.state(2) }
      stopVideo() { this.state(-1) }
      seekTo(n) { this.t = n }
      getCurrentTime() { if (this.st === 1) this.t += 0.4; return this.t }
      getDuration() { return 200 }
      getPlayerState() { return this.st }
      getVideoData() { return { video_id: this.id } }
      mute() { this.muted = true }
      unMute() { this.muted = false }
      setVolume() {}
    } }
    window.active = () => __boumYt.slots[__boumYt.cur()].player
    window.list = Array.from({ length: 9 }, (_, i) => ({
      id: 'dz:' + i, src: 'deezer', yt: 'video' + i, ytv: 2, artist: 'Boum', title: 'Titre ' + i, duration: 200
    }))
    // Extrait WAV local de 10 s, lu par le véritable élément audio.
    const wav = new Uint8Array(80044)
    const view = new DataView(wav.buffer)
    const str = (at, s) => wav.set(new TextEncoder().encode(s), at)
    str(0, 'RIFF'); str(8, 'WAVEfmt '); str(36, 'data')
    for (const [at, n] of [[4, 80036], [16, 16], [20, 65537], [24, 8000], [28, 8000], [32, 524289], [40, 80000]]) view.setUint32(at, n, true)
    wav.fill(128, 44)
    window.preview = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }))
    list.forEach((track) => { track.preview = preview })
    document.querySelector('button').onclick = () => p.playList(list)
  })
  return page
}

test('Cinq suivants, deux chargements, quatre sauts sans nouvelle vidéo ni extrait', async (t) => {
  const page = await setup(t)
  assert.equal(await page.evaluate(() => p.prepCount()), 5)
  await page.evaluate(() => {
    window.prepared = {}
    document.querySelector('button').addEventListener('click', () => { window.began = performance.now() }, true)
    yt.ytReady.subscribe((states) => {
      for (const [id, state] of Object.entries(states)) {
        if (state === 'ready') prepared[id] ??= Math.round(performance.now() - began)
      }
    })
  })
  await page.click('button')
  await page.waitForFunction(() => p.readyAhead.value === 5)
  assert.deepEqual(await page.evaluate(() => [peak, events.length, __boumYt.slots.length]), [2, 6, 6])
  t.diagnostic('Depuis le clic (ms, lecteur simulé) ' + JSON.stringify(await page.evaluate(() => prepared)))
  const skips = []
  for (let i = 1; i <= 4; i++) {
    const result = await page.evaluate(async () => {
      await p.next()
      return [active().id, active().muted, __boum.cover(), p.waiting.value, events.length]
    })
    assert.deepEqual(result, ['video' + i, false, false, false, 6])
    skips.push(await page.evaluate(() => Math.round(p.lastStart.value.full)))
  }
  t.diagnostic('Bascule vers les lecteurs déjà prêts (ms) ' + skips.join(', '))
  await page.evaluate(() => p.setPrepCount(0))
  await page.waitForFunction(() => Object.keys(yt.ytReady.value).length === 0)
})

test('Pub de 40 s, extrait immédiat, retour au titre puis pause depuis l’iframe', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => {
    p.setPrepCount(0)
    store.settings.value = { ...store.settings.value, ytVideo: true }
    window.__boumAdHold = true
  })
  await page.click('button')
  await page.waitForFunction(() => yt.ytExtVer.value && __boum.cover() && !__boum.audio.paused && active()?.id)
  const frame = page.frames().find((f) => f.url().includes('/embed/'))
  await frame.evaluate(() => v.parentElement.classList.add('ad-showing'))
  await frame.waitForFunction(() => v.currentTime > 39, null, { timeout: 5000 })
  await page.waitForFunction(() => yt.ytAd.value)
  assert.equal(await frame.evaluate(() => v.playbackRate), 8)
  await frame.evaluate(() => v.parentElement.classList.remove('ad-showing'))
  await page.evaluate(() => { window.__boumAdHold = false })
  await page.waitForFunction(() => !__boum.cover() && !active().muted && __boum.audio.paused)
  assert.equal(await frame.evaluate(() => v.playbackRate), 1)
  const { preview, full } = await page.evaluate(() => p.lastStart.value)
  t.diagnostic(`Extrait WAV local en ${Math.round(preview)} ms, morceau simulé en ${Math.round(full)} ms`)
  assert.ok(preview != null && preview < full && full < 5000)
  await frame.evaluate(() => document.querySelector('button').click())
  assert.equal(await frame.evaluate(() => window.pip), true)
  await frame.evaluate(() => actions.pause({}))
  await page.waitForFunction(() => !p.playing.value)
  assert.deepEqual(await page.evaluate(() => events), ['video0'])
})

test('Sans vidéo, l’extrait reste en lecture. Un fichier importé passe en priorité.', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => { list = [{ ...list[0], yt: '-' }] })
  await page.click('button')
  await page.waitForFunction(() => p.mode.value === 'preview' && __boum.audio.currentTime > 0)
  await page.evaluate(async () => {
    await store.saveBlob(list[0].id, await (await fetch(preview)).blob())
    p.replay()
  })
  await page.waitForFunction(() => p.mode.value === 'file' && !__boum.audio.paused)
  assert.deepEqual(await page.evaluate(() => events), [])
})

test('Un extrait Deezer reçu après un changement de titre ne reprend pas la main', async (t) => {
  const page = await setup(t)
  let respond
  const requested = new Promise((resolve) => {
    page.route('https://api.deezer.com/**', (route) => {
      const callback = new URL(route.request().url()).searchParams.get('callback')
      respond = () => route.fulfill({
        contentType: 'application/javascript', body: `${callback}({preview: 'https://example.invalid/retard.mp3'})`
      })
      resolve()
    })
  })
  await page.evaluate(() => {
    p.setPrepCount(0)
    window.__boumAdHold = true
    list[0].preview = ''
  })
  await page.click('button')
  await requested
  await page.evaluate(() => p.next())
  await page.waitForFunction(() => active()?.id === 'video1' && !__boum.audio.paused)
  await respond()
  await page.waitForFunction(() => !document.querySelector('script[src*="api.deezer.com"]'))
  assert.equal(await page.evaluate(() => __boum.audio.src === preview && p.current.value.id === 'dz:1'), true)
})

test('Un site étranger ne peut pas activer le script', async (t) => {
  const page = await setup(t)
  await page.route('http://localhost:51730/**', (route) => route.fulfill({
    contentType: 'text/html', body: '<iframe src="https://www.youtube.com/embed/test"></iframe>'
  }))
  await page.goto('http://localhost:51730/test')
  const frame = page.frames().find((f) => f.url().includes('/embed/'))
  assert.equal(await frame.evaluate(() => document.documentElement.hasAttribute('data-boum-pubs')), false)
})
