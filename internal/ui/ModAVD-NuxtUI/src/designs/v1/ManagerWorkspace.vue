<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { computed, ref, watch } from 'vue'
import type { FeatureAction, FeatureKind } from '../../components/shared/InstanceFeatureModal.vue'
import OptionalComponentsList from '../../components/shared/OptionalComponentsList.vue'
import ScreenPreview from '../../components/shared/ScreenPreview.vue'
import WorkspaceSummary from '../../components/shared/WorkspaceSummary.vue'
import type { ActiveView, DiagnosticItem, Instance, InstanceStatus, ModAVDStore } from '../../data/store'

type BadgeColor = 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'error' | 'neutral'

const props = withDefaults(defineProps<{
  store: ModAVDStore
  activeView?: ActiveView
}>(), {
  activeView: 'instances',
})

const emit = defineEmits<{
  'update:activeView': [view: ActiveView]
  'open-create': []
  'open-settings': [inst: Instance]
  'open-components-fetch': [playStore?: boolean]
  'open-collect': [preselect: number | null]
  'open-feature': [inst: Instance, feature: FeatureKind, action: FeatureAction]
  'open-ksu-modules': [inst: Instance]
  'open-viewer': [inst: Instance]
}>()

const {
  state, stats, filteredInstances, selectedInstance, flashNotice, setViewMode,
  refreshCheck, canStopInstance, togglePower, openCollectFolder, copyReportConfig, compactDisk, copyGsfId, formatUptime,
} = props.store

const copiedIndex = ref(-1)
// #368: collapsible check items (default collapsed when all checks pass, expanded if any check fails)
const checksExpanded = ref(false)
watch(
  () => [state.checkLoaded, stats.value.allChecksPass, stats.value.totalChecks] as const,
  ([loaded, allPass, total]) => {
    if (loaded && total > 0) checksExpanded.value = !allPass
  },
  { immediate: true },
)

const checkSummary = computed<{ title: string; sub: string; badge: string; color: BadgeColor; icon: string }>(() => {
  if (!state.checkLoaded) {
    return {
      title: '正在检查这台电脑的运行环境…',
      sub: '正在探测硬件虚拟化、显卡 Vulkan 与磁盘空间',
      badge: '检查中',
      color: 'info',
      icon: 'i-lucide-loader-2',
    }
  }
  if (state.checkError) {
    return {
      title: '未能刷新电脑检查',
      sub: state.diagnostics.length ? `下方为上一次结果。原因：${state.checkError}` : state.checkError,
      badge: state.diagnostics.length ? '结果已过期' : '检查失败',
      color: 'warning',
      icon: 'i-lucide-alert-circle',
    }
  }
  if (stats.value.totalChecks === 0) {
    return {
      title: '暂未获取到电脑检查结果',
      sub: '点击右侧「重新检查」拉取最新环境报告',
      badge: '暂无数据',
      color: 'neutral',
      icon: 'i-lucide-alert-circle',
    }
  }
  if (stats.value.allChecksPass && !stats.value.bootBlocked) {
    return {
      title: `这台电脑可以开机，${stats.value.totalChecks} 项检查全部通过`,
      sub: '全部通过时默认收起，点击可查看每项检查明细',
      badge: `${stats.value.passedChecks} / ${stats.value.totalChecks} 通过`,
      color: 'success',
      icon: 'i-lucide-shield-check',
    }
  }
  const issues = stats.value.totalChecks - stats.value.passedChecks
  return {
    title: issues ? `发现 ${issues} 项环境检查未通过或待确认` : '管理器报告暂不能开机',
    sub: '请按下方提示排查，修复后点击「重新检查」',
    badge: `${stats.value.passedChecks} / ${stats.value.totalChecks} 通过`,
    color: 'warning',
    icon: 'i-lucide-shield-alert',
  }
})

const sseMeta = computed<{ label: string; color: BadgeColor }>(() => {
  if (state.sseConnected) return { label: 'SSE 已连接', color: 'success' }
  if (state.mockMode) return { label: '演示模式', color: 'info' }
  return { label: 'SSE 未连接', color: 'neutral' }
})

async function copyAdb(inst: Instance): Promise<void> {
  if (!inst.adb) return
  try {
    if (!navigator.clipboard) throw new Error('Clipboard unavailable')
    await navigator.clipboard.writeText(inst.adb)
  } catch {
    flashNotice(`无法复制，ADB 地址：${inst.adb}`)
    return
  }
  copiedIndex.value = inst.index
  flashNotice(`已复制 ${inst.adb}`)
  setTimeout(() => {
    if (copiedIndex.value === inst.index) copiedIndex.value = -1
  }, 1500)
}

function statusMeta(status: InstanceStatus, stopping = false, closingItself = false): { label: string; color: BadgeColor; dot: string } {
  if (stopping) return { label: closingItself ? '等待退出' : '关机中', color: 'warning', dot: 'bg-amber-500' }
  if (status === 'online') return { label: '运行中', color: 'success', dot: 'bg-emerald-500' }
  if (status === 'starting') return { label: '开机中', color: 'warning', dot: 'bg-amber-500' }
  if (status === 'creating') return { label: '新建中', color: 'warning', dot: 'bg-amber-500' }
  if (status === 'create_failed') return { label: '新建失败', color: 'error', dot: 'bg-rose-500' }
  return { label: '已关机', color: 'neutral', dot: 'bg-stone-400' }
}

