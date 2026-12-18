import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clampOrbitIndex,
  clampOrbitRadiusMultiplier,
  clampOrbitSpeedMultiplier,
  deriveCelestialBody,
  deriveSolarSystem,
  MAX_SAFE_ORBIT_RADIUS_CQW,
  MIN_SAFE_ORBIT_RADIUS_CQW,
  minOrbitSeparationCqw,
  ORBIT_LANES,
  PLANET_BASE_DIAMETER_CQW,
  SUN_RADIUS_CQW,
} from './orbitLayout.ts'
import {
  buildReorderedIds,
  getActiveSystemTargets,
  getMainStars,
  getSatellitesForMain,
  resolveMainIdForTarget,
  sortItems,
  sortTargets,
} from './workspaceModel.ts'

test('M2 workspaceModel: multi-star tree hierarchy and stable pinned sorting', () => {
  const targets = [
    { id: 'sat-b', name: 'B', role: 'satellite', parentId: 'star-2', order: 1 },
    { id: 'sat-a', name: 'A', role: 'satellite', parentId: 'star-2', order: 0 },
    { id: 'sat-pin', name: 'Pin', role: 'satellite', parentId: 'star-2', order: 5, pinned: true },
    { id: 'main', name: '主星球', role: 'main', parentId: null, order: 0 },
    { id: 'star-2', name: '研发星系', role: 'main', parentId: null, order: 1, pinned: true },
    { id: 'work', name: '办公' }, // M1 legacy target without role/parentId
  ]

  const mains = getMainStars(targets)
  assert.deepEqual(mains.map(m => m.id), ['star-2', 'main'])

  const star2Sats = getSatellitesForMain(targets, 'star-2')
  assert.deepEqual(star2Sats.map(s => s.id), ['sat-pin', 'sat-a', 'sat-b'])

  const mainSats = getSatellitesForMain(targets, 'main')
  assert.deepEqual(mainSats.map(s => s.id), ['work'])

  const activeSystem = getActiveSystemTargets(targets, 'star-2')
  assert.deepEqual(activeSystem.map(t => t.id), ['star-2', 'sat-pin', 'sat-a', 'sat-b'])

  assert.equal(resolveMainIdForTarget(targets, 'sat-b'), 'star-2')
  assert.equal(resolveMainIdForTarget(targets, 'work'), 'main')
  assert.equal(resolveMainIdForTarget(targets, 'star-2'), 'star-2')

  // Same-level reorder helper
  assert.deepEqual(buildReorderedIds(star2Sats, 'sat-a', 'up'), ['sat-a', 'sat-pin', 'sat-b'])
  assert.equal(buildReorderedIds(star2Sats, 'sat-pin', 'up'), null)
  assert.equal(buildReorderedIds(star2Sats, 'sat-b', 'down'), null)

  // Stable target sorting tie-breaker
  const sorted = sortTargets([
    { id: 'z', name: 'Z', order: 1 },
    { id: 'a', name: 'A', order: 1 },
    { id: 'p', name: 'P', order: 9, pinned: true },
  ])
  assert.deepEqual(sorted.map(t => t.id), ['p', 'a', 'z'])
})

test('M2 workspaceModel: item sorting obeys pinned desc, pinOrder asc, case-insensitive name, source', () => {
  const items = [
    { id: '1', name: 'beta.txt', source: 'user', kind: 'file', iconUrl: null, targetId: null },
    { id: '2', name: 'Alpha.txt', source: 'public', kind: 'file', iconUrl: null, targetId: null },
    { id: '3', name: 'alpha.txt', source: 'external', kind: 'file', iconUrl: null, targetId: null },
    { id: '4', name: 'zeta.txt', source: 'user', kind: 'file', iconUrl: null, targetId: null, pinned: true, pinOrder: 5 },
    { id: '5', name: 'omega.txt', source: 'user', kind: 'file', iconUrl: null, targetId: null, pinned: true, pinOrder: 1 },
  ]
  const sorted = sortItems(items)
  assert.deepEqual(sorted.map(i => i.id), ['5', '4', '3', '2', '1'])
})

