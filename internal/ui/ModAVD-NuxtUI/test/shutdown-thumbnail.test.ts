import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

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
