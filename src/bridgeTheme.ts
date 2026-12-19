import type { Target } from './native/types'

export type PlanetVisualTypeId =
  | 'nebula_cyan'
  | 'aurora_teal'
  | 'amethyst_void'
  | 'solar_gold'
  | 'crimson_mars'
  | 'frost_dwarf'
  | 'rose_nebula'

export type PlanetVisualType = {
  readonly id: PlanetVisualTypeId
  readonly label: string
  readonly accent: string
  readonly coreBg: string
  readonly coreShadow: string
  readonly haloBg: string
}

export type SatColorId = 'cyan' | 'violet' | 'teal' | 'gold' | 'rose'

export type SatPalette = {
  readonly id: SatColorId
  readonly hex: string
  readonly ring: string
  readonly glow: string
}

export type SatEmblemTypeId =
  | 'dev_core'
  | 'app_hub'
  | 'doc_vault'
  | 'media_orb'
  | 'utility_sat'

export type SatEmblemType = {
  readonly id: SatEmblemTypeId
  readonly label: string
  readonly defaultColor: SatColorId
}

export type BridgeOrbitTrack = {
  readonly index: number // 0-based to match backend Target.orbitIndex (0..4)
  readonly displayIndex: number // 1..5
  readonly name: string
  readonly radius: number
  readonly speed: number // degrees per 60fps tick
}

export const PLANET_VISUAL_TYPES: readonly PlanetVisualType[] = [
  {
    id: 'nebula_cyan',
    label: '星云蓝晶',
    accent: '#38bdf8',
    coreBg:
      'radial-gradient(circle at 30% 28%, #38bdf8 0%, #2563eb 34%, #581c87 70%, #070b19 100%)',
    coreShadow:
      'inset -24px -22px 42px rgba(2,5,16,0.94), inset 12px 12px 28px rgba(186,230,253,0.58), 0 0 38px rgba(56,189,248,0.48), 0 0 76px rgba(168,85,247,0.3)',
    haloBg:
      'radial-gradient(circle, rgba(56,189,248,0.36) 0%, rgba(168,85,247,0.24) 48%, transparent 74%)',
  },
  {
    id: 'aurora_teal',
    label: '极光翡翠',
    accent: '#2dd4bf',
    coreBg:
      'radial-gradient(circle at 30% 28%, #99f6e4 0%, #0d9488 36%, #1e3a8a 72%, #04101d 100%)',
    coreShadow:
      'inset -24px -22px 42px rgba(2,14,22,0.92), inset 12px 12px 28px rgba(204,251,241,0.65), 0 0 42px rgba(45,212,191,0.52), 0 0 80px rgba(56,189,248,0.28)',
    haloBg:
      'radial-gradient(circle, rgba(45,212,191,0.4) 0%, rgba(14,165,233,0.22) 48%, transparent 74%)',
  },
  {
    id: 'amethyst_void',
    label: '紫晶奇点',
    accent: '#c084fc',
    coreBg:
      'radial-gradient(circle at 30% 28%, #e879f9 0%, #7e22ce 38%, #312e81 74%, #090514 100%)',
    coreShadow:
      'inset -24px -22px 42px rgba(10,3,22,0.95), inset 12px 12px 28px rgba(245,208,254,0.55), 0 0 42px rgba(192,132,252,0.52), 0 0 82px rgba(126,34,206,0.32)',
    haloBg:
      'radial-gradient(circle, rgba(192,132,252,0.38) 0%, rgba(99,102,241,0.24) 48%, transparent 74%)',
  },
  {
    id: 'solar_gold',
    label: '恒星炽金',
    accent: '#f5d08a',
    coreBg:
      'radial-gradient(circle at 30% 28%, #fef08a 0%, #f59e0b 36%, #9a3412 72%, #1a0b05 100%)',
    coreShadow:
      'inset -24px -22px 42px rgba(24,9,2,0.92), inset 12px 12px 28px rgba(254,249,195,0.68), 0 0 44px rgba(251,191,36,0.5), 0 0 84px rgba(234,88,12,0.28)',
    haloBg:
      'radial-gradient(circle, rgba(251,191,36,0.38) 0%, rgba(249,115,22,0.22) 48%, transparent 74%)',
  },
  {
    id: 'crimson_mars',
    label: '赤红星核',
    accent: '#fb7185',
    coreBg:
      'radial-gradient(circle at 30% 28%, #fda4af 0%, #e11d48 38%, #581c87 74%, #14050b 100%)',
    coreShadow:
      'inset -24px -22px 42px rgba(22,4,12,0.94), inset 12px 12px 28px rgba(255,228,230,0.55), 0 0 42px rgba(251,113,133,0.48), 0 0 82px rgba(190,24,93,0.3)',
    haloBg:
      'radial-gradient(circle, rgba(251,113,133,0.36) 0%, rgba(168,85,247,0.22) 48%, transparent 74%)',
  },
  {
    id: 'frost_dwarf',
    label: '冰霜白矮',
    accent: '#e2e8f0',
    coreBg:
      'radial-gradient(circle at 30% 28%, #f8fafc 0%, #94a3b8 38%, #334155 72%, #0b1120 100%)',
    coreShadow:
      'inset -24px -22px 42px rgba(6,10,20,0.92), inset 12px 12px 28px rgba(255,255,255,0.78), 0 0 40px rgba(226,232,240,0.44), 0 0 78px rgba(125,211,252,0.26)',
    haloBg:
      'radial-gradient(circle, rgba(226,232,240,0.34) 0%, rgba(148,163,184,0.2) 48%, transparent 74%)',
  },
  {
    id: 'rose_nebula',
    label: '玫瑰星云',
    accent: '#f472b6',
    coreBg:
      'radial-gradient(circle at 30% 28%, #fbcfe8 0%, #ec4899 36%, #6d28d9 72%, #12061c 100%)',
    coreShadow:
      'inset -24px -22px 42px rgba(18,5,26,0.94), inset 12px 12px 28px rgba(252,231,243,0.62), 0 0 42px rgba(244,114,182,0.5), 0 0 82px rgba(139,92,246,0.3)',
    haloBg:
      'radial-gradient(circle, rgba(244,114,182,0.38) 0%, rgba(139,92,246,0.24) 48%, transparent 74%)',
  },
]

