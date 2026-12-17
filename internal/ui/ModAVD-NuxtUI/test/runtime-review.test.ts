import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

test('实例设置深链接等待真实实例，取消和保存失败不污染列表，保存只提交改动', { timeout: 60000 }, async (t) => {
  const server = await preview({ configFile: 'vite.config.ts', preview: { host: '127.0.0.1', port: 0 } })
  t.after(() => server.close())
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl)
  const executablePath = process.env.MODAVD_UI_TEST_CHROMIUM
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)

  const before = { index: 1, status: 'offline', title: '配置目标乙', config: { cpu: 2, dpi_setting: 320, app_keepalive: true } }
  const all = [{ index: 0, status: 'offline', title: '配置目标甲' }, before]
  const patches: unknown[] = []
  let allowSave = false
  await page.addInitScript(() => {
    class MockEventSource extends EventTarget {
      constructor() {
        super()
        window.addEventListener('test-runtime-instances', (event) => {
          this.dispatchEvent(new MessageEvent('instances', { data: JSON.stringify((event as CustomEvent).detail) }))
        })
      }
    }
    Object.defineProperty(window, 'EventSource', { value: MockEventSource })
  })
  await page.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/api/instances/1') {
      assert.equal(route.request().method(), 'PATCH')
      patches.push(route.request().postDataJSON())
      await route.fulfill(allowSave
        ? { json: { instance: { ...before, title: '已保存名称', config: { cpu: 4, dpi_setting: 0, app_keepalive: false } } } }
        : { status: 409, json: { error: { message: '设置未能写入' } } })
      return
    }
    await route.fulfill({ json: pathname === '/api/instances' ? { instances: all } : {} })
  })

  await page.goto(`${baseUrl}?material=frosted&dialog=settings&select=1`)
  const dialog = page.getByRole('dialog', { name: /实例设置 · 配置目标乙/ })
  const name = dialog.getByRole('textbox')
  await dialog.waitFor()
  assert.equal(await name.inputValue(), before.title)
  await name.fill('取消的草稿')
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await page.getByText('取消的草稿', { exact: true }).count(), 0)
  await page.getByRole('button', { name: '列表', exact: true }).click()
  const settings = page.getByRole('button', { name: '实例设置', exact: true })
  const save = page.getByRole('dialog').getByRole('button', { name: '保存设置', exact: true })
  await settings.click()
  assert.equal(await name.inputValue(), before.title)
  await save.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(patches, [])

  await settings.click()
  await name.fill('被拒绝的草稿')
  await save.click()
  await dialog.getByText('设置未能写入', { exact: true }).waitFor()
  assert.equal(await name.inputValue(), '被拒绝的草稿')
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await page.getByText('被拒绝的草稿', { exact: true }).count(), 0)
  assert.deepEqual(patches, [{ title: '被拒绝的草稿' }])

  await settings.click()
  await name.fill('已保存名称')
  await page.evaluate((detail) => window.dispatchEvent(new CustomEvent('test-runtime-instances', { detail })), {
    instances: [all[0], { ...before, config: { ...before.config, cpu: 4 } }],
  })
  assert.equal(await name.inputValue(), '已保存名称', 'SSE 刷新不得重置用户正在编辑的草稿')
  await dialog.getByRole('combobox', { name: 'DPI 设置' }).click()
  await page.getByRole('option', { name: /^DPI 自动/ }).click()
  await dialog.getByRole('switch').click()
  allowSave = true
  await save.click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByText('已保存名称', { exact: true }).first().waitFor()
  assert.deepEqual(patches, [{ title: '被拒绝的草稿' }, { title: '已保存名称', dpi: 0, app_keepalive: false }])

  await settings.click()
  await page.getByRole('dialog').getByText('4 核', { exact: true }).waitFor()
})
