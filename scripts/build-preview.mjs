import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const distDir = path.join(rootDir, 'dist')
const distHtmlPath = path.join(distDir, 'index.html')
const outPath = path.join(rootDir, 'preview', 'preview.html')

function extractAttr(html, regex, label) {
  const match = html.match(regex)
  if (!match || !match[1]) {
    throw new Error(`Could not locate ${label} in ${distHtmlPath}`)
  }
  return match[1]
}

function resolveDistAsset(relPath) {
  const cleaned = relPath.replace(/^\.\//, '')
  const resolved = path.resolve(distDir, cleaned)
  if (!resolved.startsWith(distDir)) {
    throw new Error(`Refusing to read asset outside dist/: ${relPath}`)
  }
  return resolved
}

function escapeInlineTag(content, tagName) {
  return content.replace(new RegExp(`</${tagName}`, 'gi'), `<\\/${tagName}`)
}

const distHtml = readFileSync(distHtmlPath, 'utf8')
const iconRel = extractAttr(distHtml, /<link[^>]+rel="icon"[^>]+href="([^"]+)"/i, 'icon link')
const cssRel = extractAttr(distHtml, /<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/i, 'stylesheet link')
const jsRel = extractAttr(distHtml, /<script[^>]+type="module"[^>]+src="([^"]+)"/i, 'module script')

const iconB64 = readFileSync(resolveDistAsset(iconRel)).toString('base64')
const cssText = escapeInlineTag(readFileSync(resolveDistAsset(cssRel), 'utf8').trim(), 'style')
const jsText = escapeInlineTag(readFileSync(resolveDistAsset(jsRel), 'utf8').trim(), 'script')

const demoBootstrap = [
  '(function(){',
  'if(new URLSearchParams(location.search).get("mock")==="1")return;',
  'if("pywebview"in window||(window.chrome&&window.chrome.webview))return;',
  'var base=location.href.split("#")[0];',
  'var sep=base.indexOf("?")===-1?"?":"&";',
  'location.replace(base+sep+"mock=1"+location.hash);',
  '})();',
].join('')

const output = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<title>Universe Box - 本地预览</title>',
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">',
  `<link rel="icon" type="image/x-icon" href="data:image/x-icon;base64,${iconB64}">`,
  `<style>${cssText}</style>`,
  '</head>',
  '<body>',
  '<div id="root"></div>',
  `<script>${demoBootstrap}</script>`,
  `<script type="module">${jsText}</script>`,
  '</body>',
  '</html>',
  '',
].join('\n')

mkdirSync(path.dirname(outPath), { recursive: true })
writeFileSync(outPath, output, 'utf8')
console.log(`Synced ${path.relative(rootDir, outPath)} (${Buffer.byteLength(output, 'utf8')} bytes) from dist/`)
