<script setup lang="ts">
import { computed } from 'vue'
import type { ModAVDStore } from '../../data/store'

const props = defineProps<{ store: ModAVDStore }>()
const items = computed(() => {
  const { state, stats: { value: stats } } = props.store
  return [
    { label: '运行中 / 总计', value: `${stats.online} / ${stats.total}`, hint: stats.starting ? `${stats.starting} 台开机中` : '', icon: 'i-lucide-monitor-play' },
    { label: '活跃内存', value: `${stats.activeMemGb} GB`, hint: state.vulkanSummary, icon: 'i-lucide-memory-stick' },
    { label: '宿主可用空间', value: state.hostFreeGb === null ? '暂无数据' : `${state.hostFreeGb.toFixed(1)} GB`, hint: stats.lowDiskCount ? `${stats.lowDiskCount} 台实例数据盘余量偏低` : state.diskCheckSummary, icon: 'i-lucide-hard-drive' },
    { label: '后台任务', value: `${stats.runningJobs} 项进行中`, hint: [stats.failedJobs ? `${stats.failedJobs} 项失败` : '', stats.proxyErrorCount ? `${stats.proxyErrorCount} 项代理告警` : ''].filter(Boolean).join(' · '), icon: 'i-lucide-activity' },
  ]
})
</script>

<template>
  <dl
    v-if="store.state.loaded && !store.state.loadError"
    aria-label="工作区概况"
    class="workspace-metrics grid grid-cols-2 overflow-hidden rounded-xl border border-(--ui-border-muted) text-xs min-[900px]:grid-cols-4"
  >
    <div v-for="item in items" :key="item.label" class="workspace-metric flex min-w-0 items-center gap-2 px-3 py-2" :title="item.hint || undefined">
      <dt class="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap leading-5 text-(--ui-text-muted)">
        <UIcon :name="item.icon" class="size-3.5 shrink-0" />
        {{ item.label }}
      </dt>
      <dd class="min-w-0 truncate leading-5 font-semibold tabular-nums text-(--ui-text-highlighted)">
        {{ item.value }}
      </dd>
    </div>
  </dl>
</template>