function checkItemBadge(item: DiagnosticItem): { label: string; color: BadgeColor } {
  if (item.ok) return { label: '通过', color: 'success' }
  if (item.unknown) return { label: '待确认', color: 'neutral' }
  if (item.blocking) return { label: '未通过', color: 'error' }
  return { label: '提醒', color: 'warning' }
}

const coreComponents = computed(() =>
  state.components.filter((c) => c.id !== 'play-store' && c.id !== 'playstore' && c.id !== 'kernelsu'),
)

function onCardScreenActivate(inst: Instance): void {
  if (inst.stopping) return
  if (inst.status === 'online') {
    emit('open-viewer', inst)
    return
  }
  if (inst.status === 'offline') onPowerAction(inst)
}

function onPowerAction(inst: Instance): void {
  if (inst.status === 'offline' && stats.value.bootBlocked) {
    emit('update:activeView', 'diagnostics')
    return
  }
  void togglePower(inst)
}

function menuItems(inst: Instance): DropdownMenuItem[][] {
  const playStoreItems: DropdownMenuItem[] = inst.playStore
    ? [
        {
          label: '复制 GSF ID',
          icon: 'i-lucide-copy',
          disabled: inst.status !== 'online',
          onSelect: () => { void copyGsfId(inst) },
        },
        { label: '移除 Google Play 商店…', icon: 'i-lucide-x', onSelect: () => emit('open-feature', inst, 'playstore', 'uninstall') },
      ]
    : [
        { label: '补全 Google Play 商店…', icon: 'i-lucide-plus', onSelect: () => emit('open-feature', inst, 'playstore', 'install') },
        ...(inst.playStorePartial
          ? [{ label: '移除 Google Play 商店…', icon: 'i-lucide-x', onSelect: () => emit('open-feature', inst, 'playstore', 'uninstall') }]
          : []),
      ]
  const ksuItems: DropdownMenuItem[] = inst.kernelsu
    ? [
        { label: '导入 KernelSU 模块…', icon: 'i-lucide-download', onSelect: () => emit('open-ksu-modules', inst) },
        { label: '移除 KernelSU…', icon: 'i-lucide-x', onSelect: () => emit('open-feature', inst, 'ksu', 'uninstall') },
      ]
    : [
        { label: '启用 KernelSU（实验）…', icon: 'i-lucide-plus', onSelect: () => emit('open-feature', inst, 'ksu', 'install') },
        ...(inst.kernelsuPartial
          ? [{ label: '移除 KernelSU…', icon: 'i-lucide-x', onSelect: () => emit('open-feature', inst, 'ksu', 'uninstall') }]
          : []),
      ]
  const powerItems: DropdownMenuItem[] = [
    ...(canStopInstance(inst)
      ? [
          {
            label: '关机',
            icon: 'i-lucide-power',
            onSelect: () => { void togglePower(inst, false) },
          } satisfies DropdownMenuItem,
        ]
      : []),
    // An unresponsive guest can be force-stopped, but never interrupt an active stop job.
    ...(inst.stopping || inst.status === 'online' || inst.status === 'starting' ? [{
      label: '强制关机',
      description: '除非卡死，不建议用',
      title: '不等安卓关机，直接结束模拟器；关机后写的数据可能丢，下次开机可能多做一遍磁盘检查',
      icon: 'i-lucide-zap',
      color: 'error',
      disabled: !canStopInstance(inst, true),
      onSelect: () => { void togglePower(inst, true) },
    } satisfies DropdownMenuItem] : []),
  ]
  return [
    [
      // #369: gear icon for settings
      { label: '实例设置…', icon: 'i-lucide-settings', onSelect: () => emit('open-settings', inst) },
      // #432: replace disk-trim with offline-only disk-compact
      {
        label: '整理磁盘',
        icon: 'i-lucide-hard-drive',
        disabled: inst.status !== 'offline',
        onSelect: () => { void compactDisk(inst) },
      },
      // #316: Per-instance collect diagnostics shortcut
      { label: '收集问题信息…', icon: 'i-lucide-bug', onSelect: () => emit('open-collect', inst.index) },
    ],
    [...playStoreItems, ...ksuItems],
    powerItems,
  ]
}
</script>

