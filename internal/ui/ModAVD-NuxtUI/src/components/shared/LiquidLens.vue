<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { Glass } from '../../vendor/amazing-glass/glass'
import { supportsRefraction } from '../../vendor/amazing-glass/filter'
import '../../vendor/amazing-glass/upstream-glass.css'

const props = defineProps<{ enabled: boolean; isDark: boolean }>()
const surface = useTemplateRef<HTMLSpanElement>('surface')
const reducedTransparency = ref(false)
const useRefraction = computed(() => props.enabled && supportsRefraction && !reducedTransparency.value)
let query: MediaQueryList | undefined
let glass: Glass | undefined

function syncTransparency(): void {
  reducedTransparency.value = query?.matches ?? false
}

onMounted(() => {
  query = window.matchMedia('(prefers-reduced-transparency: reduce)')
  syncTransparency()
  query.addEventListener('change', syncTransparency)
})
onUnmounted(() => query?.removeEventListener('change', syncTransparency))

watch([surface, useRefraction], ([el, enabled], _, onCleanup) => {
  if (!el || !enabled) return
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
    :data-refractive="useRefraction ? 'true' : undefined"
  />
</template>
