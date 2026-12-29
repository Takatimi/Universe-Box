import { memo, useEffect, useState, type FormEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  FilePlus,
  FolderPlus,
  Pin,
  PinOff,
  Trash2,
  X,
} from 'lucide-react'
import type { PickMode, Target, TargetPatch } from './native/types'
import {
  BRIDGE_ORBIT_TRACKS,
  decodeSatelliteTheme,
  encodeSatelliteTheme,
  getPlanetVisualType,
  PLANET_VISUAL_TYPES,
  SAT_EMBLEM_TYPES,
  SAT_PALETTE,
  type PlanetVisualTypeId,
  type SatColorId,
  type SatEmblemTypeId,
} from './bridgeTheme'
import { StarEmblem } from './StarEmblem'
import { getSatellitesForMain, resolveTargetRole } from './workspaceModel'

export type BridgeModalMode =
  | null
  | { type: 'new-planet' }
  | { type: 'edit-planet'; targetId: string }
  | { type: 'new-sat' }
  | { type: 'edit-sat'; targetId: string }
  | { type: 'add-external'; defaultTargetId: string | null }

type Props = {
  mode: BridgeModalMode
  activeMain: Target | undefined
  allTargets: Target[]
  mainStars: Target[]
  activeSatellites: Target[]
  onClose: () => void
  onCreatePlanet: (name: string, planetType: PlanetVisualTypeId) => void
  onUpdateTarget: (targetId: string, patch: TargetPatch) => void
  onCreateSatellite: (
    name: string,
    orbitIndex: number,
    satType: SatEmblemTypeId,
    color: SatColorId,
  ) => void
  onDeleteTarget: (targetId: string, reassignToTargetId: string | null) => void
  onReorderTargets: (orderedIds: string[]) => void
  onTogglePinTarget: (target: Target) => void
  onPickExternal: (targetId: string | null, pickMode: PickMode) => void
}