export const SAT_PALETTE: readonly SatPalette[] = [
  { id: 'cyan', hex: '#38bdf8', ring: 'rgba(56,189,248,0.52)', glow: 'rgba(56,189,248,0.22)' },
  { id: 'violet', hex: '#c084fc', ring: 'rgba(192,132,252,0.52)', glow: 'rgba(192,132,252,0.22)' },
  { id: 'teal', hex: '#2dd4bf', ring: 'rgba(45,212,191,0.52)', glow: 'rgba(45,212,191,0.22)' },
  { id: 'gold', hex: '#f5d08a', ring: 'rgba(245,208,138,0.52)', glow: 'rgba(245,208,138,0.22)' },
  { id: 'rose', hex: '#fb7185', ring: 'rgba(251,113,133,0.52)', glow: 'rgba(251,113,133,0.22)' },
]

export const SAT_EMBLEM_TYPES: readonly SatEmblemType[] = [
  { id: 'dev_core', label: '四芒极星', defaultColor: 'cyan' },
  { id: 'app_hub', label: '八芒北极星', defaultColor: 'teal' },
  { id: 'doc_vault', label: '六芒星芒', defaultColor: 'violet' },
  { id: 'media_orb', label: '菱晶星标', defaultColor: 'gold' },
  { id: 'utility_sat', label: '环晕星芒', defaultColor: 'rose' },
]

export const BRIDGE_ORBIT_TRACKS: readonly BridgeOrbitTrack[] = [
  { index: 0, displayIndex: 1, name: '1轨·内', radius: 142, speed: 0.17 },
  { index: 1, displayIndex: 2, name: '2轨·近', radius: 186, speed: -0.13 },
  { index: 2, displayIndex: 3, name: '3轨·中', radius: 230, speed: 0.1 },
  { index: 3, displayIndex: 4, name: '4轨·外', radius: 274, speed: -0.075 },
  { index: 4, displayIndex: 5, name: '5轨·远', radius: 316, speed: 0.055 },
]

