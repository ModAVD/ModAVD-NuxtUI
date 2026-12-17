<script setup lang="ts">
import brandIcon from '../../../../web/assets/icon-48.png'
import type { ActiveView, ModAVDStore, SurfaceMaterial } from '../../data/store'
import { onTitlebarDblClick, startWindowDrag } from '../../utils/windowHost'
import LiquidLens from './LiquidLens.vue'
import WindowControls from './WindowControls.vue'

defineProps<{
  store: ModAVDStore
  activeView: ActiveView
  isDark: boolean
  material: SurfaceMaterial
}>()

const emit = defineEmits<{
  'navigate': [view: ActiveView]
  'open-settings': []
  'open-create': []
  'toggle-theme': []
}>()

const pages = [
  { id: 'instances', label: '实例工作台', icon: 'i-lucide-layout-grid' },
  { id: 'diagnostics', label: '问题反馈', icon: 'i-lucide-life-buoy' },
  { id: 'activity', label: '活动日志', icon: 'i-lucide-activity' },
] as const
</script>

<template>
  <header
    class="workspace-header pointer-events-none sticky top-0 z-20 select-none"
  >
    <div class="workspace-titlebar-surface pointer-events-auto">
      <div
        data-workspace-titlebar
        class="mx-auto flex min-h-12 max-w-7xl items-center justify-between gap-2 px-4 sm:px-6"
        @mousedown="startWindowDrag"
        @dblclick="onTitlebarDblClick"
      >
        <div class="flex min-w-0 items-center gap-2">
          <button
            type="button"
            title="在浏览器里打开 GitHub 页"
            class="group inline-flex shrink-0 items-center gap-2 rounded-md py-1 text-sm font-semibold text-(--ui-text-highlighted) hover:text-(--ui-primary)"
            @click="store.openHomepage"
          >
            <img :src="brandIcon" alt="" class="size-6 rounded-lg" />
            <span>ModAVD</span>
          </button>
          <UBadge
            v-if="store.state.version"
            color="neutral"
            variant="subtle"
            size="xs"
            class="hidden shrink-0 font-mono sm:inline-flex"
            :title="store.state.buildId ? `模拟器构建 ${store.state.buildId}` : 'ModAVD 版本'"
          >v{{ store.state.version }}</UBadge>
          <button
            type="button"
            class="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-(--ui-text-muted) hover:bg-(--ui-bg-muted) hover:text-(--ui-text-highlighted)"
            :title="store.state.root || '打开根目录'"
            aria-label="打开根目录"
            :disabled="!store.state.root"
            @click="store.openRootFolder"
          >
            <UIcon name="i-lucide-folder-open" class="size-4 shrink-0" />
            <span class="max-w-64 truncate font-mono max-sm:sr-only">{{ store.state.root }}</span>
          </button>
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <UButton
            color="neutral" variant="ghost" size="sm" square
            :icon="isDark ? 'i-lucide-sun' : 'i-lucide-moon'"
            :title="isDark ? '切换浅色模式' : '切换深色模式'"
            :aria-label="isDark ? '切换浅色模式' : '切换深色模式'"
            @click="emit('toggle-theme')"
          />
          <UButton
            color="neutral" variant="ghost" size="sm" square icon="i-lucide-settings"
            :title="store.state.managerSettings.hasUpdate ? '设置（有新版本）' : '设置'"
            :aria-label="store.state.managerSettings.hasUpdate ? '设置（有新版本）' : '设置'"
            class="relative"
            @click="emit('open-settings')"
          >
            <span v-if="store.state.managerSettings.hasUpdate" class="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-rose-500" />
          </UButton>
          <WindowControls />
        </div>
      </div>
    </div>

    <div class="mx-auto max-w-7xl px-4 py-2 sm:px-6">
      <div class="workspace-nav-shell pointer-events-auto">
        <LiquidLens :enabled="material === 'glass'" :is-dark="isDark" />
        <nav aria-label="工作区导航" class="workspace-nav-content">
          <button
            v-for="page in pages"
            :key="page.id"
            type="button"
            :aria-current="activeView === page.id ? 'page' : undefined"
            class="workspace-tab inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-xs font-medium sm:gap-2 sm:px-3 sm:text-sm"
            @click="emit('navigate', page.id)"
          >
            <UIcon :name="page.icon" class="size-4 shrink-0" />
            {{ page.label }}
            <UBadge
              v-if="page.id === 'diagnostics' && store.stats.value.blockingFailedCount"
              color="error" variant="subtle" size="xs" title="有必需环境检查项未通过"
            >{{ store.stats.value.blockingFailedCount }}</UBadge>
            <UBadge
              v-if="page.id === 'activity' && store.stats.value.runningJobs"
              color="info" variant="subtle" size="xs" title="后台任务进行中"
            >{{ store.stats.value.runningJobs }}</UBadge>
          </button>
          <UButton
            v-if="activeView === 'instances'"
            class="workspace-create shrink-0"
            size="sm" color="primary" variant="soft" icon="i-lucide-plus"
            aria-label="新建实例" title="新建实例"
            @click="emit('open-create')"
          >
            <span class="hidden sm:inline">新建实例</span>
          </UButton>
        </nav>
      </div>
    </div>
  </header>
</template>
