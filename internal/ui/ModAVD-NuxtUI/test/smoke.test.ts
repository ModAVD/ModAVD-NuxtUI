import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { instanceProgressPercent, jobProgressPercent } from '../src/data/progress.ts'

const launchBrowser = () => chromium.launch(process.env.MODAVD_UI_TEST_CHROMIUM
  ? { executablePath: process.env.MODAVD_UI_TEST_CHROMIUM }
  : { channel: 'msedge' })

const contentSecurityPolicy =
  "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

test('renders the unified manager in clear glass and frosted materials offline, without CSP violations', async (t) => {
  const server = await preview({
    configFile: 'vite.config.ts',
    preview: { host: '127.0.0.1', port: 0, headers: { 'Content-Security-Policy': contentSecurityPolicy } },
  })
  t.after(() => server.close())
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl, 'Vite preview must expose a local URL')

  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  page.setDefaultNavigationTimeout(25000)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => {
    if (!localStorage.getItem('modavd.viewMode')) localStorage.setItem('modavd.viewMode', 'card')
  })

  const externalRequests: string[] = []
  const scriptErrors: string[] = []
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === new URL(baseUrl).origin) return route.continue()
    externalRequests.push(route.request().url())
    return route.abort()
  })
  page.on('pageerror', (error) => scriptErrors.push(error.message))
  await page.addInitScript(() => {
    const win = window as unknown as { cspViolations: string[] }
    win.cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      win.cspViolations.push(`${event.violatedDirective}: ${event.blockedURI}`)
    })
  })

  for (const material of ['glass', 'frosted'] as const) {
    for (const theme of ['light', 'dark'] as const) {
      const response = await page.goto(`${baseUrl}?material=${material}&theme=${theme}&mock=1`)
      assert.ok(response)
      assert.equal(response.status(), 200)
      assert.equal(response.headers()['content-security-policy'], contentSecurityPolicy)
      assert.equal(await page.evaluate(() => document.documentElement.dataset.material), material)
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), theme === 'dark')
      assert.equal(await page.locator('.workspace-card').first().evaluate((el) => getComputedStyle(el).backdropFilter), 'none')
      if (material === 'glass') await page.locator('filter[id^="ag-"] feImage[href]').waitFor({ state: 'attached' })
      const blurredSurfaces = await page.locator('body *').evaluateAll((nodes) =>
        nodes.filter((el) => getComputedStyle(el).backdropFilter !== 'none').length)
      assert.equal(blurredSurfaces, 1, 'only the shared navigation may filter the backdrop')
      const nav = page.getByRole('navigation', { name: '工作区导航' })
      await nav.getByRole('button', { name: '问题反馈' }).click()
      assert.equal(await nav.getByRole('button', { name: '问题反馈' }).getAttribute('aria-current'), 'page')
      await page.getByRole('heading', { name: '问题反馈与电脑检查' }).waitFor()
      await nav.getByRole('button', { name: /活动日志/ }).click()
      assert.equal(await nav.getByRole('button', { name: /活动日志/ }).getAttribute('aria-current'), 'page')
      await nav.getByRole('button', { name: '实例工作台' }).click()
      await page.getByRole('heading', { name: '模拟器实例' }).waitFor()
    }
  }

  // Verify #315 (G badge), KernelSU badge, #305 (no GLES 3.2 on card), #376/#435 (robot ADB copy notice), #427 (live screen viewer), Card/List switch
  await page.goto(`${baseUrl}?material=frosted&theme=light&mock=1`)
  assert.ok(await page.locator('[aria-label="已装 Google Play 商店"]').first().isVisible())
  assert.ok(await page.locator('[aria-label="已启用 KernelSU"]').first().isVisible())
  assert.equal(await page.getByText('GLES 3.2').count(), 0)
  await page.locator('[aria-label="复制 ADB 地址 127.0.0.1:20001"]').click()
  await page.getByText('已复制 127.0.0.1:20001').waitFor()

  // #435 + #427: click online card preview opens live ScreenViewerModal with adjustable 2-30 FPS (default 15)
  await page.locator('article [role="button"][aria-label*="实时画面"]').first().click()
  const viewerDlg = page.getByRole('dialog')
  await viewerDlg.waitFor()
  const fpsSlider = viewerDlg.locator('input[type="range"]')
  assert.equal(await fpsSlider.inputValue(), '15')
  assert.equal(await fpsSlider.getAttribute('min'), '2')
  assert.equal(await fpsSlider.getAttribute('max'), '30')
  await viewerDlg.getByRole('button', { name: '返回' }).waitFor()
  await page.keyboard.press('Escape')
  await viewerDlg.waitFor({ state: 'hidden' })

  // #435: list view keeps explicit 画面 / 关机 / 设置 buttons
  await page.getByRole('button', { name: '列表' }).click()
  await page.getByRole('button', { name: '画面' }).first().waitFor()
  await page.getByRole('button', { name: '关机' }).first().waitFor()
  await page.getByRole('button', { name: '卡片' }).click()

  // Verify #432 (整理磁盘 instead of 回收磁盘空间), #435 (关机 in ⋯), and unified Play Store + KernelSU items
  await page.locator('article button[aria-haspopup="menu"]').first().click()
  await page.getByRole('menuitem', { name: '整理磁盘' }).waitFor()
  await page.getByRole('menuitem', { name: '关机', exact: true }).waitFor()
  assert.equal(await page.getByRole('menuitem', { name: '回收磁盘空间' }).count(), 0)
  await page.getByRole('menuitem', { name: '移除 Google Play 商店…' }).waitFor()
  await page.getByRole('menuitem', { name: '导入 KernelSU 模块…' }).click()
  const ksuModDlg = page.getByRole('dialog', { name: 'KernelSU 模块管理' })
  await ksuModDlg.waitFor()
  await ksuModDlg.getByText('ReZygisk', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await ksuModDlg.waitFor({ state: 'hidden' })

  // Verify create-instance modal (including USelect dropdown inside modal and manual disk GB input)
  await page.getByRole('button', { name: '新建实例' }).first().click()
  const dialog = page.getByRole('dialog', { name: '新建模拟器实例' })
  await dialog.waitFor()
  const memTrigger = page.locator('[role="dialog"] button[role="combobox"]').first()
  await memTrigger.click()
  await page.getByRole('option', { name: '8 GB' }).click()
  assert.match((await memTrigger.textContent()) || '', /8 GB/)
  await dialog.getByRole('button', { name: '固定容量' }).click()
  await dialog.getByText('容量上限 (GB)').waitFor()
  await dialog.getByRole('button', { name: '立即创建实例' }).click()
  await dialog.waitFor({ state: 'hidden' })

  // Verify #381 deep links (?open=check -> diagnostics + unified optional components (Play Store + KernelSU) + #379 fetch modal + #316 collect modal)
  await page.goto(`${baseUrl}?material=glass&theme=light&mock=1&open=check`)
  await page.getByText('问题反馈与电脑检查').waitFor()
  await page.getByText('Google Play 商店服务').waitFor()
  await page.getByText('KernelSU 组件（实验）').waitFor()
  await page.getByRole('button', { name: '补全组件…' }).click()
  const fetchDlg = page.getByRole('dialog', { name: '补全组件' })
  await fetchDlg.waitFor()
  await page.keyboard.press('Escape')
  await fetchDlg.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '收集问题信息…' }).click()
  const collectDlg = page.getByRole('dialog', { name: '收集问题信息' })
  await collectDlg.waitFor()
  await page.keyboard.press('Escape')
  await collectDlg.waitFor({ state: 'hidden' })

  // Verify #428 concise Settings modal + source toggle (CDK only on Mirror 酱) + toast z-index above dialog
  await page.goto(`${baseUrl}?material=frosted&theme=dark&mock=1&open=update`)
  const settingsDlg = page.getByRole('dialog', { name: '设置' })
  await settingsDlg.waitFor()
  await settingsDlg.getByText('当前版本').waitFor()
  await settingsDlg.getByText('最新版本').waitFor()
  assert.equal(await settingsDlg.locator('input[type="password"]').count(), 0)
  await settingsDlg.getByRole('button', { name: 'Mirror 酱' }).click()
  await settingsDlg.locator('input[type="password"]').waitFor()
  await settingsDlg.getByRole('button', { name: 'GitHub' }).click()
  await settingsDlg.getByRole('button', { name: '检查更新' }).click()
  const notice = page.locator('[role="status"]').first()
  await notice.waitFor()
  const noticeZ = await notice.evaluate((el) => Number(getComputedStyle(el).zIndex))
  const dlgZ = await settingsDlg.evaluate((el) => Number(getComputedStyle(el).zIndex))
  assert.ok(noticeZ > dlgZ, `expected toast z-index (${noticeZ}) > dialog z-index (${dlgZ})`)

  // Settings changes material without replacing the active workspace or clearing its search.
  await page.goto(`${baseUrl}?mock=1`)
  assert.equal(await page.evaluate(() => document.documentElement.dataset.material), 'glass')
  const preservedSearch = page.getByRole('textbox', { name: '搜索模拟器实例' })
  await preservedSearch.fill('明日方舟')
  await page.getByRole('button', { name: /^设置/ }).first().click()
  const materialSettings = page.getByRole('dialog', { name: '设置' })
  await materialSettings.getByRole('button', { name: '磨砂' }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.material), 'frosted')
  await page.keyboard.press('Escape')
  assert.equal(await preservedSearch.inputValue(), '明日方舟')
  await page.reload()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.material), 'frosted')

  // Verify readable layout and working controls at narrow frameless window widths.
  await page.setViewportSize({ width: 680, height: 680 })
  // Verify frameless window controls: hidden in normal browser, visible in frameless host
  assert.equal(await page.getByRole('button', { name: '最小化' }).count(), 0)
  for (const material of ['glass', 'frosted'] as const) {
    await page.goto(`${baseUrl}?material=${material}&theme=light&mock=1&frameless=1`)
    assert.ok(await page.getByRole('button', { name: '最小化' }).isVisible())
    assert.ok(await page.getByRole('button', { name: '最大化' }).isVisible())
    assert.ok(await page.getByRole('button', { name: '关闭' }).isVisible())
    const logo = await page.getByRole('button', { name: 'ModAVD' }).boundingBox()
    const close = await page.getByRole('button', { name: '关闭' }).boundingBox()
    assert.ok(logo && close && logo.x + logo.width < close.x && close.x + close.width <= 680)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 680)
    const search = page.getByRole('textbox', { name: '搜索模拟器实例' })
    await search.fill('no-matching-instance')
    await page.getByText('显示 0 / 6 台').waitFor()
    await search.clear()
  }

  assert.deepEqual(await page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations), [])
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(scriptErrors, [])
})

