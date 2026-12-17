import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startBrowserPreview } from './browser-preview.ts'

test('诊断弹窗向管理器提交明确的实例选择，完整报告需单独授权', async (t) => {
  const { browser, baseUrl } = await startBrowserPreview(t)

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

test('the list and cards respect backend readiness and distinguish stale diagnostic results', async (t) => {
  const { browser, baseUrl } = await startBrowserPreview(t)
  const page = await browser.newPage()
  const unknownDisk = { id: 'disk', title: '磁盘容量', ok: null, blocking: true }
  const screen = page.getByRole('button', { name: '开机 环境测试实例', exact: true })
  const refresh = page.getByRole('button', { name: '重新检查', exact: true })
  const navigate = page.getByRole('navigation', { name: '工作区导航' })
  let checkScenario: 'ready' | 'blocked' | 'error' = 'ready'
  let starts = 0
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/instances') return route.fulfill({ json: { instances: [
      { index: 1, title: '环境测试实例', status: 'offline' },
    ] } })
    if (path === '/api/check') {
      if (checkScenario === 'error') return route.fulfill({ status: 503, json: { error: { message: '测试：检查不可用' } } })
      return route.fulfill({ json: { ready: checkScenario === 'ready', items: [unknownDisk] } })
    }
    if (path === '/api/instances/1/start') {
      starts++
      return route.fulfill({ status: 409, json: { error: { message: '测试：不实际启动' } } })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto(`${baseUrl}?view=diagnostics`)
  await page.getByText('发现 1 项环境检查未通过或待确认', { exact: true }).waitFor()
  await navigate.getByRole('button', { name: '实例工作台' }).click()
  await page.getByRole('button', { name: '卡片', exact: true }).click()
  const attempted = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/instances/1/start')
  await screen.click()
  await attempted
  await page.getByRole('status').filter({ hasText: '测试：不实际启动' }).waitFor()

  checkScenario = 'blocked'
  await navigate.getByRole('button', { name: /问题反馈/ }).click()
  const refreshed = page.waitForResponse((res) => new URL(res.url()).searchParams.has('refresh'))
  await refresh.click()
  await refreshed
  await navigate.getByRole('button', { name: '实例工作台' }).click()
  await page.getByRole('alert').getByText(/暂无法正常开机/).waitFor()
  await screen.click()
  await refresh.waitFor()
  await navigate.getByRole('button', { name: '实例工作台' }).click()
  await page.getByRole('button', { name: '列表', exact: true }).click()
  await page.getByRole('button', { name: '开机', exact: true }).click()
  await refresh.waitFor()
  assert.equal(starts, 1)

  checkScenario = 'error'
  await refresh.click()
  await page.getByText('结果已过期', { exact: true }).waitFor()
  await page.getByText(/下方为上一次结果/).waitFor()
})
