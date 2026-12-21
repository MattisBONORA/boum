// Un bloc d’avance (~2,7 ms à 48 kHz). Le même gain est appliqué aux
// deux canaux pour conserver l’image stéréo, sans écrêter les échantillons.
class PeakLimiter extends AudioWorkletProcessor {
  constructor() {
    super()
    this.previous = null
    this.gain = this.limit = 1
  }

  process([input], [output]) {
    const n = output[0].length
    if (!this.previous || this.previous[0].length !== n) {
      this.previous = output.map(() => new Float32Array(n))
    }
    let peak = 0
    for (const channel of input) {
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(channel[i]))
    }
    const limit = peak > 0.89 ? 0.89 / peak : 1
    // Le début et la fin de la rampe respectent le plafond du bloc diffusé.
    const release = 1 - (1 - this.gain) * Math.exp(-n / (sampleRate * 0.13))
    const target = Math.min(this.limit, limit, release)
    const step = (target - this.gain) / n
    for (let c = 0; c < output.length; c++) {
      const delayed = this.previous[c]
      const source = input[c] || input[0]
      const out = output[c]
      for (let i = 0; i < n; i++) {
        out[i] = delayed[i] * (this.gain + (i + 1) * step)
        delayed[i] = source ? source[i] : 0
      }
    }
    this.limit = limit
    this.gain = target
    return true
  }
}
registerProcessor('boum-peak', PeakLimiter)