test('normalizes per-mille boot status separately from setup and creation percentages', () => {
  assert.equal(instanceProgressPercent(1000, 20, undefined), 100)
  assert.equal(instanceProgressPercent(680, undefined, undefined), 68)
  assert.equal(instanceProgressPercent(50, 99, undefined), 5)
  assert.equal(instanceProgressPercent(999, undefined, undefined), 99.9)
  assert.equal(instanceProgressPercent(0, 37, undefined), 37)
  assert.equal(instanceProgressPercent(undefined, undefined, 68), 68)
  assert.equal(instanceProgressPercent(NaN, -3, undefined), 0)
  assert.equal(jobProgressPercent(700, 1000, false), 70)
  assert.equal(jobProgressPercent(17, 20, false), 85)
  assert.equal(jobProgressPercent(1200, 1000, false), 100)
})

test('renders live boot progress and restores the card after a rejected start', async (t) => {
  const server = await preview({
    configFile: 'vite.config.ts',
    preview: { host: '127.0.0.1', port: 0, headers: { 'Content-Security-Policy': contentSecurityPolicy } },
  })
  const browser = await launchBrowser()
  t.after(async () => { await browser.close(); await server.close() })
  const page = await browser.newPage()
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl)
  let rejected = 0
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/instances') return route.fulfill({ json: { instances: [
      { index: 1, title: '启动中实例', busy: 'starting', boot_progress: 680 },
      { index: 2, title: '新建中实例', status: 'creating', creation_progress: 37 },
      { index: 3, title: '离线实例', status: 'offline' },
      { index: 4, title: '正在连接实例', busy: 'starting' },
    ] } })
    if (path === '/api/instances/3/start') {
      rejected++
      return route.fulfill({ status: 409, json: { error: { message: '测试：后端拒绝开机' } } })
    }
    if (path === '/api/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    return route.fulfill({ json: {} })
  })
  await page.goto(baseUrl)
  await page.getByRole('button', { name: '卡片', exact: true }).click()
  const starting = page.locator('article').filter({ has: page.getByRole('heading', { name: '启动中实例' }) })
  await starting.getByText('正在开机 · 68%').waitFor()
  assert.equal(await starting.getByText('680%', { exact: false }).count(), 0)
  const creating = page.locator('article').filter({ has: page.getByRole('heading', { name: '新建中实例' }) })
  await creating.getByText('正在新建实例 · 37%').waitFor()
  const unknown = page.locator('article').filter({ has: page.getByRole('heading', { name: '正在连接实例' }) })
  assert.equal(await unknown.getByRole('progressbar').getAttribute('aria-valuenow'), null)
  const offline = page.locator('article').filter({ has: page.getByRole('heading', { name: '离线实例' }) })
  await offline.getByRole('button', { name: '开机', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '测试：后端拒绝开机' }).waitFor()
  assert.equal(rejected, 1)
  await offline.getByRole('button', { name: '开机', exact: true }).waitFor()
})

