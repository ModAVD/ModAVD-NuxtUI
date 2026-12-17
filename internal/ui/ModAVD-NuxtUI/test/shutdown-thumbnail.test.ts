import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { startBrowserPreview } from './browser-preview.ts'

test('关机时清除实例缩略图，迟到的帧不会覆盖占位，重新开机才恢复刷新', { timeout: 60000 }, async (t) => {
  const server = await preview({
    configFile: 'vite.config.ts',
    preview: { host: '127.0.0.1', port: 0 },
  })
  t.after(() => server.close())
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl)
  const executablePath = process.env.MODAVD_UI_TEST_CHROMIUM
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  page.setDefaultNavigationTimeout(25000)
  await page.clock.install()
  await page.addInitScript(() => {
    localStorage.setItem('modavd.viewMode', 'card')
    class MockEventSource extends EventTarget {
      constructor() {
        super()
        window.addEventListener('test-modavd-instances', (event) => {
          this.dispatchEvent(new MessageEvent('instances', { data: (event as CustomEvent<string>).detail }))
        })
      }
    }
    Object.defineProperty(window, 'EventSource', { value: MockEventSource })
  })

  const live = { index: 0, title: '待关机实例', status: 'online', running: true, screencap: { shm_ready: true } }
  let resolveLate!: () => void
  let releaseFrame!: () => void
  const late = new Promise<void>((resolve) => { resolveLate = resolve })
  const unblock = new Promise<void>((resolve) => { releaseFrame = resolve })
  t.after(() => releaseFrame())
  let screenshots = 0
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.endsWith('/screenshot')) {
      screenshots++
      if (screenshots === 2) {
        await route.fulfill({ status: 204 })
        return
      }
      if (screenshots === 3) {
        resolveLate()
        await unblock
      }
      await route.fulfill({
        headers: { 'X-Shot-Source': 'shm' },
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="blue"/></svg>',
      })
    } else {
      await route.fulfill({ json: pathname === '/api/instances' ? { instances: [live] } : {} })
    }
  })

  const emitInstance = (busy: string) => page.evaluate((inst) => {
    const detail = JSON.stringify({ instances: [inst] })
    window.dispatchEvent(new CustomEvent('test-modavd-instances', { detail }))
  }, { ...live, busy })

  await page.goto(`${baseUrl}?design=v1`)
  await page.getByRole('button', { name: '卡片', exact: true }).click()
  const card = page.locator('article').filter({ hasText: live.title })
  await card.waitFor()
  const image = card.getByRole('img', { name: live.title })
  await page.clock.runFor(800)
  await image.waitFor()
  const firstUrl = await image.getAttribute('src')
  assert.match(firstUrl || '', /^blob:/)

  await page.clock.runFor(5600)
  await late
  assert.equal(await image.getAttribute('src'), firstUrl, '没有新帧时继续显示上一次画面')
  await emitInstance('stopping')
  await card.getByText('正在关机…', { exact: true }).waitFor()
  assert.equal(await image.count(), 0)
  const response = page.waitForResponse((res) => res.url().endsWith('/screenshot'))
  releaseFrame()
  assert.equal((await response).status(), 200)
  await page.clock.runFor(3000)
  assert.equal(screenshots, 3)
  assert.equal(await image.count(), 0)

  await emitInstance('')
  await page.clock.runFor(800)
  await image.waitFor()
  assert.ok(screenshots >= 4)
  assert.notEqual(await image.getAttribute('src'), firstUrl)
})

