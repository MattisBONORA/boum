import { signal } from '@preact/signals'

export const toasts = signal([])
let n = 0

export function toast(msg, opts = {}) {
  const id = ++n
  toasts.value = [...toasts.value.slice(-2), { id, msg, icon: opts.icon }]
  setTimeout(() => { toasts.value = toasts.value.filter((t) => t.id !== id) }, opts.ms || 2600)
}