const LEGACY_STAR_THEME_MAP: Record<string, PlanetVisualTypeId> = {
  azure: 'nebula_cyan',
  solar: 'solar_gold',
  violet: 'amethyst_void',
  emerald: 'aurora_teal',
}

const LEGACY_SAT_THEME_MAP: Record<string, { satType: SatEmblemTypeId; color: SatColorId }> = {
  terran: { satType: 'dev_core', color: 'cyan' },
  ice: { satType: 'app_hub', color: 'cyan' },
  gas: { satType: 'app_hub', color: 'teal' },
  dusk: { satType: 'doc_vault', color: 'violet' },
  desert: { satType: 'media_orb', color: 'gold' },
  ringed: { satType: 'utility_sat', color: 'teal' },
  aurora: { satType: 'app_hub', color: 'teal' },
  ember: { satType: 'utility_sat', color: 'rose' },
}

const DEFAULT_SAT_BY_ID: Record<
  string,
  { satType: SatEmblemTypeId; color: SatColorId; orbitIndex: number; initialAngle: number }
> = {
  work: { satType: 'dev_core', color: 'cyan', orbitIndex: 0, initialAngle: 26 },
  tools: { satType: 'app_hub', color: 'teal', orbitIndex: 1, initialAngle: 128 },
  media: { satType: 'media_orb', color: 'gold', orbitIndex: 2, initialAngle: 286 },
  files: { satType: 'doc_vault', color: 'violet', orbitIndex: 3, initialAngle: 194 },
}