test('客体失联可发送一次强制关机，真正关机中不重复请求且两种状态都停止截图', { timeout: 60000 }, async (t) => {
  const server = await preview({
    configFile: 'vite.config.ts',
    preview: { host: '127.0.0.1', port: 0 },
  })
  t.after(() => server.close())
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl)
  const executablePath = process.env.MODAVD_UI_TEST_CHROMIUM
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  page.setDefaultNavigationTimeout(25000)
  await page.addInitScript(() => {
    localStorage.setItem('modavd.viewMode', 'card')
    class MockEventSource extends EventTarget {
      constructor() {
        super()
        window.addEventListener('test-modavd-event', (event) => {
          const { topic, payload } = (event as CustomEvent<{ topic: string; payload: unknown }>).detail
          this.dispatchEvent(new MessageEvent(topic, { data: JSON.stringify(payload) }))
        })
      }
    }
    Object.defineProperty(window, 'EventSource', { value: MockEventSource })
  })
  await page.clock.install()

  const live = { index: 0, title: '客体失联实例', status: 'online', running: true, screencap: { shm_ready: true } }
  const stopJob = { id: 'test-stop', index: 0, kind: 'stop', state: 'running' }
  const stopPosts: unknown[] = []
  let releaseJobs!: () => void
  const holdJobs = new Promise<void>((resolve) => { releaseJobs = resolve })
  t.after(() => releaseJobs())
  let screenshotRequests = 0
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/api/instances/0/stop') {
      assert.equal(route.request().method(), 'POST')
      stopPosts.push(route.request().postDataJSON())
      await route.fulfill({ status: 202, json: stopJob })
      return
    }
    if (pathname === '/api/jobs') {
      await holdJobs
      await route.fulfill({ json: [{ id: 'old-job', index: 0, kind: 'start', state: 'done', progress: { message: '初始历史快照' } }] })
      return
    }
    if (pathname === '/api/instances/0/screenshot') {
      screenshotRequests++
      await route.fulfill({
        headers: { 'X-Shot-Source': 'shm' },
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="blue"/></svg>',
      })
      return
    }
    await route.fulfill({ json: pathname === '/api/instances' ? { instances: [live] } : {} })
  })
  const emitEvent = (topic: string, payload: unknown) => page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent('test-modavd-event', { detail })),
    { topic, payload },
  )
  const emitInstance = (closingItself: boolean) => emitEvent('instances', {
    // Go reports a running guest that is no longer responding as starting + stopping.
    instances: [{ ...live, busy: 'stopping', ...(closingItself ? { status: 'starting', closing_itself: true } : {}) }],
  })

  await page.goto(`${baseUrl}?material=frosted`)
  await page.getByRole('button', { name: '卡片', exact: true }).click()
  const card = page.locator('article').filter({ hasText: live.title })
  await card.getByRole('button', { name: `打开 ${live.title} 实时画面` }).click()
  const viewer = page.getByRole('dialog', { name: `${live.title} · 实时画面` })
  const frame = viewer.getByRole('img', { name: live.title })
  await frame.waitFor()
  assert.ok(screenshotRequests > 0)

  await emitInstance(true)
  await frame.waitFor({ state: 'detached' })
  const pausedCount = screenshotRequests
  await page.clock.runFor(3000)
  assert.equal(screenshotRequests, pausedCount, '客体失联时已打开的实时画面不得继续请求')
  await viewer.getByRole('button', { name: '关闭', exact: true }).last().click()
  await viewer.waitFor({ state: 'hidden' })
  await card.getByText('等待实例退出…', { exact: true }).waitFor()
  await card.getByText('等待退出', { exact: true }).waitFor()
  assert.equal(await card.getByText(/^开机中/).count(), 0)
  assert.equal(await card.getByRole('img', { name: live.title }).count(), 0)

  const force = page.getByRole('menuitem', { name: /^强制关机/ })
  const openMenu = async () => {
    if (!(await force.isVisible())) await card.locator('button[aria-haspopup="menu"]').first().click()
    await force.waitFor()
  }
  await openMenu()
  assert.equal(await page.getByRole('menuitem', { name: '关机', exact: true }).count(), 0)
  assert.equal(await force.isEnabled(), true)

  const otherJob = { id: 'test-install', index: 0, kind: 'install', state: 'running' }
  await emitEvent('job', otherJob)
  await force.and(page.locator('[aria-disabled="true"]')).waitFor()
  assert.equal(await force.isDisabled(), true)
  await emitEvent('job', { ...otherJob, state: 'done' })
  const response = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/instances/0/stop')
  await force.click()
  assert.equal((await response).status(), 202)
  assert.deepEqual(stopPosts, [{ force: true }])

  await openMenu()
  assert.equal(await force.isDisabled(), true, 'POST 已受理而服务器状态未刷新时不可重发')
  await page.keyboard.press('Escape')
  releaseJobs()
  await page.getByRole('button', { name: /^活动日志/ }).click()
  await page.getByText('初始历史快照', { exact: true }).waitFor()
  await page.getByRole('button', { name: '实例工作台', exact: true }).click()
  await openMenu()
  assert.equal(await force.isDisabled(), true, '先发后到的历史快照不可解除已受理任务的关机去重')
  await emitInstance(false)
  await emitEvent('job', { ...stopJob, state: 'done' })
  await openMenu()
  assert.equal(await force.isDisabled(), true, '后端报告持有停止状态时不可发起第二次关机')
  await page.clock.runFor(3000)
  assert.equal(screenshotRequests, pausedCount, '管理器关机中不得请求截图')
  assert.deepEqual(stopPosts, [{ force: true }])
})

