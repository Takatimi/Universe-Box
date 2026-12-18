import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Target } from './native/types'
import {
  deriveSolarSystem,
  resolveStarThemeOption,
  type CelestialBody,
  type SatelliteOrbit,
} from './orbitLayout'
import { bindOrbitPauseLifecycle, type OrbitAnimationLike } from './orbitMotion'
import { derivePlanetTexture, deriveStarTexture } from './planetTexture'
import './orbit.css'

type Props = {
  targets: Target[]
  counts: Map<string | null, number>
  visible: boolean
  selected: string | null
  dragging: boolean
  select: (id: string) => void
  drop: (id: string) => void
}

function collectOrbitAnimations(root: HTMLElement): OrbitAnimationLike[] {
  return root
    .getAnimations({ subtree: true })
    .filter((a): a is CSSAnimation => a instanceof CSSAnimation && a.animationName === 'orbit')
    .map(anim => {
      const target = (anim.effect as KeyframeEffect | null)?.target
      const planetId = target instanceof HTMLElement ? (target.dataset.planetId ?? null) : null
      return {
        animationName: anim.animationName,
        planetId,
        get playbackRate() {
          return anim.playbackRate
        },
        set playbackRate(value: number) {
          anim.playbackRate = value
        },
        get playState() {
          return anim.playState
        },
        pause: () => anim.pause(),
        play: () => anim.play(),
      }
    })
}

function PlanetSurface({ body }: { body: SatelliteOrbit }) {
  const texture = useMemo(
    () => derivePlanetTexture(body.seed, body.archetype),
    [body.seed, body.archetype],
  )
  const toneColor = (tone: 'a' | 'b' | 'accent') =>
    tone === 'a' ? body.palette.bandA : tone === 'b' ? body.palette.bandB : body.palette.accent

  return (
    <svg className="surface" viewBox="0 0 100 100" aria-hidden="true">
      <g transform={`rotate(${body.surfaceTiltDeg} 50 50)`}>
        {texture.bands.map((band, idx) => (
          <path
            key={`b-${idx}`}
            d={band.d}
            fill="none"
            stroke={toneColor(band.tone)}
            strokeWidth={band.strokeWidth}
            strokeLinecap="round"
            opacity={band.opacity}
          />
        ))}
        {texture.blobs.map((blob, idx) => (
          <ellipse
            key={`f-${idx}`}
            cx={blob.cx}
            cy={blob.cy}
            rx={blob.rx}
            ry={blob.ry}
            fill={toneColor(blob.tone)}
            opacity={blob.opacity}
            transform={`rotate(${blob.rotate} ${blob.cx} ${blob.cy})`}
          />
        ))}
        {texture.craters.map((crater, idx) => (
          <g key={`c-${idx}`} opacity={crater.opacity}>
            <circle cx={crater.cx} cy={crater.cy} r={crater.r} fill="rgba(2, 6, 18, 0.52)" />
            <circle
              cx={crater.cx - crater.r * 0.18}
              cy={crater.cy - crater.r * 0.18}
              r={crater.r * 0.85}
              fill="none"
              stroke={body.palette.lit}
              strokeWidth="0.6"
              opacity="0.48"
            />
          </g>
        ))}
        {texture.grains.map((grain, idx) => (
          <circle
            key={`g-${idx}`}
            cx={grain.cx}
            cy={grain.cy}
            r={grain.r}
            fill={idx % 2 === 0 ? body.palette.lit : '#020612'}
            opacity={grain.opacity}
          />
        ))}
      </g>
    </svg>
  )
}

function StarSurface({ seed }: { seed: number }) {
  const texture = useMemo(() => deriveStarTexture(seed), [seed])
  return (
    <svg className="surface" viewBox="0 0 100 100" aria-hidden="true">
      {texture.granules.map((g, idx) => (
        <ellipse
          key={`sg-${idx}`}
          cx={g.cx}
          cy={g.cy}
          rx={g.rx}
          ry={g.ry}
          fill={g.tone === 'a' ? 'rgba(220, 253, 255, 0.45)' : 'rgba(24, 152, 232, 0.36)'}
          opacity={g.opacity}
          transform={`rotate(${g.rotate} ${g.cx} ${g.cy})`}
        />
      ))}
      {texture.filaments.map((f, idx) => (
        <path
          key={`sf-${idx}`}
          d={f.d}
          fill="none"
          stroke={f.tone === 'a' ? 'rgba(230, 254, 255, 0.5)' : 'rgba(94, 224, 255, 0.38)'}
          strokeWidth={f.strokeWidth}
          strokeLinecap="round"
          opacity={f.opacity}
        />
      ))}
    </svg>
  )
}

