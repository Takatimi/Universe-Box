import {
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
  INTERNAL_DRAG_MIME,
  isExternalFileTransfer,
  isInternalItemTransfer,
  resolveCompatibleDropEffect,
} from './dragClassify'
import { StarEmblem } from './StarEmblem'
import {
  createEmptyStarfield,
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
  externalDragActive: boolean
  dragOverTargetId: string | null
  shockwaveTick: number
  onSelectMain: (mainId: string) => void
  onSelectSatellite: (satId: string) => void
  onDragEnterTarget: (targetId: string, kind: 'main' | 'satellite', isExternal?: boolean) => void
  onDragLeaveTarget: (targetId: string) => void
  onDropOnTarget: (targetId: string, kind: 'main' | 'satellite', transferredId: string | null) => void
  onExternalDropOnTarget: (targetId: string, kind: 'main' | 'satellite', files: File[]) => void
}

type CanvasController = {
  drawNow: () => void
  syncLoop: () => void
}

function readDraggedItemId(e: DragEvent): string | null {
  const custom = e.dataTransfer?.getData(INTERNAL_DRAG_MIME)
  if (custom && custom.trim()) return custom.trim()
  const plain = e.dataTransfer?.getData('text/plain')
  if (plain && plain.trim()) return plain.trim()
  return null
}

function canAcceptDrag(e: DragEvent, draggingItemId: string | null, externalDragActive: boolean): 'internal' | 'external' | null {
  if (isExternalFileTransfer(e.dataTransfer)) return 'external'
  if (isInternalItemTransfer(e.dataTransfer, draggingItemId)) return 'internal'
  if (externalDragActive) return 'external'
  return null
}

