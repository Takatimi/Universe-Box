import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type RefObject,
} from 'react'
import type { AppearanceSettings, Target } from './native/types'
import {
  DEFAULT_APPEARANCE,
  computeStardustCounts,
  resolveAppearance,
} from './appearance'
import {
  BRIDGE_ORBIT_TRACKS,
  computeEllipticalOrbitRadii,
  decodeSatelliteTheme,
  getPlanetVisualType,
  getSatPalette,
  resolveSatelliteOrbitSpec,
} from './bridgeTheme'
import {
  decodeBatchDragPayload,
  INTERNAL_DRAG_BATCH_MIME,
} from './batchSelection'
import {
  INTERNAL_DRAG_MIME,
  isExternalFileTransfer,
  isInternalItemTransfer,
  resolveCompatibleDropEffect,
} from './dragClassify'
import { createMotionScheduler, type MotionPhase } from './motionScheduler'
import { StarEmblem } from './StarEmblem'
import {
  createEmptyStarfield,
  MAX_STARFIELD_DPR,
  syncStarfieldViewport,
  type StarfieldSnapshot,
} from './starfieldState'

export type OpenDrawerTarget = { type: 'main' | 'sat'; id: string } | null

type Props = {
  bridgeWrapRef: RefObject<HTMLElement | null>
  canvasRef: RefObject<HTMLCanvasElement | null>
  mainStar: Target | undefined
  satellites: Target[]
  counts: Map<string | null, number>
  openDrawerTarget: OpenDrawerTarget
  motionActive: boolean
  appearance?: AppearanceSettings
  draggingItemId: string | null
  draggingBatchCount?: number
  externalDragActive: boolean
  dragOverTargetId: string | null
  shockwaveTick: number
  onMotionPhaseChange?: (phase: MotionPhase) => void
  onSelectMain: (mainId: string) => void
  onSelectSatellite: (satId: string) => void
  onContextMenuTarget?: (target: Target, x: number, y: number) => void
  onDragEnterTarget: (targetId: string, kind: 'main' | 'satellite', isExternal?: boolean) => void
  onDragLeaveTarget: (targetId: string) => void
  onDropOnTarget: (
    targetId: string,
    kind: 'main' | 'satellite',
    transferredId: string | null,
    transferredBatchIds?: readonly string[],
  ) => void
  onExternalDropOnTarget: (targetId: string, kind: 'main' | 'satellite', files: File[]) => void
}

type CanvasController = {
  drawNow: () => void
  syncLoop: () => void
}

type LayoutMetrics = {
  cx: number
  cy: number
  arenaW: number
  arenaH: number
}

const TAU = Math.PI * 2
const ALPHA_LEVELS = [0.22, 0.36, 0.52, 0.68, 0.86] as const
const ALPHA_BIN_COUNT = ALPHA_LEVELS.length

// Pre-cached fillStyle strings per RGB color to eliminate per-particle template allocations
const colorAlphaStyleCache = new Map<string, readonly string[]>()
function getAlphaStyles(rgb: string): readonly string[] {
  let table = colorAlphaStyleCache.get(rgb)
  if (!table) {
    table = ALPHA_LEVELS.map(a => `rgba(${rgb}, ${a})`)
    colorAlphaStyleCache.set(rgb, table)
  }
  return table
}

function quantizeAlphaBin(alpha: number): number {
  if (alpha <= 0.28) return 0
  if (alpha <= 0.44) return 1
  if (alpha <= 0.60) return 2
  if (alpha <= 0.77) return 3
  return 4
}

type DrawBucket = {
  style: string
  // Flat packed triplets: [x, y, r, ...]
  arcCoords: number[]
  arcLen: number
  // Flat packed triplets for sub-1.15px micro-stars: [x, y, d, ...]
  rectCoords: number[]
  rectLen: number
}

function readDraggedItemId(e: DragEvent): string | null {
  const custom = e.dataTransfer?.getData(INTERNAL_DRAG_MIME)
  if (custom && custom.trim()) return custom.trim()
  const plain = e.dataTransfer?.getData('text/plain')
  if (plain && plain.trim()) return plain.trim()
  return null
}

function readDraggedBatchIds(e: DragEvent): string[] | undefined {
  const raw = e.dataTransfer?.getData(INTERNAL_DRAG_BATCH_MIME)
  const ids = decodeBatchDragPayload(raw)
  return ids.length > 0 ? ids : undefined
}

function canAcceptDrag(
  e: DragEvent,
  draggingItemId: string | null,
  externalDragActive: boolean,
): 'internal' | 'external' | null {
  if (isExternalFileTransfer(e.dataTransfer)) return 'external'
  if (isInternalItemTransfer(e.dataTransfer, draggingItemId)) return 'internal'
  if (externalDragActive) return 'external'
  return null
}