test('M2 orbitLayout: custom main star, themes, orbitIndex/Radius/Speed clamping prevent all collisions', () => {
  const customStar = deriveCelestialBody('star-2', { role: 'main', planetTheme: 'solar' })
  assert.equal(customStar.isStar, true)
  assert.equal(customStar.starTheme, 'solar')

  // Unknown theme falls back cleanly
  const fallbackSat = deriveCelestialBody('sat-x', { planetTheme: 'unknown-theme-xyz' })
  assert.equal(fallbackSat.isStar, false)
  assert.ok(fallbackSat.palette.lit.startsWith('#'))

  // Explicit theme override
  const emberSat = deriveCelestialBody('sat-ember', { planetTheme: 'ember' })
  assert.equal(emberSat.isStar, false)
  assert.equal(emberSat.theme, 'ember')

  // Clamp bounds
  assert.equal(clampOrbitIndex(15), ORBIT_LANES.length - 1)
  assert.equal(clampOrbitIndex(-3), 0)
  assert.ok(clampOrbitRadiusMultiplier(0.5) >= 0.92)
  assert.ok(clampOrbitRadiusMultiplier(2.0) <= 1.08)
  assert.ok(clampOrbitSpeedMultiplier(0.25) >= 0.5)
  assert.ok(clampOrbitSpeedMultiplier(4.0) <= 2.0)

  // Extreme contract-legal multipliers across all 4 lanes + co-orbital sharing remain strictly collision-free
  const extremeTargets = [
    { id: 'star-2', role: 'main', planetTheme: 'violet' },
    { id: 's0', role: 'satellite', orbitIndex: 0, orbitRadius: 0.5, orbitSpeed: 4.0, planetTheme: 'aurora' },
    { id: 's1', role: 'satellite', orbitIndex: 1, orbitRadius: 2.0, orbitSpeed: 0.25, planetTheme: 'dusk' },
    { id: 's2', role: 'satellite', orbitIndex: 2, orbitRadius: 0.5, orbitSpeed: 3.5, planetTheme: 'ringed' },
    { id: 's3', role: 'satellite', orbitIndex: 15, orbitRadius: 2.0, orbitSpeed: 0.3, planetTheme: 'ember' },
    // Co-orbital on lane 0 with conflicting speed multiplier
    { id: 's0-peer', role: 'satellite', orbitIndex: 0, orbitRadius: 1.5, orbitSpeed: 0.4, planetTheme: 'ice' },
  ]

  const bodies = deriveSolarSystem(extremeTargets)
  const stars = bodies.filter(b => b.isStar)
  const sats = bodies.filter(b => !b.isStar)
  assert.equal(stars.length, 1)
  assert.equal(sats.length, 5)

  for (const s of sats) {
    assert.ok(s.radiusCqw >= MIN_SAFE_ORBIT_RADIUS_CQW && s.radiusCqw <= MAX_SAFE_ORBIT_RADIUS_CQW)
    const halfDia = (PLANET_BASE_DIAMETER_CQW * s.sizeScale) / 2
    assert.ok(s.radiusCqw - halfDia > SUN_RADIUS_CQW)
    assert.ok(s.radiusCqw + halfDia < 50)
  }

  for (let i = 0; i < sats.length; i++) {
    for (let j = i + 1; j < sats.length; j++) {
      const a = sats[i]
      const b = sats[j]
      const combined = (PLANET_BASE_DIAMETER_CQW * (a.sizeScale + b.sizeScale)) / 2
      const sep = minOrbitSeparationCqw(a, b)
      assert.ok(
        sep > combined,
        `Expected zero collision between ${a.id} and ${b.id}, got sep=${sep} <= ${combined}`,
      )
    }
  }
})
