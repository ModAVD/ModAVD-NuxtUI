<script setup lang="ts">
import { shallowRef, useTemplateRef, watch } from 'vue'

const props = defineProps<{ enabled: boolean }>()
const surface = useTemplateRef<HTMLSpanElement>('surface')
const field = shallowRef<{ href: string; width: number; height: number }>()
const displacementScale = 32

function buildField(width: number, height: number): string {
  // This is a displacement map, not a screenshot of the page. Bake a convex
  // capsule rim and let Chromium sample the live background once at composition.
  // Cap map resolution independently of screen DPI and never redraw on scroll.
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(256, width)
  canvas.height = Math.min(48, height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const pixels = ctx.createImageData(canvas.width, canvas.height)
  const radius = Math.min(height, width) / 2
  const rim = Math.min(radius * 0.68, 15)
  for (let row = 0; row < canvas.height; row++) {
    const y = (row + 0.5) * height / canvas.height
    for (let col = 0; col < canvas.width; col++) {
      const x = (col + 0.5) * width / canvas.width
      const nx = x - Math.min(Math.max(x, radius), width - radius)
      const ny = y - height / 2
      const length = Math.hypot(nx, ny)
      const depth = radius - length
      const strength = length && depth >= 0 && depth < rim ? 0.44 * (1 - depth / rim) ** 1.65 : 0
      const i = (row * canvas.width + col) * 4
      pixels.data[i] = Math.round(255 * (0.5 - strength * (length ? nx / length : 0)))
      pixels.data[i + 1] = Math.round(255 * (0.5 - strength * (length ? ny / length : 0)))
      pixels.data[i + 2] = 128
      pixels.data[i + 3] = 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
  return canvas.toDataURL('image/png')
}

watch([surface, () => props.enabled], ([el, enabled], _, onCleanup) => {
  field.value = undefined
  if (!el || !enabled || !/\b(?:HeadlessChrome|Chrome|Chromium)\//.test(navigator.userAgent)
    || !CSS.supports('backdrop-filter', 'url("#modavd-workspace-lens")')) return

  function update(): void {
    if (!el) return
    const { width: w, height: h } = el.getBoundingClientRect()
    const width = Math.round(w)
    const height = Math.round(h)
    if (width < 1 || height < 1 || (field.value?.width === width && field.value.height === height)) return
    const href = buildField(width, height)
    if (href) field.value = { href, width, height }
  }
  update()
  if (typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(update)
  observer.observe(el)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
</script>

<template>
  <svg v-if="field" class="pointer-events-none absolute size-0" aria-hidden="true">
    <defs>
      <filter id="modavd-workspace-lens" x="0" y="0" :width="field.width" :height="field.height"
        filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
        <feImage :href="field.href" x="0" y="0" :width="field.width" :height="field.height"
          preserveAspectRatio="none" result="rim" />
        <feDisplacementMap in="SourceGraphic" in2="rim" :scale="displacementScale"
          xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
  </svg>
  <span ref="surface" aria-hidden="true" class="workspace-nav-lens" :data-refractive="field ? 'true' : undefined" />
</template>
