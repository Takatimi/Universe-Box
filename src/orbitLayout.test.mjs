import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deriveCelestialBody,
  deriveSolarSystem,
  hashId,
  MAX_ORBIT_PERIOD_SEC,
  MAX_ORBIT_RADIUS_CQW,
  MAX_PLANET_SIZE_SCALE,
  MIN_ORBIT_PERIOD_SEC,
  MIN_ORBIT_RADIUS_CQW,
  MIN_PLANET_SIZE_SCALE,
  minOrbitSeparationCqw,
  ORBIT_LANES,
  PLANET_BASE_DIAMETER_CQW,
  SUN_RADIUS_CQW,
} from './orbitLayout.ts'

test('main star is always centered at radius 0 with isStar=true', () => {
  const star = deriveCelestialBody('main')
  assert.equal(star.isStar, true)
  assert.equal(star.radiusCqw, 0)
  assert.equal(star.periodSec, 0)
  assert.equal(star.phaseDeg, 0)
})

test('deriveCelestialBody is strictly deterministic for the same ID', () => {
  for (const id of ['work', 'tools', 'media', 'files', 'custom-project-42', '中文目标']) {
    const a = deriveCelestialBody(id)
    const b = deriveCelestialBody(id)
    assert.deepEqual(a, b)
    assert.equal(hashId(id), hashId(id))
  }
})

test('adding, removing, or reordering targets never causes existing planets to jump orbits', () => {
  const baseline = [
    { id: 'main' },
    { id: 'work' },
    { id: 'tools' },
    { id: 'media' },
    { id: 'files' },
  ]
  const baseMap = new Map(deriveSolarSystem(baseline).map(b => [b.id, b]))

  // Reordered list
  const reordered = [
    { id: 'files' },
    { id: 'media' },
    { id: 'main' },
    { id: 'work' },
    { id: 'tools' },
  ]
  for (const body of deriveSolarSystem(reordered)) {
    assert.deepEqual(body, baseMap.get(body.id))
  }

  // Deletion (remove tools and media)
  const trimmed = [{ id: 'main' }, { id: 'work' }, { id: 'files' }]
  for (const body of deriveSolarSystem(trimmed)) {
    assert.deepEqual(body, baseMap.get(body.id))
  }

  // Addition (insert new targets before and after)
  const expanded = [
    { id: 'alpha' },
    { id: 'main' },
    { id: 'work' },
    { id: 'beta' },
    { id: 'tools' },
    { id: 'media' },
    { id: 'files' },
    { id: 'gamma' },
  ]
  for (const body of deriveSolarSystem(expanded)) {
    if (baseMap.has(body.id)) {
      assert.deepEqual(body, baseMap.get(body.id))
    }
  }
})

test('default M1 satellites occupy distinct, well-separated orbits with Kepler-ordered speeds', () => {
  const satellites = deriveSolarSystem([
    { id: 'work' },
    { id: 'tools' },
    { id: 'media' },
    { id: 'files' },
  ])

  const sortedByRadius = [...satellites].sort((a, b) => a.radiusCqw - b.radiusCqw)
  for (let i = 0; i < sortedByRadius.length; i++) {
    const s = sortedByRadius[i]
    assert.equal(s.isStar, false)
    assert.ok(s.radiusCqw >= MIN_ORBIT_RADIUS_CQW && s.radiusCqw <= MAX_ORBIT_RADIUS_CQW)
    assert.ok(s.periodSec >= MIN_ORBIT_PERIOD_SEC * 0.95 && s.periodSec <= MAX_ORBIT_PERIOD_SEC * 1.05)
    assert.ok(s.phaseDeg >= 0 && s.phaseDeg < 360)
    if (i > 0) {
      const prev = sortedByRadius[i - 1]
      // Clearly separated concentric orbits exceeding worst-case combined hit radii
      const combinedHitRadius = (PLANET_BASE_DIAMETER_CQW * (prev.sizeScale + s.sizeScale)) / 2
      assert.ok(
        s.radiusCqw - prev.radiusCqw > combinedHitRadius,
        `Expected radial separation > ${combinedHitRadius}cqw between ${prev.id} and ${s.id}, got ${s.radiusCqw - prev.radiusCqw}`,
      )
      // Outer orbit has a longer period (slower angular velocity) than inner orbit
      assert.ok(
        s.periodSec > prev.periodSec,
        `Expected outer planet ${s.id} (${s.periodSec}s) to orbit slower than inner ${prev.id} (${prev.periodSec}s)`,
      )
    }
  }

  // Distinct visual archetypes across default M1 satellites
  const archetypes = new Set(satellites.map(s => (!s.isStar ? s.archetype : null)))
  assert.equal(archetypes.size, 4)
})