export const BridgeModal = memo(function BridgeModal({
  mode,
  activeMain,
  allTargets,
  mainStars,
  activeSatellites,
  onClose,
  onCreatePlanet,
  onUpdateTarget,
  onCreateSatellite,
  onDeleteTarget,
  onReorderTargets,
  onTogglePinTarget,
  onPickExternal,
}: Props) {
  const [name, setName] = useState('')
  const [planetType, setPlanetType] = useState<PlanetVisualTypeId>('nebula_cyan')
  const [satType, setSatType] = useState<SatEmblemTypeId>('app_hub')
  const [satColor, setSatColor] = useState<SatColorId>('teal')
  const [orbitIndex, setOrbitIndex] = useState<number>(1)
  const [orbitRadius, setOrbitRadius] = useState<number>(1.0)
  const [orbitSpeed, setOrbitSpeed] = useState<number>(1.0)
  const [parentId, setParentId] = useState<string>(activeMain?.id ?? 'main')
  const [externalTargetId, setExternalTargetId] = useState<string>('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [reassignTo, setReassignTo] = useState<string>('')

  const editingTarget =
    mode && (mode.type === 'edit-planet' || mode.type === 'edit-sat')
      ? allTargets.find(t => t.id === mode.targetId) ?? null
      : null

  useEffect(() => {
    if (!mode) return
    setConfirmDelete(false)
    setReassignTo('')

    if (mode.type === 'new-planet') {
      setName('')
      setPlanetType(PLANET_VISUAL_TYPES[mainStars.length % PLANET_VISUAL_TYPES.length].id)
    } else if (mode.type === 'edit-planet' && editingTarget) {
      setName(editingTarget.name)
      setPlanetType(getPlanetVisualType(editingTarget.planetTheme, editingTarget.id).id)
    } else if (mode.type === 'new-sat') {
      setName('')
      const used = new Set(activeSatellites.map(s => s.orbitIndex ?? 0))
      const firstFree = BRIDGE_ORBIT_TRACKS.find(t => !used.has(t.index)) ?? BRIDGE_ORBIT_TRACKS[0]
      setOrbitIndex(firstFree.index)
      setSatType('app_hub')
      setSatColor('teal')
    } else if (mode.type === 'edit-sat' && editingTarget) {
      setName(editingTarget.name)
      const decoded = decodeSatelliteTheme(editingTarget.planetTheme, editingTarget.id)
      setSatType(decoded.satType)
      setSatColor(decoded.color)
      setOrbitIndex(
        typeof editingTarget.orbitIndex === 'number'
          ? Math.max(0, Math.min(BRIDGE_ORBIT_TRACKS.length - 1, editingTarget.orbitIndex))
          : 0,
      )
      setOrbitRadius(editingTarget.orbitRadius ?? 1.0)
      setOrbitSpeed(editingTarget.orbitSpeed ?? 1.0)
      setParentId(editingTarget.parentId ?? activeMain?.id ?? 'main')
    } else if (mode.type === 'add-external') {
      setExternalTargetId(mode.defaultTargetId ?? activeMain?.id ?? '')
    }
  }, [mode, editingTarget?.id])

  if (!mode) return null

  const isPlanetEdit = mode.type === 'edit-planet' && editingTarget !== null
  const isSatEdit = mode.type === 'edit-sat' && editingTarget !== null

  const siblings = editingTarget
    ? resolveTargetRole(editingTarget) === 'main'
      ? mainStars
      : getSatellitesForMain(allTargets, editingTarget.parentId ?? activeMain?.id ?? 'main')
    : []
  const siblingIndex = editingTarget ? siblings.findIndex(s => s.id === editingTarget.id) : -1
  const canDelete = Boolean(
    editingTarget &&
      (resolveTargetRole(editingTarget) === 'satellite' || mainStars.length > 1),
  )
  const reassignOptions = editingTarget
    ? allTargets.filter(t => t.id !== editingTarget.id)
    : []

  function handleMoveSibling(direction: -1 | 1) {
    if (!editingTarget || siblingIndex < 0) return
    const nextIdx = siblingIndex + direction
    if (nextIdx < 0 || nextIdx >= siblings.length) return
    const ordered = siblings.map(s => s.id)
    ;[ordered[siblingIndex], ordered[nextIdx]] = [ordered[nextIdx], ordered[siblingIndex]]
    onReorderTargets(ordered)
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!mode || mode.type === 'add-external') return
    const cleaned = name.trim()
    if (!cleaned) return

    if (mode.type === 'new-planet') {
      onCreatePlanet(cleaned, planetType)
      onClose()
      return
    }
    if (mode.type === 'edit-planet' && editingTarget) {
      const patch: TargetPatch = {}
      if (cleaned !== editingTarget.name) patch.name = cleaned
      if (planetType !== (editingTarget.planetTheme ?? '')) patch.planetTheme = planetType
      if (Object.keys(patch).length > 0) {
        onUpdateTarget(editingTarget.id, patch)
      }
      onClose()
      return
    }
    if (mode.type === 'new-sat') {
      onCreateSatellite(cleaned, orbitIndex, satType, satColor)
      onClose()
      return
    }
    if (mode.type === 'edit-sat' && editingTarget) {
      const encodedTheme = encodeSatelliteTheme(satType, satColor)
      const patch: TargetPatch = {}
      if (cleaned !== editingTarget.name) patch.name = cleaned
      if (encodedTheme !== (editingTarget.planetTheme ?? '')) patch.planetTheme = encodedTheme
      if (orbitIndex !== (editingTarget.orbitIndex ?? null)) patch.orbitIndex = orbitIndex
      const nextRadius = Math.abs(orbitRadius - 1) < 0.005 ? null : Number(orbitRadius.toFixed(2))
      if (nextRadius !== (editingTarget.orbitRadius ?? null)) patch.orbitRadius = nextRadius
      const nextSpeed = Math.abs(orbitSpeed - 1) < 0.005 ? null : Number(orbitSpeed.toFixed(2))
      if (nextSpeed !== (editingTarget.orbitSpeed ?? null)) patch.orbitSpeed = nextSpeed
      if (parentId && parentId !== editingTarget.parentId) patch.parentId = parentId
      if (Object.keys(patch).length > 0) {
        onUpdateTarget(editingTarget.id, patch)
      }
      onClose()
    }
  }

  const titleText =
    mode.type === 'new-planet'
      ? '新建星球工作区'
      : mode.type === 'edit-planet'
        ? '自定义星球外观与设置'
        : mode.type === 'new-sat'
          ? '添加分类卫星'
          : mode.type === 'edit-sat'
            ? '自定义卫星类型与轨道'
            : '挂载非桌面快捷方式'

  return (
    <div
      id="modalOverlay"
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={titleText}
      onClick={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-card">
        <div className="modal-head">
          <h4 id="modalTitle" className="modal-title">
            {titleText}
          </h4>
          <button
            id="modalCloseBtn"
            type="button"
            className="modal-close-btn"
            aria-label="关闭弹窗"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        {mode.type === 'add-external' ? (
          <div className="modal-body-stack">
            <p className="modal-hint">
              通过系统原生文件选择器添加本地文件或文件夹，仅在 Universe Box 中建立快捷方式索引，
              <strong>绝不移动、复制或修改磁盘原件</strong>。
            </p>
            <div>
              <label className="modal-label" htmlFor="externalTargetSelect">
                归入目标轨道
              </label>
              <select
                id="externalTargetSelect"
                className="modal-input"
                value={externalTargetId}
                onChange={e => setExternalTargetId(e.target.value)}
              >
                <option value="">桌面待整理区</option>
                {mainStars.map(star => (
                  <optgroup key={star.id} label={star.name}>
                    <option value={star.id}>{star.name}（主星球）</option>
                    {getSatellitesForMain(allTargets, star.id).map(sat => (
                      <option key={sat.id} value={sat.id}>
                        └ {sat.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="modal-external-actions">
              <button
                type="button"
                className="modal-submit-btn flex-1"
                onClick={() => {
                  onPickExternal(externalTargetId || null, 'file')
                  onClose()
                }}
              >
                <FilePlus size={14} />
                <span>选择外部文件</span>
              </button>
              <button
                type="button"
                className="modal-secondary-btn flex-1"
                onClick={() => {
                  onPickExternal(externalTargetId || null, 'folder')
                  onClose()
                }}
              >
                <FolderPlus size={14} />
                <span>选择外部文件夹</span>
              </button>
            </div>
          </div>
        ) : (
          <form id="modalForm" className="modal-body-stack" onSubmit={handleSubmit}>
            <div>
              <label htmlFor="modalInput1" className="modal-label">
                {mode.type === 'new-planet' || mode.type === 'edit-planet' ? '星球名称' : '卫星名称'}
              </label>
              <input
                id="modalInput1"
                type="text"
                autoFocus
                required
                maxLength={24}
                value={name}
                placeholder={
                  mode.type === 'new-planet'
                    ? '例如：AI 研发星 / 独立项目星'
                    : '例如：设计工具 / 常用脚本'
                }
                className="modal-input"
                onChange={e => setName(e.target.value)}
              />
            </div>

            {(mode.type === 'new-planet' || mode.type === 'edit-planet') && (
              <div>
                <label className="modal-label">选择星球类型（7 种宇宙风格）</label>
                <div id="planetTypeGrid" className="planet-type-grid custom-scroll">
                  {PLANET_VISUAL_TYPES.map(pt => {
                    const active = planetType === pt.id
                    return (
                      <button
                        key={pt.id}
                        type="button"
                        className={`planet-type-opt${active ? ' is-active' : ''}`}
                        onClick={() => setPlanetType(pt.id)}
                      >
                        <span
                          className="planet-type-swatch"
                          style={{
                            background: pt.coreBg,
                            boxShadow: `0 0 10px ${pt.accent}88`,
                          }}
                        />
                        <span className="truncate">{pt.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {(mode.type === 'new-sat' || mode.type === 'edit-sat') && (
              <>
                <div>
                  <label className="modal-label">卫星类型（5 种星芒样式）</label>
                  <div id="satTypeGrid" className="sat-type-grid">
                    {SAT_EMBLEM_TYPES.map(st => {
                      const active = satType === st.id
                      return (
                        <button
                          key={st.id}
                          type="button"
                          className={`sat-type-opt${active ? ' is-active' : ''}`}
                          onClick={() => {
                            setSatType(st.id)
                            setSatColor(st.defaultColor)
                          }}
                        >
                          <StarEmblem satType={st.id} color={st.defaultColor} sizePx={22} />
                          <span className="truncate">{st.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div>
                  <label className="modal-label">选择轨道（最多 5 条轨道）</label>
                  <div id="satOrbitGrid" className="sat-orbit-grid">
                    {BRIDGE_ORBIT_TRACKS.map(track => {
                      const active = orbitIndex === track.index
                      const countOnOrbit = activeSatellites.filter(
                        s => (s.orbitIndex ?? 0) === track.index,
                      ).length
                      return (
                        <button
                          key={track.index}
                          type="button"
                          className={`sat-orbit-opt${active ? ' is-active' : ''}`}
                          onClick={() => setOrbitIndex(track.index)}
                        >
                          <div className="sat-orbit-name">{track.name}</div>
                          <div
                            className={`sat-orbit-occ${countOnOrbit > 0 ? ' has-sats' : ''}`}
                          >
                            {countOnOrbit > 0 ? `${countOnOrbit} 颗` : '空闲'}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div>
                  <label className="modal-label">卫星微光色（5 种色板）</label>
                  <div id="colorSwatches" className="color-swatches">
                    {SAT_PALETTE.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        aria-label={`选择微光色 ${c.id}`}
                        className={`color-swatch-btn${satColor === c.id ? ' is-active' : ''}`}
                        style={{ backgroundColor: c.hex }}
                        onClick={() => setSatColor(c.id)}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}

            {isSatEdit && (
              <div className="modal-advanced-grid">
                {mainStars.length > 1 && (
                  <label className="modal-slider-field">
                    <span className="modal-label">所属主星球</span>
                    <select
                      className="modal-input"
                      value={parentId}
                      onChange={e => setParentId(e.target.value)}
                    >
                      {mainStars.map(m => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="modal-slider-field">
                  <span className="modal-label">半径微调 ({orbitRadius.toFixed(2)}x)</span>
                  <input
                    type="range"
                    min="0.85"
                    max="1.15"
                    step="0.01"
                    value={orbitRadius}
                    onChange={e => setOrbitRadius(Number(e.target.value))}
                  />
                </label>
                <label className="modal-slider-field">
                  <span className="modal-label">公转速度 ({orbitSpeed.toFixed(2)}x)</span>
                  <input
                    type="range"
                    min="0.50"
                    max="2.00"
                    step="0.05"
                    value={orbitSpeed}
                    onChange={e => setOrbitSpeed(Number(e.target.value))}
                  />
                </label>
              </div>
            )}

            {(isPlanetEdit || isSatEdit) && editingTarget && (
              <div className="modal-manage-bar">
                <button
                  type="button"
                  className="modal-mini-btn"
                  onClick={() => onTogglePinTarget(editingTarget)}
                >
                  {editingTarget.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                  <span>{editingTarget.pinned ? '取消置顶' : '置顶'}</span>
                </button>
                {siblings.length > 1 && siblingIndex >= 0 && (
                  <>
                    <button
                      type="button"
                      className="modal-mini-btn"
                      disabled={siblingIndex === 0}
                      onClick={() => handleMoveSibling(-1)}
                    >
                      <ArrowUp size={13} /> 上移
                    </button>
                    <button
                      type="button"
                      className="modal-mini-btn"
                      disabled={siblingIndex === siblings.length - 1}
                      onClick={() => handleMoveSibling(1)}
                    >
                      <ArrowDown size={13} /> 下移
                    </button>
                  </>
                )}
                {canDelete && !confirmDelete && (
                  <button
                    type="button"
                    className="modal-mini-btn danger ml-auto"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 size={13} /> 删除
                  </button>
                )}
              </div>
            )}

            {canDelete && confirmDelete && editingTarget && (
              <div className="modal-delete-box">
                <p className="modal-delete-desc">删除后，该轨道内的项目将迁移至：</p>
                <select
                  className="modal-input"
                  value={reassignTo}
                  onChange={e => setReassignTo(e.target.value)}
                >
                  <option value="">桌面待整理区</option>
                  {reassignOptions.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <div className="modal-delete-btns">
                  <button
                    type="button"
                    className="modal-mini-btn danger"
                    onClick={() => {
                      onDeleteTarget(editingTarget.id, reassignTo || null)
                      onClose()
                    }}
                  >
                    确认删除
                  </button>
                  <button
                    type="button"
                    className="modal-mini-btn"
                    onClick={() => setConfirmDelete(false)}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            <div className="modal-footer">
              <button
                id="modalCancelBtn"
                type="button"
                className="modal-cancel-btn"
                onClick={onClose}
              >
                取消
              </button>
              <button type="submit" className="modal-submit-btn">
                确认
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
})
