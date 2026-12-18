import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const previewPath = path.join(rootDir, 'preview', 'preview.html')
const distHtmlPath = path.join(rootDir, 'dist', 'index.html')

test('REG-M1-03: preview/preview.html is self-contained and synced with multi-orbit deep-space implementation', () => {
  assert.ok(existsSync(previewPath), 'preview/preview.html must exist')
  const html = readFileSync(previewPath, 'utf8')

  // Self-contained offline guarantees: CSP, embedded favicon, no external asset links
  assert.match(html, /Content-Security-Policy/i)
  assert.match(html, /href="data:image\/x-icon;base64,[A-Za-z0-9+/=]+"/)
  assert.doesNotMatch(html, /(?:src|href)="\.\/assets\//)
  assert.doesNotMatch(html, /<script[^>]+src="/i)
  assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"/i)

  // Must reflect the new multi-orbit + deep-space planet + pause lifecycle + responsive CSS
  assert.ok(html.includes('orbit-track'), 'preview must include multi-orbit tracks')
  assert.ok(html.includes('planet-rig'), 'preview must include deep-space planet rig')
  assert.ok(html.includes('star-ring'), 'preview must include central star ring')
  assert.ok(html.includes('terminator'), 'preview must include 3D day/night terminator')
  assert.ok(html.includes('visibilitychange'), 'preview must include visibility pause listener')
  assert.ok(html.includes('pagehide'), 'preview must include pagehide pause listener')
  assert.ok(html.includes('max-width:680px') || html.includes('max-width: 680px'), 'preview must include <=680px responsive rules')

  // Must reflect M2 features (multi-star switcher, search palette, missing external badge, config panel)
  assert.ok(html.includes('star-switcher'), 'preview must include M2 multi-star switcher')
  assert.ok(html.includes('palette-card'), 'preview must include M2 offline pinyin search palette')
  assert.ok(html.includes('missing-badge'), 'preview must include M2 missing external item badge')
  assert.ok(html.includes('config-panel'), 'preview must include M2 planet config panel')

  // Must not contain the obsolete single-ring preview CSS
  assert.ok(!html.includes('border:1px solid #81d9ff38'), 'preview must not contain stale single-ring CSS')

  // When dist/ is present, preview/preview.html must match the latest dist/ CSS and JS bundles
  if (existsSync(distHtmlPath)) {
    const distHtml = readFileSync(distHtmlPath, 'utf8')
    const cssMatch = distHtml.match(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/i)
    const jsMatch = distHtml.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/i)
    assert.ok(cssMatch && jsMatch, 'dist/index.html must reference built CSS and JS')

    const normalizedHtml = html.replace(/\r\n/g, '\n')
    const cssText = readFileSync(path.resolve(rootDir, 'dist', cssMatch[1]), 'utf8').replace(/\r\n/g, '\n').trim()
    const jsText = readFileSync(path.resolve(rootDir, 'dist', jsMatch[1]), 'utf8').replace(/\r\n/g, '\n').trim()
    assert.ok(normalizedHtml.includes(cssText), 'preview/preview.html CSS must match latest dist/ CSS')
    assert.ok(normalizedHtml.includes(jsText), 'preview/preview.html JS must match latest dist/ JS')
  }
})