export function Orbit({ targets, counts, visible, selected, dragging, select, drop }: Props) {
  const system = useRef<HTMLDivElement>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [over, setOver] = useState<string>()

  const bodies = useMemo(() => {
    const derived = deriveSolarSystem(targets)
    return targets.map((target, index) => ({ target, body: derived[index] }))
  }, [targets])
  const layoutKey = targets
    .map(t => `${t.id}:${t.orbitIndex ?? ''}:${t.orbitRadius ?? ''}:${t.orbitSpeed ?? ''}`)
    .join('\0')

  useEffect(() => {
    if (!dragging) setOver(undefined)
  }, [dragging])

  useEffect(() => {
    const root = system.current
    if (!root) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const pausedIds = new Set<string>()
    if (hoveredId) pausedIds.add(hoveredId)
    if (focusedId) pausedIds.add(focusedId)

    return bindOrbitPauseLifecycle({
      doc: document,
      win: window,
      reducedMedia: reduced,
      getAnimations: () => collectOrbitAnimations(root),
      visible,
      dragging,
      pausedIds,
    })
  }, [visible, dragging, hoveredId, focusedId, layoutKey])

  const satelliteEntries = bodies.filter(
    (entry): entry is { target: Target; body: Extract<CelestialBody, { isStar: false }> } =>
      !entry.body.isStar,
  )

  const orbitTracks = useMemo(() => {
    const byRadius = new Map<number, { radiusCqw: number; ids: string[] }>()
    for (const { target, body } of satelliteEntries) {
      const existing = byRadius.get(body.radiusCqw)
      if (existing) {
        existing.ids.push(target.id)
      } else {
        byRadius.set(body.radiusCqw, { radiusCqw: body.radiusCqw, ids: [target.id] })
      }
    }
    return [...byRadius.values()].sort((a, b) => a.radiusCqw - b.radiusCqw)
  }, [satelliteEntries])

  return (
    <div className="system" ref={system}>
      {orbitTracks.map(track => {
        const active = track.ids.some(
          id => hoveredId === id || focusedId === id || selected === id || (dragging && over === id),
        )
        return (
          <span
            key={`track-${track.radiusCqw}`}
            className="orbit-track"
            aria-hidden="true"
            data-active={active}
            style={{ '--orbit-radius': `${track.radiusCqw}cqw` } as CSSProperties}
          />
        )
      })}

      {bodies.map(({ target, body }) => {
        const { id, name } = target
        const isActive =
          hoveredId === id || focusedId === id || selected === id || (dragging && over === id)
        const starStyle: CSSProperties | undefined = body.isStar
          ? (() => {
              const starOpt = resolveStarThemeOption(body.starTheme)
              return {
                '--star-core': starOpt.core,
                '--star-mid': starOpt.mid,
                '--star-limb': starOpt.limb,
                '--star-deep': starOpt.deep,
                '--star-halo': starOpt.halo,
                '--star-glow': starOpt.glow,
              } as CSSProperties
            })()
          : undefined
        const style: CSSProperties = body.isStar
          ? (starStyle ?? {})
          : ({
              '--orbit-radius': `${body.radiusCqw}cqw`,
              '--orbit-period': `${body.periodSec}s`,
              '--phase': `${body.phaseDeg}deg`,
              '--planet-scale': String(body.sizeScale),
              '--lit': body.palette.lit,
              '--mid': body.palette.mid,
              '--deep': body.palette.deep,
              '--shadow': body.palette.shadow,
              '--rim': body.palette.rim,
              '--glow': body.palette.glow,
              '--ring-tilt': `${body.ringTiltDeg}deg`,
              '--ring-inner': body.palette.ringInner,
              '--ring-outer': body.palette.ringOuter,
            } as CSSProperties)

        return (
          <button
            key={id}
            type="button"
            data-planet-id={id}
            data-archetype={body.isStar ? 'star' : body.archetype}
            data-theme={body.isStar ? body.starTheme : body.theme}
            data-pinned={Boolean(target.pinned)}
            data-active={isActive}
            data-over={dragging && over === id}
            className={body.isStar ? 'world sun' : 'world moon'}
            style={style}
            aria-pressed={selected === id}
            onMouseEnter={() => {
              if (!body.isStar) setHoveredId(id)
            }}
            onMouseLeave={() => {
              if (!body.isStar) setHoveredId(prev => (prev === id ? null : prev))
            }}
            onFocus={e => {
              if (!body.isStar && e.currentTarget.matches(':focus-visible')) setFocusedId(id)
            }}
            onBlur={() => {
              if (!body.isStar) setFocusedId(prev => (prev === id ? null : prev))
            }}
            onClick={() => select(id)}
            onDragOver={e => {
              if (!dragging) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              setOver(id)
            }}
            onDragLeave={() => setOver(prev => (prev === id ? undefined : prev))}
            onDrop={e => {
              e.preventDefault()
              setOver(undefined)
              if (dragging) drop(id)
            }}
          >
            <span className="planet-rig" aria-hidden="true">
              <span className="halo" />
              {body.isStar && <span className="star-ring" />}
              {!body.isStar && body.hasRing && <span className="ring ring-back" />}
              <span className="sphere">
                {body.isStar ? <StarSurface seed={body.seed} /> : <PlanetSurface body={body} />}
                {!body.isStar && <span className="terminator" />}
                <span className="atmosphere" />
                {!body.isStar && <span className="glint" />}
              </span>
              {!body.isStar && body.hasRing && <span className="ring ring-front" />}
            </span>
            <span className="caption">
              {target.pinned && <span className="pin-dot" aria-label="已置顶" title="已置顶">★</span>}
              {name} <small>{counts.get(id) ?? 0}</small>
            </span>
          </button>
        )
      })}
    </div>
  )
}
