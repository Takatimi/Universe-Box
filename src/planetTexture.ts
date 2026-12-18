export type PlanetTextureArchetype = 'terran' | 'ice' | 'gas' | 'dusk' | 'desert' | 'ringed'

function createTextureRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type BandPath = {
  d: string
  strokeWidth: number
  opacity: number
  tone: 'a' | 'b' | 'accent'
}

export type SurfaceBlob = {
  cx: number
  cy: number
  rx: number
  ry: number
  rotate: number
  opacity: number
  tone: 'a' | 'b' | 'accent'
}

export type CraterMark = {
  cx: number
  cy: number
  r: number
  opacity: number
}

export type MicroGrain = {
  cx: number
  cy: number
  r: number
  opacity: number
}

export type PlanetTextureData = {
  bands: BandPath[]
  blobs: SurfaceBlob[]
  craters: CraterMark[]
  grains: MicroGrain[]
}

export type StarTextureData = {
  filaments: BandPath[]
  granules: SurfaceBlob[]
}

function r1(v: number): number {
  return Math.round(v * 10) / 10
}

/**
 * Generates deterministic, lightweight vector surface details inside a 100x100 viewBox
 * for realistic deep-space planets without external assets or heavy runtime filters.
 */
export function derivePlanetTexture(
  seed: number,
  archetype: PlanetTextureArchetype,
): PlanetTextureData {
  const next = createTextureRng(seed ^ 0x9e3779b9)
  const bands: BandPath[] = []
  const blobs: SurfaceBlob[] = []
  const craters: CraterMark[] = []
  const grains: MicroGrain[] = []

  const isBanded = archetype === 'gas' || archetype === 'ringed'
  const bandCount = isBanded ? 7 : archetype === 'dusk' || archetype === 'desert' ? 4 : 3

  for (let i = 0; i < bandCount; i++) {
    const y = 14 + (i + 0.5) * (72 / bandCount) + (next() - 0.5) * 6
    const bend = (y - 50) * 0.24 + (next() - 0.5) * 7
    const d = `M -8 ${r1(y)} Q 50 ${r1(y + bend)} 108 ${r1(y - bend * 0.35)}`
    const strokeWidth = isBanded ? r1(4.2 + next() * 6.5) : r1(2.2 + next() * 4.4)
    const opacity = isBanded ? r1(0.28 + next() * 0.34) : r1(0.16 + next() * 0.24)
    const tone: 'a' | 'b' | 'accent' = i % 3 === 0 ? 'a' : i % 3 === 1 ? 'b' : 'accent'
    bands.push({ d, strokeWidth, opacity, tone })
  }

  const blobCount =
    archetype === 'terran' ? 6 : archetype === 'ice' ? 5 : archetype === 'gas' ? 3 : 4
  for (let i = 0; i < blobCount; i++) {
    const cx = r1(18 + next() * 64)
    const cy = r1(18 + next() * 64)
    const rx = r1(archetype === 'gas' ? 8 + next() * 10 : 9 + next() * 16)
    const ry = r1(archetype === 'gas' ? 3.5 + next() * 4.5 : 5 + next() * 11)
    const rotate = r1((next() - 0.5) * 50)
    const opacity = r1(0.18 + next() * 0.26)
    const tone: 'a' | 'b' | 'accent' = i % 2 === 0 ? 'accent' : i % 3 === 0 ? 'a' : 'b'
    blobs.push({ cx, cy, rx, ry, rotate, opacity, tone })
  }

  const craterCount = archetype === 'desert' ? 5 : archetype === 'ice' ? 4 : archetype === 'dusk' ? 3 : 0
  for (let i = 0; i < craterCount; i++) {
    craters.push({
      cx: r1(20 + next() * 58),
      cy: r1(20 + next() * 58),
      r: r1(2.4 + next() * 4.6),
      opacity: r1(0.18 + next() * 0.2),
    })
  }

  // Subtle surface micro-grain for organic photographic texture
  for (let i = 0; i < 18; i++) {
    grains.push({
      cx: r1(12 + next() * 76),
      cy: r1(12 + next() * 76),
      r: r1(0.7 + next() * 1.3),
      opacity: r1(0.12 + next() * 0.2),
    })
  }

  return { bands, blobs, craters, grains }
}

/**
 * Generates deterministic photosphere plasma filaments & granulation for the central star.
 */
export function deriveStarTexture(seed: number): StarTextureData {
  const next = createTextureRng(seed ^ 0x517cc1b7)
  const filaments: BandPath[] = []
  const granules: SurfaceBlob[] = []

  for (let i = 0; i < 6; i++) {
    const y = 16 + i * 13 + (next() - 0.5) * 6
    const bend = (next() - 0.5) * 20
    filaments.push({
      d: `M -4 ${r1(y)} Q 50 ${r1(y + bend)} 104 ${r1(y - bend * 0.5)}`,
      strokeWidth: r1(2.2 + next() * 3.2),
      opacity: r1(0.18 + next() * 0.24),
      tone: i % 2 === 0 ? 'a' : 'accent',
    })
  }

  for (let i = 0; i < 8; i++) {
    granules.push({
      cx: r1(18 + next() * 64),
      cy: r1(18 + next() * 64),
      rx: r1(6 + next() * 12),
      ry: r1(4 + next() * 9),
      rotate: r1((next() - 0.5) * 70),
      opacity: r1(0.14 + next() * 0.22),
      tone: i % 2 === 0 ? 'a' : 'b',
    })
  }

  return { filaments, granules }
}