test('default liquid glass refracts real backdrop pixels; frosted and reduced-transparency remain available', async (t) => {
  const server = await preview({
    configFile: 'vite.config.ts',
    preview: { host: '127.0.0.1', port: 0, headers: { 'Content-Security-Policy': contentSecurityPolicy } },
  })
  const browser = await launchBrowser()
  t.after(async () => { await browser.close(); await server.close() })
  const page = await browser.newPage({ viewport: { width: 1080, height: 800 } })
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl)
  await page.goto(`${baseUrl}?mock=1&theme=light`)
  const lens = page.locator('.workspace-nav-lens[data-refractive="true"]')
  await lens.waitFor()
  await page.locator('filter[id^="ag-"] feImage[href]').waitFor({ state: 'attached' })
  assert.equal(await page.evaluate(() => document.documentElement.dataset.material), 'glass')
  await page.evaluate(() => {
    document.body.style.backgroundImage = 'repeating-linear-gradient(0deg, #dc180c 0 9px, #0c25dc 9px 18px)'
  })
  const box = await lens.boundingBox()
  assert.ok(box)
  const clip = { x: Math.ceil(box.x), y: Math.ceil(box.y), width: Math.floor(box.width), height: Math.floor(box.height) }
  const refracted = await page.screenshot({ clip })
  const filters = page.locator('filter[id^="ag-"] feDisplacementMap')
  await filters.evaluateAll((elements) => elements.forEach((element) => element.setAttribute('scale', '0')))
  const flat = await page.screenshot({ clip })

  // An accepted CSS filter string is not evidence of an optical effect. Compare
  // backdrop pixels with the same tint, layout and SVG graph, but zero displacement.
  const changed = await page.evaluate(async ([before, after]) => {
    async function decode(base64: string): Promise<Uint8ClampedArray> {
      const img = new Image()
      img.src = 'data:image/png;base64,' + base64
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, img.width, img.height).data
    }
    const a = await decode(before)
    const b = await decode(after)
    let changed = 0
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 18) changed++
    }
    return changed
  }, [flat.toString('base64'), refracted.toString('base64')])
  assert.ok(changed > 80, `expected visible refraction, got ${changed} changed pixels`)
  t.diagnostic(`${changed} backdrop pixels moved under the default lens (versus scale=0)`)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })
  assert.equal(await lens.locator('.ag-refract').evaluate((el) => getComputedStyle(el).backdropFilter), 'none')
  await cdp.send('Emulation.setEmulatedMedia', { features: [] })
  await cdp.detach()
  await page.goto(`${baseUrl}?mock=1&material=frosted`)
  assert.equal(await page.locator('.workspace-nav-lens').evaluate((el) => getComputedStyle(el).backdropFilter), 'blur(6px)')
  assert.equal(await page.locator('filter[id^="ag-"]').count(), 0)
})

