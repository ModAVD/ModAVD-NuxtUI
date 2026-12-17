import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startBrowserPreview } from './browser-preview.ts'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

test('component downloads require the license for the current mirror, even with out-of-order responses', async (t) => {
  const { browser, baseUrl } = await startBrowserPreview(t)
  const page = await browser.newPage()
  const mirrorA = 'https://mirror-a.example.test/android'
  const mirrorB = 'https://mirror-b.example.test/android'
  const mirrorC = 'https://mirror-c.example.test/android'
  const hashB = 'b'.repeat(64)
  const payloads: unknown[] = []
  const slow = deferred()
  const pending = deferred()
  let appliedB = false
  t.after(() => slow.resolve())

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/instances') return route.fulfill({ json: { instances: [] } })
    if (url.pathname === '/api/components/source') {
      return route.fulfill({ json: { source: 'custom', mirror_urls: [mirrorA] } })
    }
    if (url.pathname === '/api/components/license') {
      const mirror = url.searchParams.get('mirror_urls') ?? ''
      if (mirror === mirrorA) {
        pending.resolve()
        await slow.promise
      } else if (mirror === mirrorB) {
        appliedB = true
      }
      return route.fulfill({
        json: { license: `Terms: ${mirror}`, license_source: mirror, license_sha256: mirror === mirrorB ? hashB : 'a'.repeat(64) },
      })
    }
    if (url.pathname === '/api/components/fetch') {
      payloads.push(route.request().postDataJSON())
      return route.fulfill({ status: 202, json: { id: 'job-1' } })
    }
    return route.fulfill({ json: {} })
  })

  await page.goto(`${baseUrl}?view=diagnostics&dialog=components-fetch`)
  const dialog = page.getByRole('dialog', { name: '补全组件' })
  const input = dialog.getByRole('textbox', { name: '自定义镜像地址' })
  const agreed = dialog.getByRole('checkbox', { name: '我已阅读并同意上述 Android 软件开发套件许可协议' })
  const download = dialog.getByRole('button', { name: '同意并下载' })
  await Promise.race([
    pending.promise,
    page.waitForResponse((res) => new URL(res.url()).pathname === '/api/components/license', { timeout: 8000 }),
  ])
  assert.equal(await agreed.isDisabled(), true)
  await input.fill(mirrorB)
  await input.blur()
  await dialog.getByText(`Terms: ${mirrorB}`, { exact: true }).waitFor()
  assert.equal(appliedB, true)
  const stale = page.waitForResponse((res) => new URL(res.url()).searchParams.get('mirror_urls') === mirrorA)
  slow.resolve()
  await stale
  await dialog.getByText(`Terms: ${mirrorB}`, { exact: true }).waitFor()
  await agreed.check()
  assert.equal(await download.isEnabled(), true)
  await input.fill(mirrorC)
  assert.equal(await agreed.isChecked(), false)
  assert.equal(await download.isDisabled(), true)
  await input.fill(mirrorB)
  await input.blur()
  await dialog.getByText(`Terms: ${mirrorB}`, { exact: true }).waitFor()
  await agreed.check()
  const done = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/components/fetch')
  await download.click()
  await done
  assert.deepEqual(payloads, [{ accept_license: true, source: 'custom', license_sha256: hashB,
    play_store: false, mirror_urls: [mirrorB] }])
})
