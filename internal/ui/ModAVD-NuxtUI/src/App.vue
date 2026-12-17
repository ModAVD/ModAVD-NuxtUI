<script setup lang="ts">
import { computed, onMounted, ref, watch, watchEffect } from 'vue'
import CollectDiagnosticsModal from './components/shared/CollectDiagnosticsModal.vue'
import ComponentsFetchModal from './components/shared/ComponentsFetchModal.vue'
import CreateInstanceModal from './components/shared/CreateInstanceModal.vue'
import InstanceFeatureModal, { type FeatureAction, type FeatureKind } from './components/shared/InstanceFeatureModal.vue'
import InstanceSettingsModal from './components/shared/InstanceSettingsModal.vue'
import KernelSUModulesModal from './components/shared/KernelSUModulesModal.vue'
import ManagerSettingsModal from './components/shared/ManagerSettingsModal.vue'
import WorkspaceHeader from './components/shared/WorkspaceHeader.vue'
import ScreenViewerModal from './components/shared/ScreenViewerModal.vue'
import { createModAVDStore, type ActiveView, type SurfaceMaterial, type Instance } from './data/store'
import ManagerWorkspace from './designs/v1/ManagerWorkspace.vue'
import { initWindowHost, isFramelessHost, isMaximized, startWindowResize, syncHostTheme } from './utils/windowHost'

const params = new URLSearchParams(window.location.search)
const validViews: readonly ActiveView[] = ['instances', 'diagnostics', 'activity']

function isActiveView(val: string | null): val is ActiveView {
  return val !== null && (validViews as readonly string[]).includes(val)
}

const savedMaterial = (() => { try { return localStorage.getItem('modavd.material') } catch { return null } })()
const savedTheme = (() => { try { return localStorage.getItem('modavd.theme') } catch { return null } })()
const previewMaterial = params.get('material')
const legacyPreview = params.get('design')
const initialMaterial: SurfaceMaterial = previewMaterial === 'glass' || previewMaterial === 'frosted'
  ? previewMaterial
  : (legacyPreview === 'v1' || (legacyPreview !== 'v1-glass' && savedMaterial === 'frosted') ? 'frosted' : 'glass')
const initialTheme = params.has('theme')
  ? params.get('theme') === 'dark'
  : (savedTheme ? savedTheme === 'dark' : Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches))

// #381: Support legacy deep links ?open=check and ?open=update
const openParam = params.get('open') || ''
const paramView = params.get('view')
const initialView: ActiveView = openParam === 'check'
  ? 'diagnostics'
  : (isActiveView(paramView) ? paramView : 'instances')
const initialDialog = params.get('dialog') || ''
const selectParam = params.get('select')
const initialIndex = selectParam !== null && /^\d+$/.test(selectParam) && Number.isSafeInteger(Number(selectParam))
  ? Number(selectParam)
  : null

const material = ref<SurfaceMaterial>(initialMaterial)
const isDark = ref<boolean>(initialTheme)
const activeView = ref<ActiveView>(initialView)
const createOpen = ref<boolean>(initialDialog === 'create')
const settingsOpen = ref(false)
const managerSettingsOpen = ref<boolean>(initialDialog === 'manager-settings' || openParam === 'update')
const componentsFetchOpen = ref<boolean>(initialDialog === 'components-fetch')
const componentsFetchPlayStore = ref<boolean>(false)
const collectOpen = ref<boolean>(initialDialog === 'collect')
const collectPreselectIndex = ref<number | null>(null)
const featureModalOpen = ref<boolean>(false)
const featureModalKind = ref<FeatureKind>('playstore')
const featureModalAction = ref<FeatureAction>('install')
const featureModalTarget = ref<Instance | null>(null)
const ksuModulesOpen = ref<boolean>(false)
const ksuModulesTarget = ref<Instance | null>(null)
const viewerOpen = ref<boolean>(false)
const viewerTarget = ref<Instance | null>(null)

const store = createModAVDStore()
const workspaceScroll = ref<HTMLElement | null>(null)
const settingsIndex = ref<number | null>(null)
const settingsTarget = computed(() => store.state.instances.find((inst) => inst.index === settingsIndex.value) ?? null)
watch(settingsTarget, (inst) => {
  if (!inst) settingsOpen.value = false
})

watchEffect(() => {
  const root = document.documentElement
  root.dataset.material = material.value
  root.classList.toggle('dark', isDark.value)
  root.classList.toggle('light', !isDark.value)
  syncHostTheme(isDark.value)
  try {
    if (!params.has('material') && !params.has('design')) localStorage.setItem('modavd.material', material.value)
    if (!params.has('theme')) localStorage.setItem('modavd.theme', isDark.value ? 'dark' : 'light')
  } catch { /* ignore */ }
})

// #361: Pause live screenshot refreshes whenever any modal covers the workspace
watchEffect(() => {
  const anyModal = createOpen.value
    || settingsOpen.value
    || managerSettingsOpen.value
    || componentsFetchOpen.value
    || collectOpen.value
    || featureModalOpen.value
    || ksuModulesOpen.value
    || viewerOpen.value
  store.setShotsPaused(anyModal || activeView.value !== 'instances')
})

onMounted(async () => {
  initWindowHost()
  syncHostTheme(isDark.value)
  store.state.selectedIndex = initialIndex
  await store.initLiveBackend()
  if (initialDialog === 'settings' && !settingsOpen.value) {
    const target = selectParam === null
      ? store.state.instances[0]
      : store.state.instances.find((inst) => inst.index === initialIndex)
    if (target) openSettings(target)
    else if (selectParam !== null && !store.state.loadError) store.flashNotice('未找到指定实例，无法打开设置')
  }
})