test('a fresh desktop opens the instance console and fetches only its selected preview', async (t) => {
  const server = await preview({
    configFile: 'vite.config.ts',
    preview: { host: '127.0.0.1', port: 0, headers: { 'Content-Security-Policy': contentSecurityPolicy } },
  })
  const browser = await launchBrowser()
  t.after(async () => { await browser.close(); await server.close() })
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  await page.clock.install()
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl)
  const requests: number[] = []
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/instances') return route.fulfill({ json: { instances: [
      { index: 1, title: '实例 A', status: 'online', running: true },
      { index: 2, title: '实例 B', status: 'online', running: true },
      { index: 3, title: '实例 C', status: 'online', running: true },
    ] } })
    const shot = path.match(/^\/api\/instances\/(\d+)\/screenshot$/)
    if (shot) {
      requests.push(Number(shot[1]))
      return route.fulfill({ status: 204 })
    }
    if (path === '/api/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    return route.fulfill({ json: {} })
  })
  async function waitForPreview(index: number): Promise<void> {
    if (requests.includes(index)) return
    const response = page.waitForResponse((res) => res.url().endsWith(`/api/instances/${index}/screenshot`), { timeout: 10000 })
    await Promise.all([response, page.clock.runFor(1250)])
  }
  await page.goto(baseUrl)
  const overview = page.getByRole('complementary', { name: '所选实例概览' })
  await overview.getByRole('heading', { name: '实例 A' }).waitFor()
  await waitForPreview(1)
  assert.deepEqual([...new Set(requests)], [1])

  await page.getByRole('button', { name: '实例 B', exact: true }).press('Enter')
  await overview.getByRole('heading', { name: '实例 B' }).waitFor()
  await waitForPreview(2)
  assert.deepEqual([...new Set(requests)], [1, 2])

  await page.getByRole('textbox', { name: '搜索模拟器实例' }).fill('实例 C')
  await overview.getByRole('heading', { name: '实例 C' }).waitFor()
  await waitForPreview(3)
  assert.deepEqual([...new Set(requests)], [1, 2, 3])
  await page.getByRole('textbox', { name: '搜索模拟器实例' }).clear()

  await page.getByRole('button', { name: '卡片', exact: true }).click()
  assert.equal(await page.locator('article').count(), 3)
  assert.equal(await overview.count(), 0)
  await page.reload()
  assert.equal(await page.getByRole('button', { name: '卡片', exact: true }).getAttribute('aria-pressed'), 'true')
})