test('reconnecting after a missed shutdown result refreshes jobs and unblocks the next start', async (t) => {
  const { browser, baseUrl } = await startBrowserPreview(t)
  const page = await browser.newPage()
  await page.addInitScript(() => {
    class LocalStream extends EventTarget {
      onopen?: () => void
      onerror?: () => void
      constructor() {
        super()
        queueMicrotask(() => this.onopen?.())
        window.addEventListener('test-reconnect', () => {
          this.onerror?.()
          this.onopen?.()
        })
        window.addEventListener('test-instance-update', (event) =>
          this.dispatchEvent(new MessageEvent('instances', { data: (event as CustomEvent<string>).detail })))
      }
    }
    Object.defineProperty(window, 'EventSource', { value: LocalStream })
  })
  const live = { index: 0, title: '重连测试实例', status: 'online', running: true }
  const job = { id: 'stop-disconnected', index: 0, kind: 'stop', state: 'running' }
  let jobReads = 0
  let startPosts = 0
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/instances') return route.fulfill({ json: { instances: [live] } })
    if (path === '/api/jobs') return route.fulfill({ json: { jobs: ++jobReads === 1 ? [] : [{ ...job, state: 'done' }] } })
    if (path === '/api/instances/0/stop') return route.fulfill({ status: 202, json: job })
    if (path === '/api/instances/0/start') {
      startPosts++
      return route.fulfill({ status: 409, json: { error: { message: '测试：不实际启动' } } })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto(baseUrl)
  await page.getByRole('button', { name: '列表', exact: true }).click()
  const list = page.getByRole('region', { name: '实例列表' })
  const stop = page.waitForResponse((res) => new URL(res.url()).pathname.endsWith('/stop'))
  await list.getByRole('button', { name: '关机', exact: true }).click()
  await stop
  await page.evaluate((inst) => {
    const detail = JSON.stringify({ instances: [{ ...inst, running: false, status: 'offline' }] })
    window.dispatchEvent(new Event('test-reconnect'))
    window.dispatchEvent(new CustomEvent('test-instance-update', { detail }))
  }, live)
  await page.getByRole('navigation').getByRole('button', { name: /^活动日志/ }).click()
  await page.getByText('已完成', { exact: true }).first().waitFor()
  assert.equal(jobReads, 2)
  await page.getByRole('navigation').getByRole('button', { name: '实例工作台', exact: true }).click()
  const start = page.waitForResponse((res) => new URL(res.url()).pathname.endsWith('/start'))
  await list.getByRole('button', { name: '开机', exact: true }).click()
  await start
  assert.equal(startPosts, 1)
})
