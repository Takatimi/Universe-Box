import { useEffect, useRef, useState, type CSSProperties } from 'react'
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

export function Orbit({ targets, counts, visible, selected, dragging, select, drop }: Props) {
  const system = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [over, setOver] = useState<string>()
  const paused = hover || focus
  const layout = JSON.stringify(targets.map(t => t.id))

  useEffect(() => {
    const root = system.current!
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    function adjust() {
      cancelAnimationFrame(frame)
      const animations = root.getAnimations({ subtree: true }).filter(a => a instanceof CSSAnimation && a.animationName === 'orbit')
      const stop = document.hidden || !visible || dragging || reduced.matches
      const start = performance.now()
      const rate = animations[0]?.playbackRate ?? 1
      function tick() {
        const progress = stop ? 1 : Math.min(1, (performance.now() - start) / 220)
        const speed = rate + ((stop || paused ? 0 : 1) - rate) * progress
        animations.forEach(a => { a.playbackRate = speed })
        if (progress < 1) frame = requestAnimationFrame(tick)
      }
      tick()
    }
    adjust()
    document.addEventListener('visibilitychange', adjust)
    reduced.addEventListener('change', adjust)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', adjust)
      reduced.removeEventListener('change', adjust)
    }
  }, [visible, dragging, paused, layout])

  const satellites = targets.filter(t => t.id !== 'main')
  return <div className="system" ref={system}
    onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
    onFocus={e => setFocus(e.target.matches(':focus-visible'))}
    onBlur={() => setFocus(false)}>
    {targets.map(({ id, name }) => {
      const i = satellites.findIndex(t => t.id === id)
      return <button key={id} className={i < 0 ? 'world sun' : 'world moon'}
        style={{ '--phase': (i * 360 / satellites.length - 54) + 'deg', '--tone': i < 0 ? '0deg' : [0, 46, 78, -24][i % 4] + 'deg' } as CSSProperties}
        aria-pressed={selected === id} data-over={dragging && over === id}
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
        }}>
        <span className="sphere" />
        <span className="caption">{name} <small>{counts.get(id) ?? 0}</small></span>
      </button>
    })}
  </div>
}