export function OrbitStage({
  bridgeWrapRef,
  canvasRef,
  mainStar,
  satellites,
  counts,
  openDrawerTarget,
  motionActive,
  appearance = DEFAULT_APPEARANCE,
  draggingItemId,
  externalDragActive,
  dragOverTargetId,
  shockwaveTick,
  onSelectMain,
  onSelectSatellite,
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
  const [tiltStyle, setTiltStyle] = useState<string>('perspective(950px) rotateY(0deg) rotateX(0deg)')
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

  // Track arena dimensions for crisp initial & resize satellite positioning
  useEffect(() => {
    const arena = arenaRef.current
    if (!arena) return
    const updateSize = () => {
      const rect = arena.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setArenaSize({ w: rect.width, h: rect.height })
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

  // Effect 1: Canvas lifecycle & resize ONLY.
  // Strictly isolated from hoveredSatId / dragOverTargetId / draggingItemId / motionActive
  // so hovering or switching drop targets NEVER resets canvas dimensions or particles (BUG-M2-QA-03).
  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = bridgeWrapRef.current
    if (!canvas || !wrap) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let rafId = 0
    let disposed = false

    function syncViewport() {
      if (!canvas || !wrap || !ctx) return
      const rect = wrap.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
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
      }
    }

    function getCoreCenter(): { cx: number; cy: number } {
      const sf = starfieldRef.current
      if (!wrap) return { cx: sf.cw * 0.42, cy: sf.ch * 0.48 }
      const wrapRect = wrap.getBoundingClientRect()
      const sRect = stageRef.current?.getBoundingClientRect()
      if (sRect && sRect.width > 0) {
        return {
          cx: sRect.left - wrapRect.left + sRect.width / 2,
          cy: sRect.top - wrapRect.top + sRect.height / 2,
        }
      }
      return { cx: sf.cw * 0.42, cy: sf.ch * 0.48 }
    }

    function updateSatellitesDom() {
      const arena = arenaRef.current
      if (!arena) return
      const rect = arena.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const cx = rect.width / 2
      const cy = rect.height / 2
      const canOrbit =
        motionActiveRef.current && draggingRef.current === null && !externalDragRef.current

      for (const spec of satSpecsRef.current) {
        let angle = anglesRef.current.get(spec.sat.id) ?? spec.initialAngle
        if (canOrbit && hoveredSatRef.current !== spec.sat.id) {
          angle = (angle + spec.speed + 360) % 360
          anglesRef.current.set(spec.sat.id, angle)
        }
        const el = satDomRefs.current.get(spec.sat.id)
        if (!el) continue
        const rad = (angle * Math.PI) / 180
        const { rx, ry } = computeEllipticalOrbitRadii(spec.orbitRadius, rect.width, rect.height)
        el.style.left = `${cx + Math.cos(rad) * rx}px`
        el.style.top = `${cy + Math.sin(rad) * ry}px`
      }
    }

    let frozenTimestamp = performance.now()

    function drawFrame(now: number, advanceMotion: boolean) {
      const sf = starfieldRef.current
      if (!ctx || sf.cw <= 0 || sf.ch <= 0) return

      const cw = sf.cw
      const ch = sf.ch
      ctx.clearRect(0, 0, cw, ch)
      const { cx, cy } = getCoreCenter()
      const currentAppearance = appearanceRef.current
      const resolvedApp = resolveAppearance(currentAppearance)
      const stardust = computeStardustCounts(
        currentAppearance.stardust_density,
        sf.deepStars.length,
        sf.ringParticles.length,
      )
      const softMotion = currentAppearance.soft_motion

      const glow = ctx.createRadialGradient(cx, cy, 16, cx, cy, Math.max(cw, ch) * 0.52)
      glow.addColorStop(0, resolvedApp.canvasGlowInner)
      glow.addColorStop(0.45, resolvedApp.canvasGlowMid)
      glow.addColorStop(1, resolvedApp.canvasGlowOuter)
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, cw, ch)

      const move = advanceMotion && motionActiveRef.current ? 1 : 0
      if (move === 1) {
        frozenTimestamp = now
      }
      const pulseTime = move === 1 ? now : frozenTimestamp

      for (let i = 0; i < stardust.deepCount; i++) {
        const st = sf.deepStars[i]
        st.x += 0.12 * st.z * move
        if (st.x > cw) st.x = 0
        const pulse = softMotion
          ? st.alpha * (0.65 + 0.35 * Math.sin(pulseTime * 0.002 + st.phase))
          : st.alpha * 0.85
        const color = resolvedApp.isDefaultDeepSpace
          ? st.color
          : resolvedApp.deepStarPalette[i % resolvedApp.deepStarPalette.length]
        ctx.beginPath()
        ctx.arc(st.x, st.y, st.size, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(${color}, ${pulse.toFixed(3)})`
        ctx.fill()
      }

      // Deterministic extra stardust above default density 50 without allocating or resizing canvas
      if (stardust.extraDeepCount > 0 && sf.deepStars.length > 0) {
        for (let i = 0; i < stardust.extraDeepCount; i++) {
          const base = sf.deepStars[i % sf.deepStars.length]
          const ex = (base.x + ((i * 137.5) % Math.max(1, cw))) % Math.max(1, cw)
          const ey = (base.y + ((i * 83.2) % Math.max(1, ch))) % Math.max(1, ch)
          const pulse = softMotion
            ? base.alpha * 0.78 * (0.65 + 0.35 * Math.sin(pulseTime * 0.0018 + base.phase + i))
            : base.alpha * 0.68
          const color = resolvedApp.isDefaultDeepSpace
            ? base.color
            : resolvedApp.deepStarPalette[(i + 1) % resolvedApp.deepStarPalette.length]
          ctx.beginPath()
          ctx.arc(ex, ey, Math.max(0.4, base.size * 0.88), 0, Math.PI * 2)
          ctx.fillStyle = `rgba(${color}, ${pulse.toFixed(3)})`
          ctx.fill()
        }
      }

      const ringScale = Math.min(1, Math.max(0.42, Math.min(cw, ch) / 560))
      for (let i = 0; i < stardust.ringCount; i++) {
        const p = sf.ringParticles[i]
        p.theta += p.speed * move

        const scaledRadius = p.radius * ringScale
        const x3d = Math.cos(p.theta) * scaledRadius
        const z3d = Math.sin(p.theta) * scaledRadius
        const y3d = z3d * p.tiltX + p.yOffset * ringScale

        const cosZ = Math.cos(p.tiltZ)
        const sinZ = Math.sin(p.tiltZ)
        const projX = cx + (x3d * cosZ - y3d * sinZ)
        const projY = cy + (x3d * sinZ + y3d * cosZ)

        const depthNorm = (z3d / scaledRadius + 1) * 0.5
        const radiusScale = 0.65 + depthNorm * 0.65
        const alpha = 0.18 + depthNorm * 0.74
        const color = resolvedApp.isDefaultDeepSpace
          ? p.color
          : resolvedApp.ringPalette[i % resolvedApp.ringPalette.length]

        ctx.beginPath()
        ctx.arc(projX, projY, p.size * radiusScale, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(${color}, ${alpha.toFixed(3)})`
        ctx.fill()
      }

      if (stardust.extraRingCount > 0 && sf.ringParticles.length > 0) {
        for (let i = 0; i < stardust.extraRingCount; i++) {
          const p = sf.ringParticles[i % sf.ringParticles.length]
          const theta = p.theta + Math.PI * 0.618 + (i % 7) * 0.25
          const scaledRadius = (p.radius + ((i % 5) - 2) * 5) * ringScale
          const x3d = Math.cos(theta) * scaledRadius
          const z3d = Math.sin(theta) * scaledRadius
          const y3d = z3d * p.tiltX + (p.yOffset * -0.8) * ringScale

          const cosZ = Math.cos(p.tiltZ)
          const sinZ = Math.sin(p.tiltZ)
          const projX = cx + (x3d * cosZ - y3d * sinZ)
          const projY = cy + (x3d * sinZ + y3d * cosZ)

          const depthNorm = (z3d / scaledRadius + 1) * 0.5
          const radiusScale = 0.58 + depthNorm * 0.58
          const alpha = 0.14 + depthNorm * 0.58
          const color = resolvedApp.isDefaultDeepSpace
            ? p.color
            : resolvedApp.ringPalette[(i + 1) % resolvedApp.ringPalette.length]

          ctx.beginPath()
          ctx.arc(projX, projY, p.size * 0.86 * radiusScale, 0, Math.PI * 2)
          ctx.fillStyle = `rgba(${color}, ${alpha.toFixed(3)})`
          ctx.fill()
        }
      }

      // 5 concentric elliptical orbital tracks (brighter on occupied, hovered, or drag-over orbits)
      const arena = arenaRef.current
      const arenaRect = arena?.getBoundingClientRect()
      if (arenaRect && arenaRect.width > 0) {
        const specs = satSpecsRef.current
        const activeDragId = dragOverRef.current
        const activeHoverId = hoveredSatRef.current
        for (const track of BRIDGE_ORBIT_TRACKS) {
          const { rx, ry } = computeEllipticalOrbitRadii(
            track.radius,
            arenaRect.width,
            arenaRect.height,
          )
          const satsOnTrack = specs.filter(s => s.track.index === track.index)
          const isDropTrack = satsOnTrack.some(s => s.sat.id === activeDragId)
          const isHoverTrack = satsOnTrack.some(s => s.sat.id === activeHoverId)

          ctx.save()
          ctx.beginPath()
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
          if (isDropTrack) {
            ctx.setLineDash([])
            ctx.strokeStyle = 'rgba(45, 212, 191, 0.78)'
            ctx.lineWidth = 2.0
            ctx.shadowColor = 'rgba(56, 189, 248, 0.75)'
            ctx.shadowBlur = 12
          } else if (satsOnTrack.length > 0) {
            ctx.setLineDash(track.displayIndex % 2 === 0 ? [5, 7] : [])
            ctx.strokeStyle = isHoverTrack
              ? 'rgba(186, 230, 253, 0.46)'
              : 'rgba(148, 163, 184, 0.18)'
            ctx.lineWidth = isHoverTrack ? 1.4 : 0.95
          } else {
            ctx.setLineDash([2, 8])
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)'
            ctx.lineWidth = 0.9
          }
          ctx.stroke()
          ctx.restore()
        }
      }

      updateSatellitesDom()
    }

    function loop(now: number) {
      if (disposed) return
      drawFrame(now, true)
      if (motionActiveRef.current) {
        rafId = requestAnimationFrame(loop)
      } else {
        rafId = 0
      }
    }

    function syncLoop() {
      if (disposed) return
      if (motionActiveRef.current) {
        if (!rafId) {
          rafId = requestAnimationFrame(loop)
        }
      } else if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    function drawNow() {
      if (disposed) return
      drawFrame(performance.now(), false)
    }

    controllerRef.current = { drawNow, syncLoop }

    syncViewport()
    drawNow()
    syncLoop()

    const onResize = () => {
      syncViewport()
      drawNow()
    }

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onResize)
      ro.observe(wrap)
      if (arenaRef.current) ro.observe(arenaRef.current)
    }
    window.addEventListener('resize', onResize)

    return () => {
      disposed = true
      controllerRef.current = null
      if (rafId) cancelAnimationFrame(rafId)
      ro?.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [bridgeWrapRef, canvasRef])

  // Effect 2: Redraw & start/stop rAF when hover/drag/motion/satellites change — ZERO canvas resize or particle rebuild!
  useEffect(() => {
    const controller = controllerRef.current
    if (!controller) return
    controller.syncLoop()
    controller.drawNow()
  }, [motionActive, dragOverTargetId, hoveredSatId, draggingItemId, satSpecs])

  // Effect 3: Redraw canvas immediately on appearance live-preview changes without resizing canvas or unpausing rAF.
  useEffect(() => {
    controllerRef.current?.drawNow()
    if (!appearance.soft_motion) {
      setTiltStyle('perspective(950px) rotateY(0deg) rotateX(0deg)')
    }
  }, [appearance])

  const mainId = mainStar?.id ?? 'main'
  const mainCount = counts.get(mainId) ?? 0
  const anyDragActive = Boolean(draggingItemId || externalDragActive)
  const isMainDropActive = Boolean(anyDragActive && dragOverTargetId === mainId)
  const isMainOpen = openDrawerTarget?.type === 'main' && openDrawerTarget.id === mainId

  function handleMainMouseMove(e: MouseEvent<HTMLDivElement>) {
    if (!motionActive || anyDragActive || !appearanceRef.current.soft_motion) return
    const rect = e.currentTarget.getBoundingClientRect()
    const nx = (e.clientX - rect.left) / rect.width - 0.5
    const ny = (e.clientY - rect.top) / rect.height - 0.5
    setTiltStyle(`perspective(950px) rotateY(${nx * 14}deg) rotateX(${-ny * 14}deg)`)
  }

  function handleMainMouseLeave() {
    setTiltStyle('perspective(950px) rotateY(0deg) rotateX(0deg)')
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
        style={{ transform: anyDragActive ? 'none' : tiltStyle }}
        onClick={() => onSelectMain(mainId)}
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
          onDropOnTarget(mainId, 'main', readDraggedItemId(e))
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
                left: `${initLeft}px`,
                top: `${initTop}px`,
                transform: 'translate(-50%, -50%)',
              }}
              onMouseEnter={() => setHoveredSatId(satId)}
              onMouseLeave={() => setHoveredSatId(prev => (prev === satId ? null : prev))}
              onFocus={() => setHoveredSatId(satId)}
              onBlur={() => setHoveredSatId(prev => (prev === satId ? null : prev))}
              onClick={e => {
                e.stopPropagation()
                onSelectSatellite(satId)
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
                onDropOnTarget(satId, 'satellite', readDraggedItemId(e))
              }}
            >
              {isDropActive && (
                <span
                  className="sat-drop-ring"
                  style={{ borderColor: spec.palette.hex, boxShadow: `0 0 18px ${spec.palette.ring}` }}
                  aria-hidden="true"
                />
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
}
