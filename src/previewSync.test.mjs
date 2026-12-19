import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const previewPath = path.join(rootDir, 'preview', 'preview.html')
const distHtmlPath = path.join(rootDir, 'dist', 'index.html')

test('REG-M1-03: preview/preview.html is self-contained, strictly offline, and synced with panoramic bridge rework', () => {
  assert.ok(existsSync(previewPath), 'preview/preview.html must exist')
  const html = readFileSync(previewPath, 'utf8')

  // Self-contained offline guarantees: CSP, embedded favicon, zero external CDN or asset links
  assert.match(html, /Content-Security-Policy/i)
  assert.match(html, /href="data:image\/x-icon;base64,[A-Za-z0-9+/=]+"/)
  assert.doesNotMatch(html, /(?:src|href)="\.\/assets\//)
  assert.doesNotMatch(html, /<script[^>]+src="/i)
  assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"/i)
  assert.doesNotMatch(html, /https?:\/\/cdn\.tailwindcss\.com/i)
  assert.doesNotMatch(html, /https?:\/\/unpkg\.com/i)
  assert.doesNotMatch(html, /https?:\/\/fonts\.googleapis\.com/i)

  // Panoramic deep-space bridge visual rework landmarks
  assert.ok(html.includes('app-shell'), 'preview must include deep-space app shell')
  assert.ok(html.includes('nav-rail'), 'preview must include left compact navigation rail')
  assert.ok(html.includes('top-telemetry-pill'), 'preview must include top floating telemetry & search capsule')
  assert.ok(html.includes('singularity-stage'), 'preview must include central nebula planet stage')
  assert.ok(html.includes('nebula-planet-core'), 'preview must include volumetric nebula planet core')
  assert.ok(html.includes('plasma-swirl-a'), 'preview must include plasma swirl layers')
  assert.ok(html.includes('astrolabe-svg'), 'preview must include counter-rotating astrolabe SVG')
  assert.ok(html.includes('satellite-orb'), 'preview must include orbiting star-emblem satellites')
  assert.ok(html.includes('command-dock'), 'preview must include bottom obsidian glass command dock')
  assert.ok(html.includes('staging-bay'), 'preview must include right floating glass staging bay')
  assert.ok(html.includes('orbit-drawer'), 'preview must include main/satellite content drawer')

  // Must NOT include duplicate fake window controls, fabricated memory/CPU readouts, or removed UI clutter
  assert.ok(!html.includes('win11-titlebar'), 'preview must not render duplicate fake titlebar')
  assert.ok(!html.includes('winMinBtn'), 'preview must not render fake minimize button')
  assert.ok(!html.includes('winMaxBtn'), 'preview must not render fake maximize button')
  assert.ok(!html.includes('winCloseBtn'), 'preview must not render fake close button')
  assert.ok(!html.includes('42 MB'), 'preview must not show fabricated hardcoded memory figure')
  assert.ok(!html.includes('0% CPU'), 'preview must not show fabricated hardcoded CPU figure')
  assert.ok(!html.includes('rail-brand-header'), 'preview must not include removed top-left brand icon header')
  assert.ok(!html.includes('btnAddExternalFooter'), 'preview must not include removed staging footer button')
  assert.ok(html.includes('fileExtSearchInput'), 'preview must include file extension combobox search')
  assert.ok(html.includes('is-drag-passthrough'), 'preview must include OrbitDrawer drag passthrough support')

  // Lifecycle, responsive, and WebView2 drag-and-drop compliance
  assert.ok(html.includes('visibilitychange'), 'preview must include visibility pause listener')
  assert.ok(html.includes('pagehide'), 'preview must include pagehide pause listener')
  assert.ok(html.includes('application/x-universe-item'), 'preview must use custom MIME for internal drag')
  assert.ok(html.includes('max-width:680px') || html.includes('max-width: 680px'), 'preview must include <=680px responsive rules')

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
