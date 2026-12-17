import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

test('诊断弹窗向管理器提交明确的实例选择，完整报告需单独授权', async (t) => {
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

  async function openDiagnostics(supportsBugReport: boolean) {
    const page = await browser.newPage()
    page.setDefaultTimeout(7000)
    page.setDefaultNavigationTimeout(25000)
    const posts: unknown[] = []
    await page.route('**/api/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname
      if (pathname === '/api/instances') {
        await route.fulfill({ json: { instances: [
          { index: 0, title: '当前运行', status: 'online', running: true },
          { index: 1, title: '最近启动', status: 'offline', running: false },
          { index: 2, title: '未运行', status: 'offline', running: false },
        ] } })
      } else if (pathname === '/api/info') {
        await route.fulfill({ json: supportsBugReport ? { bug_report_supported: true } : {} })
      } else if (pathname === '/api/diag/recent-instances') {
        await route.fulfill({ json: { instances: [1] } })
      } else if (pathname === '/api/diag/collect') {
        assert.equal(route.request().method(), 'POST')
        posts.push(route.request().postDataJSON())
        await route.fulfill({ status: 202, json: { id: String(posts.length), index: -1, kind: 'collect-info', state: 'done' } })
      } else if (pathname === '/api/events') {
        await route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': keepalive\n\n' })
      } else {
        await route.fulfill({ json: {} })
      }
    })
    await page.goto(`${baseUrl}?design=v1&open=check`)
    await page.getByText('问题反馈与电脑检查').waitFor()
    await page.getByRole('button', { name: '收集问题信息…' }).click()
    const dialog = page.getByRole('dialog', { name: '收集问题信息' })
    await dialog.getByRole('checkbox', { name: /当前运行/ }).waitFor()
    const collect = async () => {
      const response = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/diag/collect')
      await dialog.getByRole('button', { name: '开始收集问题包' }).click()
      assert.equal((await response).status(), 202)
    }
    return { page, dialog, posts, collect }
  }

  await t.test('不支持完整报告的后端：清空只导出公共信息，全选仍发送明确名单', async () => {
    const { page, dialog, posts, collect } = await openDiagnostics(false)
    try {
      assert.equal(await dialog.getByRole('checkbox', { name: /完整系统报告/ }).count(), 0)
      await dialog.getByRole('button', { name: '清空' }).click()
      await collect()
      assert.deepEqual(posts[0], { instances: [] })
      await dialog.getByRole('button', { name: '全选' }).click()
      await collect()
      assert.deepEqual(posts[1], { instances: [0, 1, 2] })
    } finally {
      await page.close()
    }
  })

  await t.test('支持完整报告的后端：默认不收，且不能随只选关机实例的请求发送', async () => {
    const { page, dialog, posts, collect } = await openDiagnostics(true)
    try {
      const recent = dialog.getByRole('checkbox', { name: /最近启动/ })
      await recent.waitFor()
      await page.waitForFunction(() => Array.from(document.querySelectorAll('label')).some(
        (label) => label.textContent?.includes('最近启动') && label.querySelector('input')?.checked,
      ))
      const report = dialog.getByRole('checkbox', { name: /完整系统报告/ })
      assert.equal(await report.isChecked(), false)
      await collect()
      assert.deepEqual(posts[0], { instances: [0, 1] })
      await report.check()
      await collect()
      assert.deepEqual(posts[1], { instances: [0, 1], bug_report: true })
      await dialog.getByRole('checkbox', { name: /当前运行/ }).uncheck()
      assert.equal(await report.isDisabled(), true)
      assert.equal(await report.isChecked(), false)
      await collect()
      assert.deepEqual(posts[2], { instances: [1] })
    } finally {
      await page.close()
    }
  })
})