<template>
  <div
    class="pb-6 text-(--ui-text)"
  >
    <main class="mx-auto max-w-7xl space-y-4 px-4 pt-4 sm:px-6">
      <!-- #381: Blocking environment check banner on main page -->
      <div
        v-if="state.checkLoaded && stats.bootBlocked && activeView === 'instances'"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
      >
        <div class="flex items-center gap-2.5">
          <UIcon name="i-lucide-shield-alert" class="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            <template v-if="stats.blockingFailedCount > 0">电脑检查有 <strong>{{ stats.blockingFailedCount }}</strong> 项必需条件未通过，暂无法正常开机。</template>
            <template v-else>管理器报告暂不能开机，请查看电脑检查。</template>
          </span>
        </div>
        <div class="flex items-center gap-2">
          <UButton
            v-if="stats.missingRequired > 0"
            size="xs"
            color="primary"
            icon="i-lucide-download"
            label="补全组件…"
            @click="emit('open-components-fetch')"
          />
          <UButton
            size="xs"
            color="neutral"
            variant="soft"
            label="查看电脑检查"
            @click="checksExpanded = true; emit('update:activeView', 'diagnostics')"
          />
        </div>
      </div>

      <!-- VIEW 1: INSTANCES WORKBENCH -->
      <template v-if="activeView === 'instances'">
        <div class="workspace-hero flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="workspace-eyebrow">实例管理</p>
            <h1 class="text-2xl font-bold tracking-tight text-(--ui-text-highlighted)">模拟器实例</h1>
            <p v-if="state.loaded && !state.loadError" class="mt-1 text-xs text-(--ui-text-muted)">显示 {{ filteredInstances.length }} / {{ stats.total }} 台</p>
          </div>
          <UButton label="新建实例" icon="i-lucide-plus" class="rounded-lg px-3.5" @click="emit('open-create')" />
        </div>
        <WorkspaceSummary :store="store" />
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <UInput
              v-model="state.searchQuery"
              icon="i-lucide-search"
              placeholder="搜索实例名、端口…"
              aria-label="搜索模拟器实例"
              size="sm"
              class="w-full sm:max-w-72"
            />
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <!-- Status Filter -->
            <div class="workspace-segmented" role="group" aria-label="运行状态筛选">
              <UButton
                size="xs"
                :color="state.statusFilter === 'all' ? 'primary' : 'neutral'"
                :variant="state.statusFilter === 'all' ? 'soft' : 'ghost'"
                class="workspace-segment"
                label="全部"
                :aria-pressed="state.statusFilter === 'all'"
                @click="state.statusFilter = 'all'"
              />
              <UButton
                size="xs"
                :color="state.statusFilter === 'online' ? 'primary' : 'neutral'"
                :variant="state.statusFilter === 'online' ? 'soft' : 'ghost'"
                class="workspace-segment"
                label="运行中"
                :aria-pressed="state.statusFilter === 'online'"
                @click="state.statusFilter = 'online'"
              />
              <UButton
                size="xs"
                :color="state.statusFilter === 'offline' ? 'primary' : 'neutral'"
                :variant="state.statusFilter === 'offline' ? 'soft' : 'ghost'"
                class="workspace-segment"
                label="已关机"
                :aria-pressed="state.statusFilter === 'offline'"
                @click="state.statusFilter = 'offline'"
              />
            </div>

            <!-- #376 #377: Card / List View Switcher -->
            <div class="workspace-segmented" role="group" aria-label="视图切换">
              <UButton
                size="xs"
                :color="state.viewMode === 'card' ? 'primary' : 'neutral'"
                :variant="state.viewMode === 'card' ? 'soft' : 'ghost'"
                icon="i-lucide-layout-grid"
                class="workspace-segment"
                label="卡片"
                :aria-pressed="state.viewMode === 'card'"
                @click="setViewMode('card')"
              />
              <UButton
                size="xs"
                :color="state.viewMode === 'list' ? 'primary' : 'neutral'"
                :variant="state.viewMode === 'list' ? 'soft' : 'ghost'"
                icon="i-lucide-list"
                class="workspace-segment"
                label="列表"
                :aria-pressed="state.viewMode === 'list'"
                @click="setViewMode('list')"
              />
            </div>
          </div>
        </div>

        <!-- Honest Error / Loading / Empty states -->
        <div
          v-if="state.loadError"
          class="flex items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-700 dark:text-rose-300"
        >
          <UIcon name="i-lucide-alert-circle" class="size-5 shrink-0" />
          <div>
            <p class="font-semibold">{{ state.loadError }}</p>
            <p class="mt-0.5 text-xs opacity-80">请确认 ModAVD.exe 后台正在运行，或重新从程序入口打开页面。</p>
          </div>
        </div>

        <div
          v-else-if="!state.loaded"
          class="flex items-center justify-center gap-2.5 rounded-2xl border border-(--ui-border) bg-(--ui-bg-elevated) py-14 text-sm text-(--ui-text-muted)"
        >
          <UIcon name="i-lucide-loader-2" class="size-4 animate-spin" />
          <span>正在从后台读取实例列表…</span>
        </div>

        <div
          v-else-if="filteredInstances.length === 0"
          class="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-(--ui-border-accented) bg-(--ui-bg-elevated) px-6 py-14 text-center"
        >
          <div class="flex size-12 items-center justify-center rounded-2xl bg-(--ui-bg-muted) text-(--ui-text-muted)">
            <UIcon name="i-lucide-smartphone" class="size-6" />
          </div>
          <div v-if="state.instances.length === 0">
            <p class="text-sm font-semibold text-(--ui-text-highlighted)">当前目录还没有实例</p>
            <p class="mt-1 text-xs text-(--ui-text-muted)">点击下方按钮创建第一台安卓模拟器实例，数据会保存在当前根目录。</p>
          </div>
          <div v-else>
            <p class="text-sm font-semibold text-(--ui-text-highlighted)">没有符合筛选条件的实例</p>
            <p class="mt-1 text-xs text-(--ui-text-muted)">试试清空搜索词或切换回「全部」状态。</p>
          </div>
          <UButton
            v-if="state.instances.length === 0"
            color="primary"
            size="sm"
            icon="i-lucide-plus"
            label="新建实例"
            @click="emit('open-create')"
          />
          <UButton
            v-else
            color="neutral"
            variant="soft"
            size="sm"
            label="重置筛选"
            @click="state.searchQuery = ''; state.statusFilter = 'all'"
          />
        </div>

        <!-- LIST VIEW (#376 #377 #315 #305) -->
        <div
          v-else-if="state.viewMode === 'list'"
          class="workspace-console-grid"
        >
          <section class="workspace-panel divide-y divide-(--ui-border-muted) overflow-hidden rounded-xl border border-(--ui-border)" aria-label="实例列表">
            <div class="flex items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4">
              <h2 class="text-xs font-semibold text-(--ui-text-toned)">实例列表</h2>
              <span class="text-xs text-(--ui-text-muted)">{{ filteredInstances.length }} 台</span>
            </div>
            <div
              v-for="inst in filteredInstances"
              :key="inst.index"
              class="workspace-instance-row flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:flex-nowrap sm:px-4"
              :data-selected="selectedInstance?.index === inst.index"
            >
              <div class="flex min-w-40 flex-1 items-center gap-2.5">
                <div class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--ui-bg-muted) font-mono text-xs font-semibold text-(--ui-text-highlighted)">
                  {{ inst.index }}
                </div>
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <h2
                      class="truncate text-sm font-semibold text-(--ui-text-highlighted)"
                    >
                      <button
                        type="button"
                        class="workspace-instance-select block max-w-full truncate text-left"
                        :title="`编号 ${inst.index} · ${inst.name}`"
                        :aria-pressed="selectedInstance?.index === inst.index"
                        @click="state.selectedIndex = inst.index"
                      >{{ inst.title }}</button>
                    </h2>
                    <!-- #315: Plain letter G badge for Play Store -->
                    <span
                      v-if="inst.playStore"
                      title="已装 Google Play 商店"
                      aria-label="已装 Google Play 商店"
                      class="inline-flex size-4.5 items-center justify-center rounded-md bg-(--ui-primary)/12 text-[11px] font-bold leading-none text-(--ui-primary) select-none"
                    >
                      G
                    </span>
                    <span
                      v-if="inst.kernelsu"
                      title="已启用 KernelSU"
                      aria-label="已启用 KernelSU"
                      class="inline-flex items-center justify-center rounded-md bg-violet-500/12 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-violet-600 select-none dark:text-violet-400"
                    >
                      KSU
                    </span>
                    <button
                      v-if="inst.adbPort > 0"
                      type="button"
                      :title="`ADB ${inst.adb}（点击复制）`"
                      :aria-label="`复制 ADB 地址 ${inst.adb}`"
                      class="inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-md bg-(--ui-bg-muted) text-(--ui-text-toned) transition-colors hover:bg-(--ui-primary)/15 hover:text-(--ui-primary)"
                      @click="copyAdb(inst)"
                    >
                      <UIcon :name="copiedIndex === inst.index ? 'i-lucide-check' : 'i-lucide-bot'" class="size-3" />
                    </button>
                    <UBadge v-if="inst.headless" color="neutral" variant="soft" size="xs">无头</UBadge>
                    <UBadge v-if="inst.diagMode" color="warning" variant="subtle" size="xs">诊断模式</UBadge>
                    <UBadge :color="statusMeta(inst.status, inst.stopping, inst.closingItself).color" variant="soft" size="xs">
                      <span class="mr-1 inline-block size-1.5 rounded-full" :class="statusMeta(inst.status, inst.stopping, inst.closingItself).dot" />
                      {{ statusMeta(inst.status, inst.stopping, inst.closingItself).label }}
                    </UBadge>
                    <UBadge
                      v-if="inst.proxy.enabled"
                      :color="inst.proxy.health === 'err' ? 'error' : 'success'"
                      variant="subtle"
                      size="xs"
                      icon="i-lucide-globe"
                    >
                      {{ inst.proxy.health === 'err' ? '代理断开' : `代理 ${inst.proxy.apps.length} 应用` }}
                    </UBadge>
                  </div>
                  <div class="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-(--ui-text-muted)">
                    <span>{{ inst.config.memoryMb / 1024 }} GB · {{ inst.config.cpu }} 核 · {{ inst.config.fps }} Hz · 占 {{ inst.disk.usedGb }} GB</span>
                    <span v-if="inst.status === 'online' && !inst.stopping">已运行 {{ formatUptime(inst.uptimeMin) }}</span>
                  </div>
                </div>
              </div>

              <div class="flex shrink-0 items-center gap-1.5">
                <UButton
                  v-if="inst.status === 'online' && !inst.stopping"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  square
                  icon="i-lucide-monitor"
                  aria-label="画面"
                  title="打开实时画面"
                  @click="emit('open-viewer', inst)"
                />
                <UButton
                  size="xs"
                  :color="inst.status === 'online' ? 'neutral' : 'primary'"
                  :variant="inst.status === 'online' ? 'soft' : 'solid'"
                  :icon="inst.status === 'online' ? 'i-lucide-square' : 'i-lucide-play'"
                  :label="inst.stopping ? '关机中' : (inst.status === 'online' ? '关机' : '开机')"
                  :disabled="inst.stopping || (inst.status !== 'online' && inst.status !== 'offline')"
                  @click="onPowerAction(inst)"
                />
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  square
                  icon="i-lucide-settings"
                  aria-label="设置"
                  title="实例设置"
                  @click="emit('open-settings', inst)"
                />
                <UDropdownMenu :items="menuItems(inst)">
                  <UButton size="xs" color="neutral" variant="ghost" square icon="i-lucide-more-horizontal" aria-label="更多操作" />
                </UDropdownMenu>
              </div>
            </div>
          </section>

          <aside v-if="selectedInstance" class="workspace-panel min-w-0 overflow-hidden rounded-xl border border-(--ui-border)" aria-label="所选实例概览">
            <div class="space-y-1 px-4 pt-4 pb-3">
              <p class="workspace-eyebrow">所选实例</p>
              <div class="flex min-w-0 items-center justify-between gap-2">
                <h2 class="truncate text-base font-semibold text-(--ui-text-highlighted)" :title="selectedInstance.title">{{ selectedInstance.title }}</h2>
                <UBadge :color="statusMeta(selectedInstance.status, selectedInstance.stopping, selectedInstance.closingItself).color" variant="soft" size="xs" class="shrink-0">
                  {{ statusMeta(selectedInstance.status, selectedInstance.stopping, selectedInstance.closingItself).label }}
                </UBadge>
              </div>
            </div>
            <div class="mx-3.5 overflow-hidden rounded-lg border border-(--ui-border-muted)">
              <ScreenPreview :instance="selectedInstance" compact clickable @activate="onCardScreenActivate(selectedInstance)" />
            </div>
            <dl class="mx-4 grid grid-cols-3 gap-2 border-b border-(--ui-border-muted) py-3.5 text-xs">
              <div><dt class="text-(--ui-text-muted)">内存</dt><dd class="mt-1 font-semibold">{{ selectedInstance.config.memoryMb / 1024 }} GB</dd></div>
              <div><dt class="text-(--ui-text-muted)">CPU</dt><dd class="mt-1 font-semibold">{{ selectedInstance.config.cpu }} 核</dd></div>
              <div><dt class="text-(--ui-text-muted)">数据盘占用</dt><dd class="mt-1 font-semibold">{{ selectedInstance.disk.usedGb }} GB</dd></div>
            </dl>
            <p v-if="selectedInstance.closingItself && canStopInstance(selectedInstance, true)" class="px-4 pt-3 text-xs text-(--ui-text-muted)">
              如实例迟迟未退出，可在该行的「更多操作」里选择强制关机。
            </p>
            <div class="flex flex-wrap gap-2 px-4 py-3">
              <UButton color="neutral" variant="soft" size="sm" icon="i-lucide-settings" label="实例设置" @click="emit('open-settings', selectedInstance)" />
              <UButton v-if="selectedInstance.adb" color="neutral" variant="ghost" size="sm" icon="i-lucide-copy" label="复制 ADB" @click="copyAdb(selectedInstance)" />
            </div>
          </aside>
        </div>

        <!-- CARD GRID (#435 #430: compact card, click screen to boot/view, robot ADB in title, ⋯ on config row) -->
        <div v-else class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <template v-for="inst in filteredInstances" :key="inst.index">
            <div
              v-if="!inst.stopping && (inst.status === 'starting' || inst.status === 'creating')"
              class="workspace-panel workspace-card overflow-hidden rounded-xl border border-amber-500/35 bg-(--ui-bg-elevated)"
            >
              <article class="relative z-10 flex h-full flex-col">
                <ScreenPreview :instance="inst" />
                <div class="flex flex-1 flex-col justify-between gap-2 px-4 py-3">
                  <div class="space-y-1">
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex min-w-0 items-center gap-1.5">
                        <!-- #377: mas_N moved to hover title -->
                        <h2 class="truncate font-semibold text-(--ui-text-highlighted)" :title="`编号 ${inst.index} · ${inst.name}`">
                          {{ inst.title }}
                        </h2>
                        <button
                          v-if="inst.adbPort > 0"
                          type="button"
                          :title="`ADB ${inst.adb}（点击复制）`"
                          :aria-label="`复制 ADB 地址 ${inst.adb}`"
                          class="inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-md bg-(--ui-bg-muted) text-(--ui-text-toned) transition-colors hover:bg-(--ui-primary)/15 hover:text-(--ui-primary)"
                          @click="copyAdb(inst)"
                        >
                          <UIcon :name="copiedIndex === inst.index ? 'i-lucide-check' : 'i-lucide-bot'" class="size-3" />
                        </button>
                        <UBadge v-if="inst.headless" color="neutral" variant="soft" size="xs">无头</UBadge>
                      </div>
                      <UBadge color="warning" variant="soft" size="sm" class="shrink-0">
                        <span class="mr-1 inline-block size-1.5 rounded-full bg-amber-500" />
                        {{ inst.status === 'creating' ? '新建中' : '开机中' }}<template v-if="inst.bootProgress > 0"> {{ inst.bootProgress }}%</template>
                      </UBadge>
                    </div>
                    <div class="flex items-center justify-between gap-2 text-xs text-(--ui-text-muted)">
                      <span class="truncate">{{ inst.config.memoryMb / 1024 }} GB · {{ inst.config.cpu }} 核 · {{ inst.config.fps }} Hz</span>
                      <div class="flex shrink-0 items-center gap-1">
                        <UButton size="xs" color="neutral" variant="soft" icon="i-lucide-activity" label="进度" @click="emit('update:activeView', 'activity')" />
                        <UDropdownMenu :items="menuItems(inst)">
                          <UButton size="xs" color="neutral" variant="ghost" square icon="i-lucide-more-horizontal" aria-label="更多操作" />
                        </UDropdownMenu>
                      </div>
                    </div>
                  </div>
                  <div class="space-y-1.5">
                    <p v-if="inst.bootStep" class="truncate text-xs text-(--ui-text-toned)">{{ inst.bootStep }}</p>
                  </div>
                </div>
              </article>
            </div>

            <div
              v-else
              class="workspace-panel workspace-card overflow-hidden rounded-xl border border-(--ui-border) bg-(--ui-bg-elevated)"
            >
              <article class="relative z-10 flex h-full flex-col">
                <ScreenPreview :instance="inst" clickable @activate="onCardScreenActivate(inst)" />
                <div class="flex flex-1 flex-col gap-2 px-4 py-3">
                  <div class="space-y-1">
                    <!-- #377 + #315 + #435: Title row with G / KSU / 18px robot ADB icon -->
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex min-w-0 items-center gap-1.5">
                        <h2
                          class="truncate font-semibold text-(--ui-text-highlighted)"
                          :title="`编号 ${inst.index} · ${inst.name}`"
                        >
                          {{ inst.title }}
                        </h2>
                        <span
                          v-if="inst.playStore"
                          title="已装 Google Play 商店"
                          aria-label="已装 Google Play 商店"
                          class="inline-flex size-4.5 shrink-0 items-center justify-center rounded-md bg-(--ui-primary)/12 text-[11px] font-bold leading-none text-(--ui-primary) select-none"
                        >
                          G
                        </span>
                        <span
                          v-if="inst.kernelsu"
                          title="已启用 KernelSU"
                          aria-label="已启用 KernelSU"
                          class="inline-flex shrink-0 items-center justify-center rounded-md bg-violet-500/12 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-violet-600 select-none dark:text-violet-400"
                        >
                          KSU
                        </span>
                        <button
                          v-if="inst.adbPort > 0"
                          type="button"
                          :title="`ADB ${inst.adb}（点击复制）`"
                          :aria-label="`复制 ADB 地址 ${inst.adb}`"
                          class="inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-md bg-(--ui-bg-muted) text-(--ui-text-toned) transition-colors hover:bg-(--ui-primary)/15 hover:text-(--ui-primary)"
                          @click="copyAdb(inst)"
                        >
                          <UIcon :name="copiedIndex === inst.index ? 'i-lucide-check' : 'i-lucide-bot'" class="size-3" />
                        </button>
                        <UBadge v-if="inst.headless" color="neutral" variant="soft" size="xs">无头</UBadge>
                        <UBadge v-if="inst.diagMode" color="warning" variant="subtle" size="xs">诊断模式</UBadge>
                      </div>
                      <UBadge :color="statusMeta(inst.status, inst.stopping, inst.closingItself).color" variant="soft" size="sm" class="shrink-0">
                        <span class="mr-1 inline-block size-1.5 rounded-full" :class="statusMeta(inst.status, inst.stopping, inst.closingItself).dot" />
                        {{ statusMeta(inst.status, inst.stopping, inst.closingItself).label }}
                      </UBadge>
                    </div>

                    <!-- Keep the primary action explicit as well as available on the preview. -->
                    <div class="flex items-center justify-between gap-2 text-xs text-(--ui-text-toned)">
                      <span class="truncate">
                        {{ inst.config.memoryMb / 1024 }} GB · {{ inst.config.cpu }} 核 · {{ inst.config.fps }} Hz · 占 {{ inst.disk.usedGb }} GB
                      </span>
                      <div class="flex shrink-0 items-center gap-1">
                        <UButton
                          v-if="!inst.stopping && (inst.status === 'online' || inst.status === 'offline')"
                          size="xs"
                          :color="inst.status === 'offline' ? 'primary' : 'neutral'"
                          variant="soft"
                          :icon="inst.status === 'online' ? 'i-lucide-monitor' : 'i-lucide-play'"
                          :label="inst.status === 'online' ? '画面' : '开机'"
                          @click="onCardScreenActivate(inst)"
                        />
                      <UDropdownMenu :items="menuItems(inst)">
                        <UButton
                          size="xs"
                          color="neutral"
                          variant="ghost"
                          square
                          icon="i-lucide-more-horizontal"
                          aria-label="更多操作"
                          class="shrink-0"
                        />
                      </UDropdownMenu>
                      </div>
                    </div>
                  </div>

                  <!-- #305: Only proxy optional feature badge on card -->
                  <div v-if="inst.proxy.enabled" class="flex flex-wrap items-center gap-1.5">
                    <UBadge
                      :color="inst.proxy.health === 'err' ? 'error' : 'success'"
                      variant="subtle"
                      size="xs"
                      icon="i-lucide-globe"
                    >
                      {{ inst.proxy.health === 'err' ? '代理断开' : `代理 ${inst.proxy.apps.length} 应用` }}
                    </UBadge>
                  </div>

                  <!-- Contextual warnings -->
                  <div
                    v-if="inst.disk.low"
                    class="flex items-center gap-2 rounded-xl bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300"
                  >
                    <UIcon name="i-lucide-alert-triangle" class="size-3.5 shrink-0" />
                    <span class="truncate">{{ inst.disk.warning }}</span>
                  </div>
                  <div
                    v-else-if="inst.proxy.health === 'err'"
                    class="flex items-center gap-2 rounded-xl bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300"
                  >
                    <UIcon name="i-lucide-wifi-off" class="size-3.5 shrink-0" />
                    <span class="truncate">{{ inst.proxy.summary }}</span>
                  </div>
                </div>
              </article>
            </div>
          </template>
        </div>
      </template>

      <!-- VIEW 2: #316 #367 #368 #379 #381 — FEEDBACK, COLLAPSIBLE DIAGNOSTICS & COMPONENTS -->
      <template v-else-if="activeView === 'diagnostics'">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-lg font-bold tracking-tight text-(--ui-text-highlighted)">问题反馈与电脑检查</h1>
            <p class="text-xs text-(--ui-text-muted)">排障、按需收集问题包、电脑检查与组件补全统一收纳于此</p>
          </div>
          <div class="flex items-center gap-2">
            <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-refresh-cw" label="重新检查" @click="refreshCheck(true)" />
            <UButton color="neutral" variant="soft" size="sm" icon="i-lucide-arrow-up-right" label="返回实例" @click="emit('update:activeView', 'instances')" />
          </div>
        </div>

        <div class="grid gap-5 lg:grid-cols-12">
          <div class="space-y-4 lg:col-span-7">
            <!-- #316 #367 #381: Dedicated Issue Feedback & Diagnostics Bundle Card -->
            <div class="workspace-panel rounded-xl border border-(--ui-border) bg-(--ui-bg-elevated) p-5 shadow-xs">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <h2 class="text-sm font-semibold text-(--ui-text-highlighted)">问题反馈与诊断信息</h2>
                  <p class="mt-1 text-xs text-(--ui-text-muted)">
                    提交 Issue 时附上问题包与配置摘要；问题包仅保存在本机并自动脱敏路径与凭据。
                  </p>
                </div>
                <UBadge color="info" variant="subtle" size="xs">已开启隐私脱敏</UBadge>
              </div>
              <div class="mt-4 flex flex-wrap gap-2">
                <UButton color="primary" size="sm" icon="i-lucide-wrench" label="收集问题信息…" @click="emit('open-collect', null)" />
                <UButton color="neutral" variant="soft" size="sm" icon="i-lucide-clipboard-copy" label="复制配置信息" @click="copyReportConfig" />
                <UButton
                  v-if="state.lastCollect"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  icon="i-lucide-folder-open"
                  :label="`打开问题包${state.lastCollect.zipSize ? ` (${state.lastCollect.zipSize})` : ''}`"
                  @click="openCollectFolder(state.lastCollect.jobId)"
                />
              </div>
            </div>

            <!-- #368: Collapsible Computer Check Summary (100% live from /api/check) -->
            <div class="workspace-panel rounded-xl border border-(--ui-border) bg-(--ui-bg-elevated) shadow-xs">
              <button
                type="button"
                class="flex w-full cursor-pointer items-center justify-between gap-3 p-4 text-left"
                @click="checksExpanded = !checksExpanded"
              >
                <div class="flex items-center gap-3">
                  <span
                    class="flex size-9 items-center justify-center rounded-xl"
                    :class="checkSummary.color === 'success'
                      ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                      : checkSummary.color === 'warning'
                        ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
                        : 'bg-(--ui-bg-muted) text-(--ui-text-muted)'"
                  >
                    <UIcon :name="checkSummary.icon" class="size-5" />
                  </span>
                  <div>
                    <div class="flex flex-wrap items-center gap-2">
                      <h2 class="text-sm font-semibold text-(--ui-text-highlighted)">{{ checkSummary.title }}</h2>
                      <UBadge :color="checkSummary.color" variant="soft" size="xs">{{ checkSummary.badge }}</UBadge>
                    </div>
                    <p class="mt-0.5 text-xs text-(--ui-text-muted)">{{ checkSummary.sub }}</p>
                  </div>
                </div>
                <span v-if="state.diagnostics.length > 0" class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-(--ui-primary)">
                  {{ checksExpanded ? '收起详情' : '查看详情' }}
                  <UIcon :name="checksExpanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" class="size-4" />
                </span>
              </button>

              <div v-if="checksExpanded && state.diagnostics.length > 0" class="divide-y divide-(--ui-border-muted) border-t border-(--ui-border-muted) px-4">
                <div v-for="item in state.diagnostics" :key="item.id" class="flex items-start justify-between gap-3 py-3">
                  <div class="min-w-0">
                    <p class="text-xs font-semibold text-(--ui-text-highlighted)">{{ item.title }}</p>
                    <p v-if="item.detail" class="mt-0.5 text-xs text-(--ui-text-muted)">{{ item.detail }}</p>
                    <p v-if="item.advice" class="mt-1 text-[11px] text-amber-700 dark:text-amber-300">建议：{{ item.advice }}</p>
                  </div>
                  <UBadge :color="checkItemBadge(item).color" variant="soft" size="xs" class="shrink-0">
                    {{ checkItemBadge(item).label }}
                  </UBadge>
                </div>
              </div>
            </div>
          </div>

          <!-- #367 #379: Components live from /api/components + real fetch dialog with source selector -->
          <div class="lg:col-span-5">
            <div class="workspace-panel rounded-xl border border-(--ui-border) bg-(--ui-bg-elevated) p-5 shadow-xs">
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-sm font-semibold text-(--ui-text-highlighted)">组件与扩展服务</h2>
                <div class="flex items-center gap-1.5">
                  <UButton color="primary" variant="soft" size="xs" icon="i-lucide-download" label="补全组件…" @click="emit('open-components-fetch')" />
                  <UButton color="neutral" variant="ghost" size="xs" square icon="i-lucide-refresh-cw" title="刷新组件状态" @click="refreshCheck(true)" />
                </div>
              </div>
              <p class="mt-1 text-[11px] text-(--ui-text-muted)">组件下载源在「补全组件」对话框内选择并自动记住。</p>
              <div v-if="!state.componentsLoaded" class="py-6 text-center text-xs text-(--ui-text-muted)">
                正在检测已安装组件…
              </div>
              <div v-else-if="coreComponents.length === 0 && !state.playStore && !state.kernelsu" class="py-6 text-center text-xs text-(--ui-text-muted)">
                暂未获取到组件列表
              </div>
              <div v-else class="mt-3 divide-y divide-(--ui-border-muted)">
                <div v-for="comp in coreComponents" :key="comp.id" class="flex items-center justify-between gap-2 py-2.5">
                  <div class="min-w-0">
                    <p class="truncate text-xs font-medium text-(--ui-text-highlighted)">{{ comp.name }}</p>
                    <p class="truncate font-mono text-[11px] text-(--ui-text-muted)">{{ comp.version }} · {{ comp.detail }}</p>
                  </div>
                  <UBadge :color="comp.installed ? 'success' : (comp.optional ? 'neutral' : 'warning')" variant="soft" size="xs" class="shrink-0">
                    {{ comp.installed ? '已就绪' : (comp.optional ? '未安装' : '缺少') }}
                  </UBadge>
                </div>
              </div>
              <OptionalComponentsList :store="store" @open-components-fetch="emit('open-components-fetch', $event)" />
            </div>
          </div>
        </div>
      </template>

      <!-- VIEW 3: ACTIVITY & LIVE LOGS -->
      <template v-else-if="activeView === 'activity'">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-lg font-bold tracking-tight text-(--ui-text-highlighted)">活动任务与实时日志</h1>
            <p class="text-xs text-(--ui-text-muted)">追踪开机初始化、新建实例、组件补全、磁盘空间回收与问题包收集流水</p>
          </div>
          <UButton color="neutral" variant="soft" size="sm" icon="i-lucide-layout-grid" label="返回实例" @click="emit('update:activeView', 'instances')" />
        </div>

        <div class="grid gap-5 lg:grid-cols-12">
          <div class="space-y-3 lg:col-span-7">
            <div
              v-if="state.jobs.length === 0"
              class="rounded-2xl border border-dashed border-(--ui-border-accented) bg-(--ui-bg-elevated) px-6 py-12 text-center"
            >
              <p class="text-sm font-semibold text-(--ui-text-highlighted)">暂无后台任务记录</p>
              <p class="mt-1 text-xs text-(--ui-text-muted)">发起开机、新建实例、补全组件、磁盘回收或诊断包收集后，任务进度会实时显示在这里。</p>
            </div>

            <template v-for="job in state.jobs" :key="job.id">
              <div v-if="job.state === 'running'" class="workspace-panel rounded-xl border border-(--ui-border) bg-(--ui-bg-elevated) p-4">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                      <UBadge color="warning" variant="solid" size="xs">进行中</UBadge>
                      <span class="text-sm font-semibold text-(--ui-text-highlighted)">{{ job.kindLabel }} · {{ job.instanceTitle }}</span>
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="font-mono text-xs text-(--ui-text-muted)">
                        {{ job.createdAt }}<template v-if="job.duration"> · {{ job.duration }}</template>
                      </span>
                      <UButton size="xs" color="neutral" variant="ghost" label="取消" @click="store.cancelJob(job.id)" />
                    </div>
                  </div>
                  <p class="mt-2 text-xs text-(--ui-text-toned)">{{ job.message }}</p>
                  <UProgress class="mt-3" :model-value="job.progress || undefined" color="primary" size="sm" />
              </div>

              <div v-else class="workspace-panel rounded-xl border border-(--ui-border) bg-(--ui-bg-elevated) p-4 shadow-xs">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <UBadge :color="job.state === 'done' ? 'success' : (job.state === 'canceled' ? 'neutral' : 'error')" variant="soft" size="xs">
                      {{ job.state === 'done' ? '已完成' : (job.state === 'canceled' ? '已取消' : '失败') }}
                    </UBadge>
                    <span class="text-sm font-semibold text-(--ui-text-highlighted)">{{ job.kindLabel }} · {{ job.instanceTitle }}</span>
                  </div>
                  <span class="font-mono text-xs text-(--ui-text-muted)">
                    {{ job.createdAt }}<template v-if="job.duration"> · {{ job.duration }}</template>
                  </span>
                </div>
                <p class="mt-1.5 text-xs text-(--ui-text-toned)">{{ job.message }}</p>
                <p v-if="job.advice" class="mt-2 rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-300">
                  处理建议：{{ job.advice }}
                </p>
              </div>
            </template>
          </div>

          <div class="lg:col-span-5">
            <div class="workspace-panel rounded-xl border border-(--ui-border) bg-(--ui-bg-elevated) p-4 shadow-xs">
              <div class="mb-3 flex items-center justify-between">
                <span class="flex items-center gap-2 text-sm font-semibold text-(--ui-text-highlighted)">
                  <UIcon name="i-lucide-terminal" class="size-4 text-(--ui-primary)" />
                  实时事件流
                </span>
                <UBadge :color="sseMeta.color" variant="subtle" size="xs">{{ sseMeta.label }}</UBadge>
              </div>
              <div class="space-y-2 rounded-xl bg-(--ui-bg-muted) p-3 font-mono text-[11px] leading-relaxed">
                <p v-if="state.logs.length === 0" class="py-4 text-center font-sans text-xs text-(--ui-text-muted)">
                  暂无实时事件日志，发起操作后会实时推送到这里。
                </p>
                <div v-for="(entry, idx) in state.logs" :key="idx" class="flex gap-2">
                  <span class="shrink-0 text-(--ui-text-muted)">{{ entry.time }}</span>
                  <span :class="entry.level === 'error' ? 'text-rose-600 dark:text-rose-400' : 'text-(--ui-text)'">
                    {{ entry.text }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>
    </main>

  </div>
</template>
