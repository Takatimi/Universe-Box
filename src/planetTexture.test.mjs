import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveCelestialBody } from './orbitLayout.ts'
import { derivePlanetTexture, deriveStarTexture } from './planetTexture.ts'

test('planet procedural textures are deterministic and populate rich geometry per archetype', () => {
  const archetypes = ['terran', 'ice', 'gas', 'dusk', 'desert', 'ringed']
  for (const arch of archetypes) {
    const a = derivePlanetTexture(123456, arch)
    const b = derivePlanetTexture(123456, arch)
    assert.deepEqual(a, b)
    assert.ok(a.bands.length >= 3, `Expected bands for ${arch}`)
    assert.ok(a.blobs.length >= 3, `Expected blobs for ${arch}`)
    assert.equal(a.grains.length, 18)
  }

  // Banded worlds have denser zonal bands; desert/ice/dusk have crater features
  const gas = derivePlanetTexture(42, 'gas')
  const desert = derivePlanetTexture(42, 'desert')
  assert.ok(gas.bands.length > desert.bands.length)
  assert.ok(desert.craters.length > 0)
  assert.equal(gas.craters.length, 0)
})

test('star procedural texture is deterministic for main star seed', () => {
  const star = deriveCelestialBody('main')
  const a = deriveStarTexture(star.seed)
  const b = deriveStarTexture(star.seed)
  assert.deepEqual(a, b)
  assert.equal(a.filaments.length, 6)
  assert.equal(a.granules.length, 8)
})