function stableHash(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function getPlanetVisualType(
  planetTheme?: string | null,
  targetId?: string,
): PlanetVisualType {
  if (planetTheme) {
    const direct = PLANET_VISUAL_TYPES.find(t => t.id === planetTheme)
    if (direct) return direct
    const mappedId = LEGACY_STAR_THEME_MAP[planetTheme]
    if (mappedId) {
      return PLANET_VISUAL_TYPES.find(t => t.id === mappedId) ?? PLANET_VISUAL_TYPES[0]
    }
  }
  if (targetId && targetId !== 'main') {
    const idx = stableHash(targetId) % PLANET_VISUAL_TYPES.length
    return PLANET_VISUAL_TYPES[idx]
  }
  return PLANET_VISUAL_TYPES[0]
}

export function getSatPalette(colorId: SatColorId | string): SatPalette {
  return SAT_PALETTE.find(c => c.id === colorId) ?? SAT_PALETTE[0]
}

export function getSatEmblemType(typeId: SatEmblemTypeId | string): SatEmblemType {
  return SAT_EMBLEM_TYPES.find(t => t.id === typeId) ?? SAT_EMBLEM_TYPES[0]
}

/**
 * Encodes satellite emblem type + glow color into M2 contract's `planetTheme`
 * field (strictly matches ^[a-zA-Z0-9_-]{1,32}$).
 */
export function encodeSatelliteTheme(satType: SatEmblemTypeId, color: SatColorId): string {
  return `${satType}__${color}`
}

export function decodeSatelliteTheme(
  planetTheme?: string | null,
  targetId?: string,
): { satType: SatEmblemTypeId; color: SatColorId } {
  if (planetTheme) {
    if (planetTheme.includes('__')) {
      const [rawType, rawColor] = planetTheme.split('__')
      const validType = SAT_EMBLEM_TYPES.find(t => t.id === rawType)?.id
      const validColor = SAT_PALETTE.find(c => c.id === rawColor)?.id
      if (validType && validColor) {
        return { satType: validType, color: validColor }
      }
    }
    const legacy = LEGACY_SAT_THEME_MAP[planetTheme]
    if (legacy) return legacy
  }
  if (targetId && DEFAULT_SAT_BY_ID[targetId]) {
    const preset = DEFAULT_SAT_BY_ID[targetId]
    return { satType: preset.satType, color: preset.color }
  }
  const h = stableHash(targetId ?? 'sat')
  const satType = SAT_EMBLEM_TYPES[h % SAT_EMBLEM_TYPES.length].id
  const color = SAT_PALETTE[(h >>> 4) % SAT_PALETTE.length].id
  return { satType, color }
}

export function resolveSatelliteOrbitSpec(
  target: Pick<Target, 'id' | 'orbitIndex' | 'orbitRadius' | 'orbitSpeed'>,
  fallbackOrder = 0,
): {
  track: BridgeOrbitTrack
  orbitRadius: number
  speed: number
  initialAngle: number
} {
  const preset = DEFAULT_SAT_BY_ID[target.id]
  let trackIdx: number
  if (typeof target.orbitIndex === 'number' && Number.isFinite(target.orbitIndex)) {
    trackIdx = Math.max(0, Math.min(BRIDGE_ORBIT_TRACKS.length - 1, Math.round(target.orbitIndex)))
  } else if (preset) {
    trackIdx = preset.orbitIndex
  } else {
    trackIdx = fallbackOrder % BRIDGE_ORBIT_TRACKS.length
  }

  const track = BRIDGE_ORBIT_TRACKS[trackIdx]
  const radiusMult =
    typeof target.orbitRadius === 'number' && Number.isFinite(target.orbitRadius)
      ? Math.max(0.85, Math.min(1.15, target.orbitRadius))
      : 1
  const speedMult =
    typeof target.orbitSpeed === 'number' && Number.isFinite(target.orbitSpeed)
      ? Math.max(0.25, Math.min(4, target.orbitSpeed))
      : 1

  const initialAngle = preset
    ? preset.initialAngle
    : (stableHash(target.id) % 360)

  return {
    track,
    orbitRadius: track.radius * radiusMult,
    speed: track.speed * speedMult,
    initialAngle,
  }
}

const MIN_TRACK_RADIUS = BRIDGE_ORBIT_TRACKS[0].radius // 142
const MAX_TRACK_RADIUS = BRIDGE_ORBIT_TRACKS[BRIDGE_ORBIT_TRACKS.length - 1].radius // 316

export function computeEllipticalOrbitRadii(
  orbitRadius: number,
  arenaWidth: number,
  arenaHeight: number,
): { rx: number; ry: number } {
  const safeW = Math.max(120, arenaWidth)
  const safeH = Math.max(120, arenaHeight)

  // Desktop baseline scaling (matches reference proportions when container is spacious)
  const scaleX = Math.min(1.06, safeW / 660)
  const scaleY = Math.min(1.0, safeH / 540)
  const baseRx = orbitRadius * scaleX
  const baseRy = orbitRadius * 0.72 * scaleY

  // Viewport-safe horizontal & vertical envelopes so satellites + labels never clip outside arena
  const padX = safeW <= 380 ? 30 : safeW <= 540 ? 36 : 44
  const padY = safeH <= 240 ? 24 : safeH <= 320 ? 28 : 34
  const maxOuterRx = Math.max(46, safeW / 2 - padX)
  const maxOuterRy = Math.max(40, safeH / 2 - padY)

  // Inner clearance around the central nebula planet core (scaled down on narrow/short arenas)
  const coreRadius =
    safeW <= 380 || safeH <= 220 ? 32 : safeW <= 580 || safeH <= 300 ? 50 : 76
  const minInnerRx = Math.min(maxOuterRx * 0.52, coreRadius + 18)
  const minInnerRy = Math.min(maxOuterRy * 0.56, coreRadius + 14)

  const normT = Math.max(
    0,
    Math.min(1, (orbitRadius - MIN_TRACK_RADIUS) / (MAX_TRACK_RADIUS - MIN_TRACK_RADIUS)),
  )

  const desktopOuterRx = MAX_TRACK_RADIUS * scaleX
  const desktopInnerRx = MIN_TRACK_RADIUS * scaleX
  const rx =
    desktopOuterRx <= maxOuterRx && desktopInnerRx >= minInnerRx
      ? baseRx
      : minInnerRx + normT * Math.max(0, maxOuterRx - minInnerRx)

  const desktopOuterRy = MAX_TRACK_RADIUS * 0.72 * scaleY
  const desktopInnerRy = MIN_TRACK_RADIUS * 0.72 * scaleY
  const ry =
    desktopOuterRy <= maxOuterRy && desktopInnerRy >= minInnerRy
      ? baseRy
      : minInnerRy + normT * Math.max(0, maxOuterRy - minInnerRy)

  return { rx, ry }
}