test('all derived parameters remain within safe visual bounds across diverse synthetic IDs', () => {
  const ids = Array.from({ length: 120 }, (_, i) => `target-${i}-${(i * 7919).toString(16)}`)
  const radii = new Set()
  let ringedCount = 0

  for (const id of ids) {
    const body = deriveCelestialBody(id)
    assert.equal(body.isStar, false)
    assert.ok(body.radiusCqw >= MIN_ORBIT_RADIUS_CQW && body.radiusCqw <= MAX_ORBIT_RADIUS_CQW)
    assert.ok(body.periodSec >= MIN_ORBIT_PERIOD_SEC * 0.95 && body.periodSec <= MAX_ORBIT_PERIOD_SEC * 1.05)
    assert.ok(body.phaseDeg >= 0 && body.phaseDeg < 360)
    assert.ok(body.sizeScale >= MIN_PLANET_SIZE_SCALE && body.sizeScale <= MAX_PLANET_SIZE_SCALE)
    assert.ok(Math.abs(body.ringTiltDeg) >= 10 && Math.abs(body.ringTiltDeg) <= 22)
    assert.ok(body.surfaceTiltDeg >= -26 && body.surfaceTiltDeg <= 26)
    radii.add(body.radiusCqw)
    if (body.hasRing) ringedCount++
  }

  // All concentric lanes are populated and ring presence is balanced
  assert.equal(radii.size, ORBIT_LANES.length, `Expected all ${ORBIT_LANES.length} lanes populated, got ${radii.size}`)
  assert.ok(ringedCount > 15 && ringedCount < 90, `Unexpected ring count: ${ringedCount}`)
})

function assertZeroCollisions(satellites) {
  for (const s of satellites) {
    assert.equal(s.isStar, false)
    const halfDia = (PLANET_BASE_DIAMETER_CQW * s.sizeScale) / 2
    // Must stay clear of central star and inside .system (radius = 50cqw)
    assert.ok(
      s.radiusCqw - halfDia > SUN_RADIUS_CQW,
      `Inner edge of ${s.id} (${s.radiusCqw - halfDia}cqw) overlaps central star (${SUN_RADIUS_CQW}cqw)`,
    )
    assert.ok(
      s.radiusCqw + halfDia < 50,
      `Outer edge of ${s.id} (${s.radiusCqw + halfDia}cqw) overflows .system (50cqw)`,
    )
  }

  for (let i = 0; i < satellites.length; i++) {
    for (let j = i + 1; j < satellites.length; j++) {
      const a = satellites[i]
      const b = satellites[j]
      const combinedRadius = (PLANET_BASE_DIAMETER_CQW * (a.sizeScale + b.sizeScale)) / 2
      const minSep = minOrbitSeparationCqw(a, b)
      assert.ok(
        minSep > combinedRadius,
        `Collision between ${a.id} (r=${a.radiusCqw}, phase=${a.phaseDeg}) and ${b.id} (r=${b.radiusCqw}, phase=${b.phaseDeg}): minSep=${minSep}cqw <= combinedRadius=${combinedRadius}cqw`,
      )
    }
  }
}

test('REG-M1-01: default 4 satellites never collide even at exact conjunction times', () => {
  const satellites = deriveSolarSystem([
    { id: 'work' },
    { id: 'tools' },
    { id: 'media' },
    { id: 'files' },
  ])
  assertZeroCollisions(satellites)

  // Time-domain sweep including t=43.29s and 500s across 0.25s steps
  for (let t = 0; t <= 500; t += 0.25) {
    const coords = satellites.map(s => {
      const deg = (s.phaseDeg + (t / s.periodSec) * 360) % 360
      const rad = (deg * Math.PI) / 180
      return {
        id: s.id,
        x: s.radiusCqw * Math.cos(rad),
        y: s.radiusCqw * Math.sin(rad),
        halfDia: (PLANET_BASE_DIAMETER_CQW * s.sizeScale) / 2,
      }
    })
    for (let i = 0; i < coords.length; i++) {
      for (let j = i + 1; j < coords.length; j++) {
        const dist = Math.hypot(coords[i].x - coords[j].x, coords[i].y - coords[j].y)
        assert.ok(
          dist > coords[i].halfDia + coords[j].halfDia,
          `Overlap at t=${t}s between ${coords[i].id} and ${coords[j].id}: dist=${dist}`,
        )
      }
    }
  }
})

test('REG-M1-01: 12 synthetic satellites (sat-1..sat-12) and full 72-slot capacity never collide', () => {
  const twelve = Array.from({ length: 12 }, (_, i) => ({ id: `sat-${i + 1}` }))
  assertZeroCollisions(deriveSolarSystem(twelve))

  // Order independence for 12 satellites
  const twelveReversed = [...twelve].reverse()
  const forwardMap = new Map(deriveSolarSystem(twelve).map(b => [b.id, b]))
  for (const body of deriveSolarSystem(twelveReversed)) {
    assert.deepEqual(body, forwardMap.get(body.id))
  }

  // Full 72-slot boundary across all 4 concentric lanes
  const totalSlots = ORBIT_LANES.reduce((sum, lane) => sum + lane.slotCount, 0)
  assert.equal(totalSlots, 72)
  const full = Array.from({ length: totalSlots }, (_, i) => ({ id: `cap-${i}` }))
  assertZeroCollisions(deriveSolarSystem(full))
})
