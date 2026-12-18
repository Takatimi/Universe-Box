import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { deriveSolarSystem, PLANET_BASE_DIAMETER_CQW, SUN_RADIUS_CQW } from './orbitLayout.ts'

const orbitCss = readFileSync(new URL('./orbit.css', import.meta.url), 'utf8')
const styleCss = readFileSync(new URL('./style.css', import.meta.url), 'utf8')

function clamp(min, val, max) {
  return Math.min(max, Math.max(min, val))
}

function simulateLayout(viewportWidth, viewportHeight) {
  const isCompact = viewportWidth <= 680
  const skyWidth = isCompact
    ? viewportWidth
    : viewportWidth - clamp(300, viewportWidth * 0.3, 400)
  const skyHeight = isCompact ? Math.max(340, viewportHeight * 0.52) : viewportHeight
  const headerH = isCompact ? 48 : 68
  const footerH = isCompact ? 36 : 58
  const stageWidth = skyWidth
  const stageHeight = skyHeight - headerH - footerH
  const systemSize = isCompact
    ? Math.min(stageWidth * 0.82, stageHeight * 0.78)
    : Math.min(stageWidth * 0.84, stageHeight * 0.82)
  const cqw = systemSize / 100
  const sunDiameter = systemSize * (SUN_RADIUS_CQW * 2 / 100)
  const sunRadius = sunDiameter / 2
  const compactControls = isCompact || systemSize <= 340
  const captionFont = compactControls ? 10 : 13
  const captionLineHeight = compactControls ? 1.1 : 1.25
  const captionHeight = captionFont * captionLineHeight
  const captionMaxWidth = compactControls ? 72 : 96
  const sunCaptionTopRatio = compactControls ? 0.94 : 0.98
  const satCaptionTopRatio = compactControls ? 0.96 : 0.98

  function planetRadiusPx(sizeScale) {
    const base = compactControls
      ? clamp(14, PLANET_BASE_DIAMETER_CQW * cqw, 26)
      : clamp(30, PLANET_BASE_DIAMETER_CQW * cqw, 58)
    return (base * sizeScale) / 2
  }

  return {
    stageWidth,
    stageHeight,
    systemSize,
    systemRadius: systemSize / 2,
    cqw,
    sunRadius,
    sunCaptionBottom: -sunRadius + sunDiameter * sunCaptionTopRatio + captionHeight,
    captionHeight,
    captionMaxWidth,
    satCaptionTopRatio,
    planetRadiusPx,
  }
}

test('REG-M1-04: orbit.css and style.css define compact <=680px responsive guards and overflow protection', () => {
  assert.match(orbitCss, /@media\s*\(max-width:\s*680px\)/)
  assert.match(orbitCss, /@container\s*\(max-width:\s*340px\)/)
  assert.match(orbitCss, /width:\s*calc\(clamp\(14px,\s*7\.4cqw,\s*26px\)\s*\*\s*var\(--planet-scale,\s*1\)\)/)
  assert.match(orbitCss, /\.sun\s*\{\s*width:\s*19%;/)
  assert.match(styleCss, /overflow-x:\s*hidden/)
  assert.match(styleCss, /\.stage\s*\{[^}]*overflow:\s*hidden/)
})

test('REG-M1-04: small viewports (<=680px) have zero overlap with star, zero inter-orbit overlap, and zero overflow', () => {
  const satellites = deriveSolarSystem([
    { id: 'work' },
    { id: 'tools' },
    { id: 'media' },
    { id: 'files' },
  ]).sort((a, b) => a.radiusCqw - b.radiusCqw)

  const viewports = [
    [1280, 800],
    [680, 640],
    [480, 640],
    [360, 640],
    [320, 568],
  ]

  for (const [vw, vh] of viewports) {
    const metrics = simulateLayout(vw, vh)

    // 1. Inner satellite clears both central star and central star caption
    const inner = satellites[0]
    const innerCenter = inner.radiusCqw * metrics.cqw
    const innerSatR = metrics.planetRadiusPx(inner.sizeScale)
    assert.ok(
      innerCenter - innerSatR > metrics.sunRadius,
      `Viewport ${vw}x${vh}: inner orbit overlaps star (${innerCenter - innerSatR} <= ${metrics.sunRadius})`,
    )
    assert.ok(
      innerCenter - innerSatR > metrics.sunCaptionBottom,
      `Viewport ${vw}x${vh}: inner orbit overlaps star caption (${innerCenter - innerSatR} <= ${metrics.sunCaptionBottom})`,
    )

    // 2. Adjacent orbits have strictly positive radial clearance
    for (let i = 1; i < satellites.length; i++) {
      const prev = satellites[i - 1]
      const curr = satellites[i]
      const centerDist = (curr.radiusCqw - prev.radiusCqw) * metrics.cqw
      const sumRadii = metrics.planetRadiusPx(prev.sizeScale) + metrics.planetRadiusPx(curr.sizeScale)
      assert.ok(
        centerDist > sumRadii,
        `Viewport ${vw}x${vh}: ${prev.id} & ${curr.id} overlap (${centerDist} <= ${sumRadii})`,
      )
    }

    // 3. Outer satellite stays inside .system and its caption stays inside .stage (no footer/horizontal overflow)
    const outer = satellites[satellites.length - 1]
    const outerCenter = outer.radiusCqw * metrics.cqw
    const outerSatR = metrics.planetRadiusPx(outer.sizeScale)
    assert.ok(
      outerCenter + outerSatR < metrics.systemRadius,
      `Viewport ${vw}x${vh}: outer orbit overflows .system (${outerCenter + outerSatR} >= ${metrics.systemRadius})`,
    )
    const outerCaptionBottom =
      outerCenter - outerSatR + outerSatR * 2 * metrics.satCaptionTopRatio + metrics.captionHeight
    assert.ok(
      outerCaptionBottom < metrics.stageHeight / 2,
      `Viewport ${vw}x${vh}: outer caption overflows .stage into footer (${outerCaptionBottom} >= ${metrics.stageHeight / 2})`,
    )
    assert.ok(
      outerCenter + metrics.captionMaxWidth / 2 < metrics.stageWidth / 2,
      `Viewport ${vw}x${vh}: outer caption overflows horizontally (${outerCenter + metrics.captionMaxWidth / 2} >= ${metrics.stageWidth / 2})`,
    )
  }
})