function navigate(view: ActiveView): void {
  if (activeView.value === view) return
  activeView.value = view
  workspaceScroll.value?.scrollTo(0, 0)
}

function openSettings(inst: Instance): void {
  settingsIndex.value = inst.index
  settingsOpen.value = true
}

function openCollect(preselect: number | null = null): void {
  collectPreselectIndex.value = preselect
  collectOpen.value = true
}

function openComponentsFetch(withPlayStore = false): void {
  componentsFetchPlayStore.value = withPlayStore
  componentsFetchOpen.value = true
}

function openFeatureModal(inst: Instance, feature: FeatureKind, action: FeatureAction): void {
  featureModalTarget.value = inst
  featureModalKind.value = feature
  featureModalAction.value = action
  featureModalOpen.value = true
}

function openKsuModules(inst: Instance): void {
  ksuModulesTarget.value = inst
  ksuModulesOpen.value = true
}

function openViewer(inst: Instance): void {
  viewerTarget.value = inst
  viewerOpen.value = true
}

</script>

<template>
  <UApp :toaster="null">
    <!-- Frameless WebView2 8-way resize hit-strips (hidden when maximized or in standard browser) -->
    <template v-if="isFramelessHost && !isMaximized">
      <div class="fixed inset-x-2 top-0 z-50 h-1 cursor-n-resize" @mousedown="startWindowResize('top', $event)" />
      <div class="fixed inset-x-2 bottom-0 z-50 h-1 cursor-s-resize" @mousedown="startWindowResize('bottom', $event)" />
      <div class="fixed inset-y-2 left-0 z-50 w-1 cursor-w-resize" @mousedown="startWindowResize('left', $event)" />
      <div class="fixed inset-y-2 right-0 z-50 w-1 cursor-e-resize" @mousedown="startWindowResize('right', $event)" />
      <div class="fixed top-0 left-0 z-50 size-2.5 cursor-nw-resize" @mousedown="startWindowResize('top-left', $event)" />
      <div class="fixed top-0 right-0 z-50 size-2.5 cursor-ne-resize" @mousedown="startWindowResize('top-right', $event)" />
      <div class="fixed bottom-0 left-0 z-50 size-2.5 cursor-sw-resize" @mousedown="startWindowResize('bottom-left', $event)" />
      <div class="fixed right-0 bottom-0 z-50 size-2.5 cursor-se-resize" @mousedown="startWindowResize('bottom-right', $event)" />
    </template>

    <div class="workspace-shell">
      <WorkspaceHeader
        :store="store"
        :active-view="activeView"
        :is-dark="isDark"
        :material="material"
        @navigate="navigate"
        @open-settings="managerSettingsOpen = true"
        @toggle-theme="isDark = !isDark"
      />

      <div ref="workspaceScroll" class="workspace-scroll" tabindex="0" role="region" aria-label="工作区内容">
        <ManagerWorkspace
          :store="store"
          :active-view="activeView"
          @update:active-view="navigate"
          @open-create="createOpen = true"
          @open-settings="openSettings"
          @open-components-fetch="openComponentsFetch"
          @open-collect="openCollect"
          @open-feature="openFeatureModal"
          @open-ksu-modules="openKsuModules"
          @open-viewer="openViewer"
        />
      </div>
    </div>
    <!-- Shared Opaque Interactive Modals -->
    <CreateInstanceModal v-model:open="createOpen" :store="store" />
    <InstanceSettingsModal
      v-if="settingsTarget"
      v-model:open="settingsOpen"
      :instance="settingsTarget"
      :store="store"
      @open-feature="openFeatureModal"
      @open-ksu-modules="openKsuModules"
    />
    <InstanceFeatureModal
      v-model:open="featureModalOpen"
      :instance="featureModalTarget"
      :feature="featureModalKind"
      :action="featureModalAction"
      :store="store"
      @open-components-fetch="openComponentsFetch"
    />
    <KernelSUModulesModal
      v-model:open="ksuModulesOpen"
      :instance="ksuModulesTarget"
      :store="store"
    />
    <ScreenViewerModal
      v-model:open="viewerOpen"
      :instance="viewerTarget"
      :store="store"
    />
    <ManagerSettingsModal
      v-model:open="managerSettingsOpen"
      :store="store"
      :material="material"
      :is-dark="isDark"
      @update:material="material = $event"
      @toggle-theme="isDark = !isDark"
    />
    <ComponentsFetchModal
      v-model:open="componentsFetchOpen"
      :store="store"
      :default-play-store="componentsFetchPlayStore"
    />
    <CollectDiagnosticsModal
      v-model:open="collectOpen"
      :store="store"
      :preselect-index="collectPreselectIndex"
    />

    <!-- Live Notice Pill (z-[120] stays strictly above z-60/z-[61] modals and z-[100] poppers) -->
    <div
      v-if="store.state.notice"
      role="status"
      class="pointer-events-auto fixed top-18 right-6 z-[120] max-w-md rounded-xl border border-(--ui-border-accented) bg-(--ui-bg-elevated) px-4 py-2.5 text-xs font-medium text-(--ui-text-highlighted) shadow-xl"
    >
      {{ store.state.notice }}
    </div>

  </UApp>
</template>
