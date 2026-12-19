import { signal } from '@preact/signals'

export const toasts = signal([])
let n = 0

export function toast(msg, opts = {}) {
  const id = ++n
  toasts.value = [{ id, msg, icon: opts.icon }] // une seule à la fois : la nouvelle remplace l’ancienne
  setTimeout(() => { toasts.value = toasts.value.filter((t) => t.id !== id) }, opts.ms || 2600)
}
