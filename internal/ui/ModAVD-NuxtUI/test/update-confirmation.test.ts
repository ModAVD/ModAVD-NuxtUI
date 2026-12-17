import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startBrowserPreview } from './browser-preview.ts'

test('updating submits only the instances displayed in the shutdown confirmation', async (t) => {
  const { browser, baseUrl } = await startBrowserPreview(t)
  const page = await browser.newPage()
  const first = { index: 1, title: '先运行的实例', status: 'online' }
  const second = { index: 2, title: '后来启动的实例', status: 'online' }
  const requests: unknown[] = []
  const available = { source: 'github', checked: true, updatable: true, can_install: true,
    update_available: true, latest_version: '0.60.0' }
  await page.addInitScript(() => {
    const win = window as Window & { modavdTestStream?: EventTarget }
    class LocalStream extends EventTarget {
      constructor() {
        super()
        win.modavdTestStream = this
        queueMicrotask(() => this.onopen?.())
      }
      onopen?: () => void
      close(): void {}
    }
    window.EventSource = LocalStream as unknown as typeof EventSource
  })
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/instances') return route.fulfill({ json: { instances: [first] } })
    if (path === '/api/update' || path === '/api/update/check') return route.fulfill({ json: available })
    if (path === '/api/update/apply') {
      requests.push(route.request().postDataJSON())
      return route.fulfill({ status: 202, json: {} })
    }
    return route.fulfill({ json: {} })
  })
  const emitInstances = async (instances: unknown[]) => page.evaluate((items) => {
    const win = window as Window & { modavdTestStream?: EventTarget }
    win.modavdTestStream?.dispatchEvent(new MessageEvent('instances', { data: JSON.stringify({ instances: items }) }))
  }, instances)
  await page.goto(baseUrl)
  await page.getByRole('button', { name: /^设置(?:（有新版本）)?$/ }).first().click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  const update = dialog.getByRole('button', { name: '更新', exact: true })
  const confirm = dialog.getByRole('button', { name: '关机并更新', exact: true })
  await update.click()
  await dialog.getByText('更新前将关闭：先运行的实例（#1）。继续吗？', { exact: true }).waitFor()
  await emitInstances([first, second])
  assert.equal(await dialog.getByText('后来启动的实例', { exact: false }).count(), 0)
  let requestDone = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/update/apply')
  await confirm.click()
  await requestDone
  assert.deepEqual(requests, [{ confirmed: [1] }])

  await emitInstances([])
  requestDone = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/update/apply')
  await update.click()
  await requestDone
  assert.deepEqual(requests, [{ confirmed: [1] }, { confirmed: [] }])
})
