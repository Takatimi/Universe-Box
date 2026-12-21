import { memo, useId } from 'react'
import { getSatPalette, type SatColorId, type SatEmblemTypeId } from './bridgeTheme'

type Props = {
  satType: SatEmblemTypeId
  color: SatColorId
  sizePx?: number
  highlighted?: boolean
  name?: string
  count?: number
  pinned?: boolean
}

export const StarEmblem = memo(function StarEmblem({
  satType,
  color,
  sizePx = 34,
  highlighted = false,
  name,
  count,
  pinned = false,
}: Props) {
  const uid = useId().replace(/:/g, '')
  const pal = getSatPalette(color)
  const gradId = `sg-${uid}`
  const glow = highlighted
    ? `drop-shadow(0 0 11px ${pal.hex}) drop-shadow(0 0 22px ${pal.ring})`
    : `drop-shadow(0 0 7px ${pal.ring})`

  return (
    <div className="satellite-star-wrap">
      <div
        className="star-emblem"
        style={{
          width: `${sizePx}px`,
          height: `${sizePx}px`,
          filter: glow,
        }}
      >
        {satType === 'dev_core' && (
          <svg viewBox="0 0 40 40" className="w-full h-full overflow-visible" fill="none" aria-hidden="true">
            <defs>
              <radialGradient id={gradId} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
                <stop offset="45%" stopColor={pal.hex} stopOpacity="0.72" />
                <stop offset="100%" stopColor={pal.hex} stopOpacity="0.08" />
              </radialGradient>
            </defs>
            <path
              d="M20 2 L22.6 17.4 L38 20 L22.6 22.6 L20 38 L17.4 22.6 L2 20 L17.4 17.4 Z"
              fill={`url(#${gradId})`}
              stroke={pal.hex}
              strokeWidth="0.8"
              strokeOpacity="0.85"
            />
            <circle cx="20" cy="20" r="2.2" fill="#ffffff" />
          </svg>
        )}

        {satType === 'app_hub' && (
          <svg viewBox="0 0 40 40" className="w-full h-full overflow-visible" fill="none" aria-hidden="true">
            <path
              d="M20 3 L22 18 L37 20 L22 22 L20 37 L18 22 L3 20 L18 18 Z"
              fill={pal.hex}
              fillOpacity="0.82"
            />
            <path
              d="M9.5 9.5 L18.5 18.5 M30.5 9.5 L21.5 18.5 M30.5 30.5 L21.5 21.5 M9.5 30.5 L18.5 21.5"
              stroke={pal.hex}
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeOpacity="0.75"
            />
            <circle cx="20" cy="20" r="2.3" fill="#ffffff" />
          </svg>
        )}

        {satType === 'doc_vault' && (
          <svg viewBox="0 0 40 40" className="w-full h-full overflow-visible" fill="none" aria-hidden="true">
            <path
              d="M20 3 L21.8 18.2 L35 11.5 L21.8 20 L35 28.5 L21.8 21.8 L20 37 L18.2 21.8 L5 28.5 L18.2 20 L5 11.5 L18.2 18.2 Z"
              fill={pal.hex}
              fillOpacity="0.78"
              stroke="#ffffff"
              strokeOpacity="0.35"
              strokeWidth="0.6"
            />
            <circle cx="20" cy="20" r="2.1" fill="#ffffff" />
          </svg>
        )}

        {satType === 'media_orb' && (
          <svg viewBox="0 0 40 40" className="w-full h-full overflow-visible" fill="none" aria-hidden="true">
            <path
              d="M20 5 L32 20 L20 35 L8 20 Z"
              stroke={pal.hex}
              strokeWidth="1.35"
              fill={pal.hex}
              fillOpacity="0.16"
            />
            <path
              d="M20 1 L20 8 M20 32 L20 39 M1 20 L8 20 M32 20 L39 20"
              stroke={pal.hex}
              strokeWidth="1.1"
              strokeLinecap="round"
              strokeOpacity="0.8"
            />
            <path
              d="M20 13 L23 20 L20 27 L17 20 Z"
              fill="#ffffff"
              fillOpacity="0.92"
            />
          </svg>
        )}

        {satType === 'utility_sat' && (
          <svg viewBox="0 0 40 40" className="w-full h-full overflow-visible" fill="none" aria-hidden="true">
            <circle
              cx="20"
              cy="20"
              r="12.5"
              stroke={pal.hex}
              strokeWidth="1"
              strokeDasharray="10 5"
              strokeOpacity="0.75"
            />
            <path
              d="M20 6 L22 18 L34 20 L22 22 L20 34 L18 22 L6 20 L18 18 Z"
              fill={pal.hex}
              fillOpacity="0.85"
            />
            <circle cx="20" cy="20" r="2" fill="#ffffff" />
          </svg>
        )}
      </div>

      {name !== undefined && (
        <div className="satellite-star-label">
          {pinned && (
            <span className="sat-pin-star" aria-label="已置顶">
              ★
            </span>
          )}
          <span className="sat-name-text">{name}</span>
          {count !== undefined && (
            <span className="sat-count-text" style={{ color: pal.hex }}>
              {count}
            </span>
          )}
        </div>
      )}
    </div>
  )
})
