import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { chromium, type Browser } from 'playwright-core'
import { preview } from 'vite'

export const contentSecurityPolicy =
  "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

export function launchChromium(): Promise<Browser> {
  const executablePath = process.env.MODAVD_UI_TEST_CHROMIUM
  return chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' })
}

export async function startBrowserPreview(t: TestContext) {
  const server = await preview({
    configFile: 'vite.config.ts',
    preview: { host: '127.0.0.1', port: 0, headers: { 'Content-Security-Policy': contentSecurityPolicy } },
  })
  let browser: Browser | undefined
  // Register before launching: a missing browser must not leave Vite holding the process open.
  t.after(async () => {
    try {
      await browser?.close()
    } finally {
      await server.close()
    }
  })
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl, 'Vite preview must expose a local URL')
  browser = await launchChromium()
  return { browser, baseUrl }
}
