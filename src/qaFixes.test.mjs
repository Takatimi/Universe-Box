import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { BRIDGE_ORBIT_TRACKS, computeEllipticalOrbitRadii } from './bridgeTheme.ts'
import { createEmptyStarfield, syncStarfieldViewport } from './starfieldState.ts'

test('BUG-M2-QA-02: computeEllipticalOrbitRadii keeps all 5 tracks inside narrow 340x640 and 680x720 arenas without clipping or core overlap', () => {
  const cases = [
    { label: 'desktop 1440x900', w: 860, h: 600, marginX: 40, marginY: 30, minInner: 70 },
    { label: 'narrow 680x720', w: 580, h: 270, marginX: 34, marginY: 26, minInner: 48 },
    { label: 'ultra-narrow 340x640', w: 312, h: 205, marginX: 28, marginY: 22, minInner: 32 },
    { label: 'extreme 260x180', w: 260, h: 180, marginX: 26, marginY: 20, minInner: 30 },
  ]

  for (const c of cases) {
    let prevRx = 0
    let prevRy = 0
    for (const track of BRIDGE_ORBIT_TRACKS) {
      const { rx, ry } = computeEllipticalOrbitRadii(track.radius, c.w, c.h)
      assert.ok(
        rx <= c.w / 2 - c.marginX + 1,
        `${c.label} track ${track.displayIndex}: rx=${rx} exceeds safe half-width ${c.w / 2 - c.marginX}`,
      )
      assert.ok(
        ry <= c.h / 2 - c.marginY + 1,
        `${c.label} track ${track.displayIndex}: ry=${ry} exceeds safe half-height ${c.h / 2 - c.marginY}`,
      )
      assert.ok(
        rx > c.minInner && ry > c.minInner,
        `${c.label} track ${track.displayIndex}: (rx=${rx}, ry=${ry}) encroaches central planet core ${c.minInner}`,
      )
      assert.ok(rx >= prevRx, `${c.label}: track rx must stay monotonically non-decreasing`)
      assert.ok(ry >= prevRy, `${c.label}: track ry must stay monotonically non-decreasing`)
      prevRx = rx
      prevRy = ry
    }
  }
})

test('BUG-M2-QA-02: style.css prevents <=860px flex top clipping, collapses <=520px nav rail, and allows search input shrinking', () => {
  const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8')
  assert.match(css, /@media\s*\(max-width:\s*860px\)[\s\S]*align-items:\s*flex-start/)
  assert.match(css, /@media\s*\(max-width:\s*520px\)[\s\S]*\.workspace-body\s*\{\s*flex-direction:\s*column/)
  assert.match(css, /\.telemetry-search-box\s*\{[^}]*min-width:\s*0/)
  assert.match(css, /\.telemetry-search-input\s*\{[^}]*min-width:\s*0/)
})

test('BUG-M2-QA-03: syncStarfieldViewport keeps exact same particle arrays when viewport dimensions are unchanged and remaps smoothly on real resize', () => {
  let seed = 1
  const fakeRng = () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }

  const init = syncStarfieldViewport(createEmptyStarfield(), 1100, 760, 1, fakeRng)
  assert.equal(init.resized, true)
  assert.equal(init.snapshot.pixelWidth, 1100)
  assert.equal(init.snapshot.pixelHeight, 760)
  assert.ok(init.snapshot.deepStars.length >= 40)
  assert.equal(init.snapshot.ringParticles.length, 280)

  const starsBefore = init.snapshot.deepStars
  const ringBefore = init.snapshot.ringParticles
  const firstStarSnapshot = { ...starsBefore[0] }
  const firstRingSnapshot = { ...ringBefore[0] }

  // Repeated syncs at identical viewport (e.g. during hover/drag state changes) MUST be no-ops
  for (let i = 0; i < 10; i++) {
    const same = syncStarfieldViewport(init.snapshot, 1100, 760, 1, fakeRng)
    assert.equal(same.resized, false)
    assert.strictEqual(same.snapshot, init.snapshot)
    assert.strictEqual(same.snapshot.deepStars, starsBefore)
    assert.strictEqual(same.snapshot.ringParticles, ringBefore)
    assert.deepEqual(same.snapshot.deepStars[0], firstStarSnapshot)
    assert.deepEqual(same.snapshot.ringParticles[0], firstRingSnapshot)
  }

  // Real container resize updates dimensions while preserving existing particle array references (no random flicker)
  const resized = syncStarfieldViewport(init.snapshot, 680, 720, 1, fakeRng)
  assert.equal(resized.resized, true)
  assert.equal(resized.snapshot.pixelWidth, 680)
  assert.equal(resized.snapshot.pixelHeight, 720)
  assert.strictEqual(resized.snapshot.deepStars, starsBefore)
  assert.strictEqual(resized.snapshot.ringParticles, ringBefore)
  assert.ok(resized.snapshot.deepStars.every(s => s.x >= 0 && s.x < 680 && s.y >= 0 && s.y < 720))
})

test('BUG-M2-QA-03: OrbitStage isolates canvas viewport effect from hover/drag/motion dependencies', () => {
  const src = readFileSync(new URL('./OrbitStage.tsx', import.meta.url), 'utf8')
  assert.match(
    src,
    /\},\s*\[bridgeWrapRef,\s*canvasRef\]\)/,
    'Canvas setup/resize effect must only depend on [bridgeWrapRef, canvasRef]',
  )
  assert.match(
    src,
    /controller\.syncLoop\(\)\s*\n\s*controller\.drawNow\(\)\s*\n\s*\},\s*\[motionActive,\s*dragOverTargetId,\s*hoveredSatId,\s*draggingItemId,\s*satSpecs\]\)/,
    'Hover/drag/motion effect must only call syncLoop() and drawNow() without resizing canvas',
  )
})
