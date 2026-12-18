import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { deriveCelestialBody, type CelestialBody } from './orbitLayout'
import { syncOrbitAnimations, type OrbitAnimationLike } from './orbitMotion'
import './orbit.css'

type Props = {
  targets: { id: string; name: string }[]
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

export function Orbit({ targets, counts, visible, selected, dragging, select, drop }: Props) {
  const system = useRef<HTMLDivElement>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [over, setOver] = useState<string>()

  const bodies = useMemo(
    () => targets.map(target => ({ target, body: deriveCelestialBody(target.id) })),
    [targets],
  )
  const layoutKey = targets.map(t => t.id).join('\0')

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

    let cancelRamp = () => {}

    function adjust() {
      cancelRamp()
      const globalStop = document.hidden || !visible || reduced.matches
      cancelRamp = syncOrbitAnimations(collectOrbitAnimations(root!), {
        globalStop,
        dragging,
        pausedIds,
      })
    }

    adjust()
    document.addEventListener('visibilitychange', adjust)
    reduced.addEventListener('change', adjust)
    return () => {
      cancelRamp()
      document.removeEventListener('visibilitychange', adjust)
      reduced.removeEventListener('change', adjust)
    }
  }, [visible, dragging, hoveredId, focusedId, layoutKey])

  const satelliteEntries = bodies.filter(
    (entry): entry is { target: { id: string; name: string }; body: Extract<CelestialBody, { isStar: false }> } =>
      !entry.body.isStar,
  )

  return (
    <div className="system" ref={system}>
      {satelliteEntries.map(({ target, body }) => {
        const active =
          hoveredId === target.id ||
          focusedId === target.id ||
          selected === target.id ||
          (dragging && over === target.id)
        return (
          <span
            key={`track-${target.id}`}
            className="orbit-track"
            aria-hidden="true"
            data-active={active}
            style={{ '--orbit-radius': `${body.radiusCqw}cqw` } as CSSProperties}
          />
        )
      })}

      {bodies.map(({ target, body }) => {
        const { id, name } = target
        const isActive =
          hoveredId === id || focusedId === id || selected === id || (dragging && over === id)
        const style: CSSProperties = body.isStar
          ? {}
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
            onDragLeave={() => setOver(undefined)}
            onDrop={e => {
              e.preventDefault()
              setOver(undefined)
              if (dragging) drop(id)
            }}
          >
            <span className="sphere" />
            <span className="caption">
              {name} <small>{counts.get(id) ?? 0}</small>
            </span>
          </button>
        )
      })}
    </div>
  )
}