const DEFAULT_TILT = 'perspective(950px) rotateY(0deg) rotateX(0deg)'

export const OrbitStage = memo(function OrbitStage({
  bridgeWrapRef,
  canvasRef,
  mainStar,
  satellites,
  counts,
  openDrawerTarget,
  motionActive,
  appearance = DEFAULT_APPEARANCE,
  draggingItemId,
  draggingBatchCount = 0,
  externalDragActive,
  dragOverTargetId,
  shockwaveTick,
  onMotionPhaseChange,
  onSelectMain,
  onSelectSatellite,
  onContextMenuTarget,
  onDragEnterTarget,
  onDragLeaveTarget,
  onDropOnTarget,
  onExternalDropOnTarget,
}: Props) {
  const arenaRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const satDomRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const anglesRef = useRef<Map<string, number>>(new Map())
  const starfieldRef = useRef<StarfieldSnapshot>(createEmptyStarfield())
  const controllerRef = useRef<CanvasController | null>(null)
  const hoveredSatRef = useRef<string | null>(null)
  const [hoveredSatId, setHoveredSatId] = useState<string | null>(null)
  const [arenaSize, setArenaSize] = useState<{ w: number; h: number }>({ w: 660, h: 480 })

  const motionActiveRef = useRef(motionActive)
  motionActiveRef.current = motionActive
  const dragOverRef = useRef(dragOverTargetId)
  dragOverRef.current = dragOverTargetId
  const draggingRef = useRef(draggingItemId)
  draggingRef.current = draggingItemId
  const externalDragRef = useRef(externalDragActive)
  externalDragRef.current = externalDragActive
  const appearanceRef = useRef<AppearanceSettings>(appearance)
  appearanceRef.current = appearance
  const onPhaseChangeRef = useRef(onMotionPhaseChange)
  onPhaseChangeRef.current = onMotionPhaseChange
  const tiltRafRef = useRef<number | null>(null)

  const planetType = useMemo(
    () => getPlanetVisualType(mainStar?.planetTheme, mainStar?.id),
    [mainStar?.planetTheme, mainStar?.id],
  )

  const satSpecs = useMemo(() => {
    return satellites.map((sat, idx) => {
      const theme = decodeSatelliteTheme(sat.planetTheme, sat.id)
      const orbit = resolveSatelliteOrbitSpec(sat, idx)
      if (!anglesRef.current.has(sat.id)) {
        anglesRef.current.set(sat.id, orbit.initialAngle)
      }
      return {
        sat,
        satType: theme.satType,
        color: theme.color,
        palette: getSatPalette(theme.color),
        track: orbit.track,
        orbitRadius: orbit.orbitRadius,
        speed: orbit.speed,
        initialAngle: orbit.initialAngle,
      }
    })
  }, [satellites])

  const satSpecsRef = useRef(satSpecs)
  satSpecsRef.current = satSpecs

  useEffect(() => {
    hoveredSatRef.current = hoveredSatId
  }, [hoveredSatId])

  // Track arena dimensions for crisp initial & resize satellite icon sizing
  useEffect(() => {
    const arena = arenaRef.current
    if (!arena) return
    const updateSize = () => {
      const rect = arena.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setArenaSize(prev =>
          Math.abs(prev.w - rect.width) < 0.5 && Math.abs(prev.h - rect.height) < 0.5
            ? prev
            : { w: rect.width, h: rect.height },
        )
      }
    }
    updateSize()
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize)
      ro.observe(arena)
      return () => ro.disconnect()
    }
    window.addEventListener('resize', updateSize)
    return () => window.removeEventListener('resize', updateSize)
  }, [])

  // Effect 1: Canvas lifecycle, offscreen static cache, adaptive motion scheduler & resize ONLY.
  // Strictly isolated from hoveredSatId / dragOverTargetId / draggingItemId / motionActive
  // so hovering or switching drop targets NEVER resets canvas dimensions or particles (BUG-M2-QA-03).
  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = bridgeWrapRef.current
    if (!canvas || !wrap) return
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    let disposed = false
    const layoutMetrics: LayoutMetrics = { cx: 0, cy: 0, arenaW: 0, arenaH: 0 }

    // Offscreen static layer caching radial glow + 5 elliptical tracks (zero per-frame redraw)
    const staticLayer = document.createElement('canvas')
    const staticCtx = staticLayer.getContext('2d', { alpha: true })
    let staticCacheKey = ''

    // Reusable draw buckets keyed by "rgb|bin" -> zero per-frame object/array allocations
    const bucketMap = new Map<string, DrawBucket>()
    const activeBuckets: DrawBucket[] = []

    function getBucket(rgb: string, alphaBin: number): DrawBucket {
      const key = `${rgb}|${alphaBin}`
      let bucket = bucketMap.get(key)
      if (!bucket) {
        bucket = {
          style: getAlphaStyles(rgb)[alphaBin],
          arcCoords: [],
          arcLen: 0,
          rectCoords: [],
          rectLen: 0,
        }
        bucketMap.set(key, bucket)
      }
      if (bucket.arcLen === 0 && bucket.rectLen === 0) {
        activeBuckets.push(bucket)
      }
      return bucket
    }

    function pushParticle(rgb: string, alpha: number, x: number, y: number, radius: number) {
      const bin = quantizeAlphaBin(alpha)
      const bucket = getBucket(rgb, bin)
      if (radius < 1.15) {
        const idx = bucket.rectLen
        bucket.rectCoords[idx] = x - radius
        bucket.rectCoords[idx + 1] = y - radius
        bucket.rectCoords[idx + 2] = radius * 2
        bucket.rectLen = idx + 3
      } else {
        const idx = bucket.arcLen
        bucket.arcCoords[idx] = x
        bucket.arcCoords[idx + 1] = y
        bucket.arcCoords[idx + 2] = radius
        bucket.arcLen = idx + 3
      }
    }

    function flushBuckets() {
      if (!ctx) return
      for (let i = 0; i < activeBuckets.length; i++) {
        const b = activeBuckets[i]
        ctx.fillStyle = b.style
        if (b.rectLen > 0) {
          const rc = b.rectCoords
          for (let j = 0; j < b.rectLen; j += 3) {
            ctx.fillRect(rc[j], rc[j + 1], rc[j + 2], rc[j + 2])
          }
          b.rectLen = 0
        }
        if (b.arcLen > 0) {
          const ac = b.arcCoords
          ctx.beginPath()
          for (let j = 0; j < b.arcLen; j += 3) {
            const x = ac[j]
            const y = ac[j + 1]
            const r = ac[j + 2]
            ctx.moveTo(x + r, y)
            ctx.arc(x, y, r, 0, TAU)
          }
          ctx.fill()
          b.arcLen = 0
        }
      }
      activeBuckets.length = 0
    }

    function refreshLayoutMetrics() {
      if (!wrap) return
      const sf = starfieldRef.current
      const wrapRect = wrap.getBoundingClientRect()
      const sRect = stageRef.current?.getBoundingClientRect()
      const aRect = arenaRef.current?.getBoundingClientRect()
      if (sRect && sRect.width > 0) {
        layoutMetrics.cx = sRect.left - wrapRect.left + sRect.width / 2
        layoutMetrics.cy = sRect.top - wrapRect.top + sRect.height / 2
      } else {
        layoutMetrics.cx = sf.cw * 0.42
        layoutMetrics.cy = sf.ch * 0.48
      }
      if (aRect && aRect.width > 0 && aRect.height > 0) {
        layoutMetrics.arenaW = aRect.width
        layoutMetrics.arenaH = aRect.height
      }
    }

    function syncViewport() {
      if (!canvas || !wrap || !ctx) return
      const rect = wrap.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_STARFIELD_DPR)
      const { snapshot, resized } = syncStarfieldViewport(
        starfieldRef.current,
        rect.width,
        rect.height,
        dpr,
      )
      starfieldRef.current = snapshot
      if (resized) {
        canvas.width = snapshot.pixelWidth
        canvas.height = snapshot.pixelHeight
        ctx.setTransform(snapshot.dpr, 0, 0, snapshot.dpr, 0, 0)
        staticLayer.width = snapshot.pixelWidth
        staticLayer.height = snapshot.pixelHeight
        staticCtx?.setTransform(snapshot.dpr, 0, 0, snapshot.dpr, 0, 0)
        staticCacheKey = ''
      }
      refreshLayoutMetrics()
    }

    function ensureStaticLayer(resolvedApp: ReturnType<typeof resolveAppearance>) {
      const sf = starfieldRef.current
      if (!staticCtx || sf.cw <= 0 || sf.ch <= 0) return

      const specs = satSpecsRef.current
      const activeDragId = dragOverRef.current
      const activeHoverId = hoveredSatRef.current
      let occupiedMask = 0
      let dropTrackIdx = -1
      let hoverTrackIdx = -1
      for (let i = 0; i < specs.length; i++) {
        const s = specs[i]
        occupiedMask |= 1 << s.track.index
        if (s.sat.id === activeDragId) dropTrackIdx = s.track.index
        if (s.sat.id === activeHoverId) hoverTrackIdx = s.track.index
      }

      const key = `${sf.pixelWidth}|${sf.pixelHeight}|${layoutMetrics.cx.toFixed(1)}|${layoutMetrics.cy.toFixed(1)}|${layoutMetrics.arenaW.toFixed(1)}|${layoutMetrics.arenaH.toFixed(1)}|${resolvedApp.canvasGlowInner}|${resolvedApp.canvasGlowMid}|${occupiedMask}|${hoverTrackIdx}|${dropTrackIdx}`
      if (key === staticCacheKey) return
      staticCacheKey = key

      const cw = sf.cw
      const ch = sf.ch
      const { cx, cy, arenaW, arenaH } = layoutMetrics
      staticCtx.clearRect(0, 0, cw, ch)

      const glow = staticCtx.createRadialGradient(cx, cy, 16, cx, cy, Math.max(cw, ch) * 0.52)
      glow.addColorStop(0, resolvedApp.canvasGlowInner)
      glow.addColorStop(0.45, resolvedApp.canvasGlowMid)
      glow.addColorStop(1, resolvedApp.canvasGlowOuter)
      staticCtx.fillStyle = glow
      staticCtx.fillRect(0, 0, cw, ch)

      if (arenaW > 0 && arenaH > 0) {
        for (let i = 0; i < BRIDGE_ORBIT_TRACKS.length; i++) {
          const track = BRIDGE_ORBIT_TRACKS[i]
          const { rx, ry } = computeEllipticalOrbitRadii(track.radius, arenaW, arenaH)
          const occupied = (occupiedMask & (1 << track.index)) !== 0
          const isDropTrack = dropTrackIdx === track.index
          const isHoverTrack = hoverTrackIdx === track.index

          staticCtx.save()
          staticCtx.beginPath()
          staticCtx.ellipse(cx, cy, rx, ry, 0, 0, TAU)
          if (isDropTrack) {
            staticCtx.setLineDash([])
            staticCtx.strokeStyle = 'rgba(45, 212, 191, 0.78)'
            staticCtx.lineWidth = 2.0
            staticCtx.shadowColor = 'rgba(56, 189, 248, 0.75)'
            staticCtx.shadowBlur = 12
          } else if (occupied) {
            staticCtx.setLineDash(track.displayIndex % 2 === 0 ? [5, 7] : [])
            staticCtx.strokeStyle = isHoverTrack
              ? 'rgba(186, 230, 253, 0.46)'
              : 'rgba(148, 163, 184, 0.18)'
            staticCtx.lineWidth = isHoverTrack ? 1.4 : 0.95
          } else {
            staticCtx.setLineDash([2, 8])
            staticCtx.strokeStyle = 'rgba(148, 163, 184, 0.11)'
            staticCtx.lineWidth = 0.9
          }
          staticCtx.stroke()
          staticCtx.restore()
        }
      }
    }

    function updateSatellitesDom(stepScale: number) {
      const { arenaW, arenaH } = layoutMetrics
      if (arenaW <= 0 || arenaH <= 0) return
      const cx = arenaW / 2
      const cy = arenaH / 2
      const canOrbit =
        stepScale > 0 &&
        motionActiveRef.current &&
        draggingRef.current === null &&
        !externalDragRef.current

      const specs = satSpecsRef.current
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i]
        let angle = anglesRef.current.get(spec.sat.id) ?? spec.initialAngle
        if (canOrbit && hoveredSatRef.current !== spec.sat.id) {
          angle = (angle + spec.speed * stepScale + 360) % 360
          anglesRef.current.set(spec.sat.id, angle)
        }
        const el = satDomRefs.current.get(spec.sat.id)
        if (!el) continue
        const rad = (angle * Math.PI) / 180
        const { rx, ry } = computeEllipticalOrbitRadii(spec.orbitRadius, arenaW, arenaH)
        const x = cx + Math.cos(rad) * rx
        const y = cy + Math.sin(rad) * ry
        // Compositor-only transform: ZERO main-thread layout/reflow!
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`
      }
    }

    let frozenTimestamp = performance.now()

    function drawFrame(now: number, stepScale: number, phase: MotionPhase) {
      const sf = starfieldRef.current
      if (!ctx || sf.cw <= 0 || sf.ch <= 0) return

      const cw = sf.cw
      const ch = sf.ch
      const currentAppearance = appearanceRef.current
      const resolvedApp = resolveAppearance(currentAppearance)

      ensureStaticLayer(resolvedApp)
      ctx.clearRect(0, 0, cw, ch)
      if (staticCtx) {
        ctx.drawImage(staticLayer, 0, 0, cw, ch)
      }

      const stardust = computeStardustCounts(
        currentAppearance.stardust_density,
        sf.deepStars.length,
        sf.ringParticles.length,
      )
      const softMotion = currentAppearance.soft_motion
      const moveScale = motionActiveRef.current ? stepScale : 0
      if (moveScale > 0) {
        frozenTimestamp = now
      }
      const pulseTime = moveScale > 0 ? now : frozenTimestamp
      const { cx, cy } = layoutMetrics
      const isIdlePhase = phase === 'idle'

      // Deep background stars (drift + optional twinkle skipped in idle for extra CPU savings)
      const deepStars = sf.deepStars
      const deepLen = deepStars.length
      for (let i = 0; i < stardust.deepCount; i++) {
        const st = deepStars[i]
        if (moveScale > 0) {
          st.x += 0.12 * st.z * moveScale
          if (st.x > cw) st.x -= cw
        }
        const pulse =
          softMotion && !isIdlePhase
            ? st.alpha * (0.65 + 0.35 * Math.sin(pulseTime * 0.002 + st.phase))
            : st.alpha * 0.85
        const color = resolvedApp.isDefaultDeepSpace
          ? st.color
          : resolvedApp.deepStarPalette[i & 1]
        pushParticle(color, pulse, st.x, st.y, st.size)
      }

      if (stardust.extraDeepCount > 0 && deepLen > 0) {
        const safeCw = Math.max(1, cw)
        const safeCh = Math.max(1, ch)
        for (let i = 0; i < stardust.extraDeepCount; i++) {
          const base = deepStars[i % deepLen]
          const ex = (base.x + ((i * 137.5) % safeCw)) % safeCw
          const ey = (base.y + ((i * 83.2) % safeCh)) % safeCh
          const pulse =
            softMotion && !isIdlePhase
              ? base.alpha * 0.78 * (0.65 + 0.35 * Math.sin(pulseTime * 0.0018 + base.phase + i))
              : base.alpha * 0.68
          const color = resolvedApp.isDefaultDeepSpace
            ? base.color
            : resolvedApp.deepStarPalette[(i + 1) & 1]
          pushParticle(color, pulse, ex, ey, Math.max(0.4, base.size * 0.88))
        }
      }

      const ringScale = Math.min(1, Math.max(0.42, Math.min(cw, ch) / 560))
      const ringParticles = sf.ringParticles
      const ringLen = ringParticles.length
      const ringPaletteLen = resolvedApp.ringPalette.length
      for (let i = 0; i < stardust.ringCount; i++) {
        const p = ringParticles[i]
        if (moveScale > 0) {
          p.theta += p.speed * moveScale
        }
        const scaledRadius = p.radius * ringScale
        const x3d = Math.cos(p.theta) * scaledRadius
        const z3d = Math.sin(p.theta) * scaledRadius
        const y3d = z3d * p.tiltX + p.yOffset * ringScale

        const projX = cx + (x3d * p.cosZ - y3d * p.sinZ)
        const projY = cy + (x3d * p.sinZ + y3d * p.cosZ)

        const depthNorm = (z3d / scaledRadius + 1) * 0.5
        const radiusScale = 0.65 + depthNorm * 0.65
        const alpha = 0.18 + depthNorm * 0.74
        const color = resolvedApp.isDefaultDeepSpace
          ? p.color
          : resolvedApp.ringPalette[i % ringPaletteLen]

        pushParticle(color, alpha, projX, projY, p.size * radiusScale)
      }

      if (stardust.extraRingCount > 0 && ringLen > 0) {
        for (let i = 0; i < stardust.extraRingCount; i++) {
          const p = ringParticles[i % ringLen]
          const theta = p.theta + Math.PI * 0.618 + (i % 7) * 0.25
          const scaledRadius = (p.radius + ((i % 5) - 2) * 5) * ringScale
          const x3d = Math.cos(theta) * scaledRadius
          const z3d = Math.sin(theta) * scaledRadius
          const y3d = z3d * p.tiltX + p.yOffset * -0.8 * ringScale

          const projX = cx + (x3d * p.cosZ - y3d * p.sinZ)
          const projY = cy + (x3d * p.sinZ + y3d * p.cosZ)

          const depthNorm = (z3d / scaledRadius + 1) * 0.5
          const radiusScale = 0.58 + depthNorm * 0.58
          const alpha = 0.14 + depthNorm * 0.58
          const color = resolvedApp.isDefaultDeepSpace
            ? p.color
            : resolvedApp.ringPalette[(i + 1) % ringPaletteLen]

          pushParticle(color, alpha, projX, projY, p.size * 0.86 * radiusScale)
        }
      }

      flushBuckets()
      updateSatellitesDom(moveScale)
    }

    const scheduler = createMotionScheduler({
      onTick: (now, stepScale, phase) => {
        if (disposed) return
        drawFrame(now, stepScale, phase)
      },
      onPhaseChange: phase => {
        if (disposed) return
        onPhaseChangeRef.current?.(phase)
      },
    })

    function syncLoop() {
      if (disposed) return
      scheduler.setEnabled(motionActiveRef.current)
    }

    function drawNow() {
      if (disposed) return
      drawFrame(performance.now(), 0, scheduler.getPhase())
    }

    controllerRef.current = { drawNow, syncLoop }

    syncViewport()
    drawNow()
    syncLoop()

    const onResize = () => {
      syncViewport()
      drawNow()
    }

    const onUserActivity = () => {
      scheduler.noteActivity()
    }

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onResize)
      ro.observe(wrap)
      if (arenaRef.current) ro.observe(arenaRef.current)
    }
    window.addEventListener('resize', onResize, { passive: true })
    window.addEventListener('pointermove', onUserActivity, { passive: true })
    window.addEventListener('pointerdown', onUserActivity, { passive: true })
    window.addEventListener('wheel', onUserActivity, { passive: true })
    window.addEventListener('keydown', onUserActivity, { passive: true })
    window.addEventListener('focus', onUserActivity, { passive: true })

    return () => {
      disposed = true
      controllerRef.current = null
      scheduler.dispose()
      if (tiltRafRef.current !== null) {
        cancelAnimationFrame(tiltRafRef.current)
        tiltRafRef.current = null
      }
      ro?.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onUserActivity)
      window.removeEventListener('pointerdown', onUserActivity)
      window.removeEventListener('wheel', onUserActivity)
      window.removeEventListener('keydown', onUserActivity)
      window.removeEventListener('focus', onUserActivity)
    }
  }, [bridgeWrapRef, canvasRef])

  // Effect 2: Redraw & start/stop scheduler when hover/drag/motion/satellites change — ZERO canvas resize or particle rebuild!
  useEffect(() => {
    const controller = controllerRef.current
    if (!controller) return
    controller.syncLoop()
    controller.drawNow()
  }, [motionActive, dragOverTargetId, hoveredSatId, draggingItemId, satSpecs])

  // Effect 3: Redraw canvas immediately on appearance live-preview changes without resizing canvas or unpausing rAF.
  useEffect(() => {
    controllerRef.current?.drawNow()
    if (!appearance.soft_motion && stageRef.current) {
      stageRef.current.style.transform = DEFAULT_TILT
    }
  }, [appearance])

  const mainId = mainStar?.id ?? 'main'
  const mainCount = counts.get(mainId) ?? 0
  const anyDragActive = Boolean(draggingItemId || externalDragActive)
  const isMainDropActive = Boolean(anyDragActive && dragOverTargetId === mainId)
  const isMainOpen = openDrawerTarget?.type === 'main' && openDrawerTarget.id === mainId

  useEffect(() => {
    if (anyDragActive && stageRef.current) {
      stageRef.current.style.transform = 'none'
    } else if (stageRef.current && stageRef.current.style.transform === 'none') {
      stageRef.current.style.transform = DEFAULT_TILT
    }
  }, [anyDragActive])

  function handleMainMouseMove(e: MouseEvent<HTMLDivElement>) {
    if (!motionActive || anyDragActive || !appearanceRef.current.soft_motion) return
    const target = e.currentTarget
    const clientX = e.clientX
    const clientY = e.clientY
    if (tiltRafRef.current !== null) return
    tiltRafRef.current = requestAnimationFrame(() => {
      tiltRafRef.current = null
      const el = stageRef.current
      if (!el || !motionActiveRef.current || draggingRef.current || externalDragRef.current) return
      const rect = target.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const nx = (clientX - rect.left) / rect.width - 0.5
      const ny = (clientY - rect.top) / rect.height - 0.5
      el.style.transform = `perspective(950px) rotateY(${(nx * 14).toFixed(2)}deg) rotateX(${(-ny * 14).toFixed(2)}deg)`
    })
  }

  function handleMainMouseLeave() {
    if (tiltRafRef.current !== null) {
      cancelAnimationFrame(tiltRafRef.current)
      tiltRafRef.current = null
    }
    if (stageRef.current) {
      stageRef.current.style.transform = anyDragActive ? 'none' : DEFAULT_TILT
    }
  }

  const satIconSize = arenaSize.w <= 360 || arenaSize.h <= 230 ? 24 : 34

  return (
    <div id="orbitArena" ref={arenaRef} className="orbit-arena">
      <div
        id="singularityStage"
        ref={stageRef}
        data-drop-target="main"
        data-target-id={mainId}
        data-drop-active={isMainDropActive ? 'true' : 'false'}
        className={`singularity-stage${isMainDropActive ? ' drop-active' : ''}${isMainOpen ? ' is-selected' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={`主星球 ${mainStar?.name ?? '主星球'}，当前 ${mainCount} 项，点击展开或拖入归类`}
        aria-pressed={isMainOpen}
        style={{ transform: anyDragActive ? 'none' : DEFAULT_TILT }}
        onClick={() => onSelectMain(mainId)}
        onContextMenu={e => {
          if (!mainStar || !onContextMenuTarget) return
          e.preventDefault()
          e.stopPropagation()
          onContextMenuTarget(mainStar, e.clientX, e.clientY)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onSelectMain(mainId)
          }
        }}
        onMouseMove={handleMainMouseMove}
        onMouseLeave={handleMainMouseLeave}
        onDragEnter={e => {
          const mode = canAcceptDrag(e, draggingItemId, externalDragActive)
          if (!mode) return
          const effect = resolveCompatibleDropEffect(e.dataTransfer?.effectAllowed, mode)
          e.preventDefault()
          e.stopPropagation()
          if (e.dataTransfer) {
            e.dataTransfer.dropEffect = effect
          }
          onDragEnterTarget(mainId, 'main', mode === 'external')
        }}
        onDragOver={e => {
          const mode = canAcceptDrag(e, draggingItemId, externalDragActive)
          if (!mode) return
          const effect = resolveCompatibleDropEffect(e.dataTransfer?.effectAllowed, mode)
          e.preventDefault()
          e.stopPropagation()
          if (e.dataTransfer) {
            e.dataTransfer.dropEffect = effect
          }
          onDragEnterTarget(mainId, 'main', mode === 'external')
        }}
        onDragLeave={e => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
          onDragLeaveTarget(mainId)
        }}
        onDrop={e => {
          const mode = canAcceptDrag(e, draggingItemId, externalDragActive)
          if (!mode) return
          e.preventDefault()
          e.stopPropagation()
          if (mode === 'external') {
            onExternalDropOnTarget(mainId, 'main', Array.from(e.dataTransfer?.files ?? []))
            return
          }
          onDropOnTarget(mainId, 'main', readDraggedItemId(e), readDraggedBatchIds(e))
        }}
      >
        <div
          className="singularity-halo"
          style={{ background: isMainDropActive ? undefined : planetType.haloBg }}
        />
        <div
          key={shockwaveTick}
          id="burstShockwave"
          className={`burst-shockwave${shockwaveTick > 0 ? ' fire' : ''}`}
        />

        {/* Volumetric Nebula Crystal Core */}
        <div
          className="nebula-planet-core"
          style={
            isMainDropActive
              ? { background: planetType.coreBg }
              : { background: planetType.coreBg, boxShadow: planetType.coreShadow }
          }
        >
          <div className="plasma-swirl-a" />
          <div className="plasma-swirl-b" />
          <div className="planet-fresnel" />
          <div className="core-planet-readout">
            <span id="corePlanetMeta" className="core-planet-count">
              {mainCount}
            </span>
            <span id="corePlanetTitle" className="core-planet-subtitle">
              {isMainDropActive
                ? externalDragActive
                  ? '松手创建快捷引用'
                  : draggingBatchCount > 1
                    ? `移动 ${draggingBatchCount} 项`
                    : '松手归入主星'
                : '项文件'}
            </span>
          </div>
        </div>

        {/* Counter-rotating Astrolabe SVG Rings */}
        <svg className="astrolabe-svg" viewBox="0 0 340 340" fill="none" aria-hidden="true">
          <defs>
            <linearGradient
              id="astroRingGrad"
              x1="20"
              y1="50"
              x2="320"
              y2="290"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.85" />
              <stop offset="50%" stopColor="#c084fc" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#f5d08a" stopOpacity="0.85" />
            </linearGradient>
          </defs>
          <g className="astro-cw">
            <circle
              cx="170"
              cy="170"
              r="138"
              stroke={isMainDropActive ? 'rgba(45, 212, 191, 0.72)' : 'rgba(125, 211, 252, 0.28)'}
              strokeWidth={isMainDropActive ? '1.6' : '1'}
              strokeDasharray="3 7"
            />
            <circle
              cx="170"
              cy="170"
              r="152"
              stroke="url(#astroRingGrad)"
              strokeWidth={isMainDropActive ? '2.2' : '1.2'}
              strokeDasharray="28 16 4 16"
            />
            <circle cx="170" cy="18" r="3" fill="#38bdf8" />
            <circle cx="170" cy="322" r="3" fill="#c084fc" />
            <circle cx="18" cy="170" r="2.8" fill="#2dd4bf" />
            <circle cx="322" cy="170" r="2.8" fill="#f5d08a" />
          </g>
          <g className="astro-ccw">
            <circle
              cx="170"
              cy="170"
              r="112"
              stroke={isMainDropActive ? 'rgba(56, 189, 248, 0.72)' : 'rgba(192, 132, 252, 0.35)'}
              strokeWidth={isMainDropActive ? '1.9' : '1.3'}
              strokeDasharray="12 8"
            />
            <path
              d="M170 48V58M170 282V292M48 170H58M282 170H292"
              stroke={isMainDropActive ? '#5eead4' : '#7dd3fc'}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>
        </svg>
      </div>

      {/* Orbiting Star-Emblem Satellites Layer */}
      <div id="satellitesLayer" className="satellites-layer">
        {satSpecs.map(spec => {
          const satId = spec.sat.id
          const satCount = counts.get(satId) ?? 0
          const isOpen = openDrawerTarget?.type === 'sat' && openDrawerTarget.id === satId
          const isDropActive = Boolean(anyDragActive && dragOverTargetId === satId)
          const angle = anglesRef.current.get(satId) ?? spec.initialAngle
          const rad = (angle * Math.PI) / 180
          const { rx, ry } = computeEllipticalOrbitRadii(
            spec.orbitRadius,
            arenaSize.w,
            arenaSize.h,
          )
          const initLeft = arenaSize.w / 2 + Math.cos(rad) * rx
          const initTop = arenaSize.h / 2 + Math.sin(rad) * ry

          return (
            <button
              key={satId}
              id={`sat-node-${satId}`}
              ref={el => {
                if (el) satDomRefs.current.set(satId, el)
                else satDomRefs.current.delete(satId)
              }}
              type="button"
              data-drop-target="satellite"
              data-target-id={satId}
              data-drop-active={isDropActive ? 'true' : 'false'}
              className={`satellite-orb${isOpen ? ' is-selected' : ''}${isDropActive ? ' drop-active' : ''}`}
              title={`${spec.sat.name} · ${spec.track.name} · ${satCount} 项（点击展开 / 拖入归类）`}
              aria-label={`卫星 ${spec.sat.name}，${satCount} 项，点击展开或拖入归类`}
              aria-pressed={isOpen}
              style={{
                left: '0px',
                top: '0px',
                transform: `translate3d(${initLeft.toFixed(1)}px, ${initTop.toFixed(1)}px, 0) translate(-50%, -50%)`,
              }}
              onMouseEnter={() => setHoveredSatId(satId)}
              onMouseLeave={() => setHoveredSatId(prev => (prev === satId ? null : prev))}
              onFocus={() => setHoveredSatId(satId)}
              onBlur={() => setHoveredSatId(prev => (prev === satId ? null : prev))}
              onClick={e => {
                e.stopPropagation()
                onSelectSatellite(satId)
              }}
              onContextMenu={e => {
                if (!onContextMenuTarget) return
                e.preventDefault()
                e.stopPropagation()
                onContextMenuTarget(spec.sat, e.clientX, e.clientY)
              }}
              onDragEnter={e => {
                const mode = canAcceptDrag(e, draggingItemId, externalDragActive)
                if (!mode) return
                const effect = resolveCompatibleDropEffect(e.dataTransfer?.effectAllowed, mode)
                e.preventDefault()
                e.stopPropagation()
                if (e.dataTransfer) {
                  e.dataTransfer.dropEffect = effect
                }
                onDragEnterTarget(satId, 'satellite', mode === 'external')
              }}
              onDragOver={e => {
                const mode = canAcceptDrag(e, draggingItemId, externalDragActive)
                if (!mode) return
                const effect = resolveCompatibleDropEffect(e.dataTransfer?.effectAllowed, mode)
                e.preventDefault()
                e.stopPropagation()
                if (e.dataTransfer) {
                  e.dataTransfer.dropEffect = effect
                }
                onDragEnterTarget(satId, 'satellite', mode === 'external')
              }}
              onDragLeave={e => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                onDragLeaveTarget(satId)
              }}
              onDrop={e => {
                const mode = canAcceptDrag(e, draggingItemId, externalDragActive)
                if (!mode) return
                e.preventDefault()
                e.stopPropagation()
                if (mode === 'external') {
                  onExternalDropOnTarget(satId, 'satellite', Array.from(e.dataTransfer?.files ?? []))
                  return
                }
                onDropOnTarget(satId, 'satellite', readDraggedItemId(e), readDraggedBatchIds(e))
              }}
            >
              {isDropActive && (
                <span
                  className="sat-drop-ring"
                  style={{ borderColor: spec.palette.hex, boxShadow: `0 0 18px ${spec.palette.ring}` }}
                  aria-hidden="true"
                />
              )}
              {isDropActive && !externalDragActive && draggingBatchCount > 1 && (
                <span className="sat-batch-drop-badge" aria-hidden="true">
                  移动 {draggingBatchCount} 项
                </span>
              )}
              <StarEmblem
                satType={spec.satType}
                color={spec.color}
                sizePx={satIconSize}
                highlighted={isOpen || isDropActive}
                name={spec.sat.name}
                count={satCount}
                pinned={Boolean(spec.sat.pinned)}
              />
            </button>
          )
        })}
      </div>
    </div>
  )
})
