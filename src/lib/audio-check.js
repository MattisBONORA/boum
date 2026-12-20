// WAV mono local. Deux notes douces pour le diagnostic ou un échantillon
// silencieux de 60 ms qui ouvre le lecteur iOS pendant le geste utilisateur.
export function makeTone(audible) {
  const hz = 16000
  const n = audible ? hz : 960
  const data = new Uint8Array(n + 44)
  const view = new DataView(data.buffer)
  const tag = (i, text) => data.set(new TextEncoder().encode(text), i)
  tag(0, 'RIFF')
  tag(8, 'WAVEfmt ')
  tag(36, 'data')
  for (const [at, v] of [[4, n + 36], [16, 16], [24, hz], [28, hz], [40, n]]) view.setUint32(at, v, true)
  for (const [at, v] of [[20, 1], [22, 1], [32, 1], [34, 8]]) view.setUint16(at, v, true)
  data.fill(128, 44)
  if (audible) {
    for (let i = 0; i < n; i++) {
      const t = (i % (hz / 2)) / hz
      const gain = Math.max(0, Math.min(1, t * 50, (0.42 - t) * 10))
      data[i + 44] += Math.round(25 * gain * Math.sin(2 * Math.PI * (i < n / 2 ? 440 : 660) * t))
    }
  }
  return new Blob([data], { type: 'audio/wav' })
}
