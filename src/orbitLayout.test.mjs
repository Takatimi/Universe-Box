import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deriveCelestialBody,
  deriveSolarSystem,
  hashId,
  MAX_ORBIT_PERIOD_SEC,
  MAX_ORBIT_RADIUS_CQW,
  MIN_ORBIT_PERIOD_SEC,
  MIN_ORBIT_RADIUS_CQW,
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
      // Clearly separated concentric orbits (no crowding onto one track)
      assert.ok(
        s.radiusCqw - prev.radiusCqw >= 5,
        `Expected >= 5cqw radial separation between ${prev.id} and ${s.id}, got ${s.radiusCqw - prev.radiusCqw}`,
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
    assert.ok(body.sizeScale >= 0.88 && body.sizeScale <= 1.12)
    assert.ok(Math.abs(body.ringTiltDeg) >= 10 && Math.abs(body.ringTiltDeg) <= 22)
    assert.ok(body.surfaceTiltDeg >= -26 && body.surfaceTiltDeg <= 26)
    radii.add(body.radiusCqw)
    if (body.hasRing) ringedCount++
  }

  // High diversity in radii and balanced ring presence
  assert.ok(radii.size > 100, `Expected diverse radii, got ${radii.size}`)
  assert.ok(ringedCount > 15 && ringedCount < 90, `Unexpected ring count: ${ringedCount}`)
})
