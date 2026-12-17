<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'
import { Glass } from '../../vendor/amazing-glass/glass'
import { supportsRefraction } from '../../vendor/amazing-glass/filter'
import '../../vendor/amazing-glass/upstream-glass.css'

const props = defineProps<{ enabled: boolean; isDark: boolean }>()
const surface = useTemplateRef<HTMLSpanElement>('surface')
let glass: Glass | undefined

watch([surface, () => props.enabled], ([el, enabled], _, onCleanup) => {
  if (!el || !enabled || !supportsRefraction) return
  // The existing amazing-glass clear preset supplies the optics. Restrict
  // blur, bevel width and depth for this small desktop navigation capsule.
  const lens = new Glass(el, {
    variant: 'clear',
    tone: props.isDark ? 'dark' : 'light',
    params: { blur: 3.5, maxBezel: 11, depth: 0.8, rim: 0.24, rimWidth: 0.7 },
  })
  glass = lens
  onCleanup(() => {
    lens.destroy()
    glass = undefined
  })
}, { flush: 'post' })

watch(() => props.isDark, (dark) => glass?.setTone(dark ? 'dark' : 'light'))
</script>

<template>
  <span
    ref="surface"
    aria-hidden="true"
    class="workspace-nav-lens"
    :data-refractive="enabled && supportsRefraction ? 'true' : undefined"
  />
</template>
