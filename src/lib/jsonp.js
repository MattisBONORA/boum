let n = 0

// Deezer n'autorise pas les appels directs depuis un navigateur (CORS), mais accepte le JSONP.
export function jsonp(url, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const cb = `__boum_jsonp_${Date.now().toString(36)}_${n++}`
    const s = document.createElement('script')
    let done = false
    const cleanup = () => {
      done = true
      delete window[cb]
      s.remove()
      clearTimeout(timer)
    }
    window[cb] = (data) => { cleanup(); resolve(data) }
    s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb
    s.onerror = () => { if (!done) { cleanup(); reject(new Error('Réseau indisponible')) } }
    const timer = setTimeout(() => { if (!done) { cleanup(); reject(new Error('Délai dépassé')) } }, timeout)
    document.head.appendChild(s)
  })
}
