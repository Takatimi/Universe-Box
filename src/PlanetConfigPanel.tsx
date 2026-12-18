import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, RotateCcw, Trash2, X } from 'lucide-react'
import type { Target, TargetPatch } from './native/types'
import {
  ORBIT_LANES,
  PLANET_THEME_OPTIONS,
  STAR_THEME_OPTIONS,
} from './orbitLayout'
import { resolveTargetRole } from './workspaceModel'

type Props = {
  target: Target
  allTargets: Target[]
  mainStars: Target[]
  siblings: Target[]
  canDelete: boolean
  onClose: () => void
  onUpdate: (targetId: string, patch: TargetPatch) => void
  onReorder: (orderedIds: string[]) => void
  onDelete: (targetId: string, reassignToTargetId: string | null) => void
}

export function PlanetConfigPanel({
  target,
  allTargets,
  mainStars,
  siblings,
  canDelete,
  onClose,
  onUpdate,
  onReorder,
  onDelete,
}: Props) {
  const role = resolveTargetRole(target)
  const isMain = role === 'main'
  const [name, setName] = useState(target.name)
  const [orbitIndex, setOrbitIndex] = useState<string>(
    typeof target.orbitIndex === 'number' ? String(target.orbitIndex) : '',
  )
  const [orbitRadius, setOrbitRadius] = useState<number>(target.orbitRadius ?? 1.0)
  const [orbitSpeed, setOrbitSpeed] = useState<number>(target.orbitSpeed ?? 1.0)
  const [theme, setTheme] = useState<string>(target.planetTheme ?? '')
  const [parentId, setParentId] = useState<string>(target.parentId ?? mainStars[0]?.id ?? '')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [reassignTo, setReassignTo] = useState<string>('')

  useEffect(() => {
    setName(target.name)
    setOrbitIndex(typeof target.orbitIndex === 'number' ? String(target.orbitIndex) : '')
    setOrbitRadius(target.orbitRadius ?? 1.0)
    setOrbitSpeed(target.orbitSpeed ?? 1.0)
    setTheme(target.planetTheme ?? '')
    setParentId(target.parentId ?? mainStars[0]?.id ?? '')
    setConfirmDelete(false)
    setReassignTo('')
  }, [target.id, target.name, target.orbitIndex, target.orbitRadius, target.orbitSpeed, target.planetTheme, target.parentId, mainStars])

  const siblingIndex = siblings.findIndex(s => s.id === target.id)
  const themeList = isMain ? STAR_THEME_OPTIONS : PLANET_THEME_OPTIONS
  const reassignOptions = allTargets.filter(t => t.id !== target.id)

  function handleMove(direction: -1 | 1) {
    const nextIdx = siblingIndex + direction
    if (siblingIndex < 0 || nextIdx < 0 || nextIdx >= siblings.length) return
    const ordered = siblings.map(s => s.id)
    ;[ordered[siblingIndex], ordered[nextIdx]] = [ordered[nextIdx], ordered[siblingIndex]]
    onReorder(ordered)
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    const patch: TargetPatch = {}
    if (trimmed !== target.name) patch.name = trimmed
    if (!isMain && parentId && parentId !== target.parentId) {
      patch.parentId = parentId
    }
    if (!isMain) {
      const nextOrbitIdx = orbitIndex === '' ? null : Number(orbitIndex)
      if (nextOrbitIdx !== (target.orbitIndex ?? null)) {
        patch.orbitIndex = nextOrbitIdx
      }
      const nextRadius = Math.abs(orbitRadius - 1) < 0.005 ? null : Number(orbitRadius.toFixed(2))
      if (nextRadius !== (target.orbitRadius ?? null)) {
        patch.orbitRadius = nextRadius
      }
      const nextSpeed = Math.abs(orbitSpeed - 1) < 0.005 ? null : Number(orbitSpeed.toFixed(2))
      if (nextSpeed !== (target.orbitSpeed ?? null)) {
        patch.orbitSpeed = nextSpeed
      }
    }
    const nextTheme = theme === '' ? null : theme
    if (nextTheme !== (target.planetTheme ?? null)) {
      patch.planetTheme = nextTheme
    }
    if (Object.keys(patch).length > 0) {
      onUpdate(target.id, patch)
    }
    onClose()
  }

  function handleResetOrbit() {
    setOrbitIndex('')
    setOrbitRadius(1.0)
    setOrbitSpeed(1.0)
    setTheme('')
    onUpdate(target.id, isMain
      ? { planetTheme: null }
      : { orbitIndex: null, orbitRadius: null, orbitSpeed: null, planetTheme: null },
    )
  }

  return (
    <form className="config-panel" onSubmit={handleSave}>
      <div className="config-head">
        <strong>{isMain ? '主星球设置' : '卫星设置'}</strong>
        <button type="button" className="icon-btn" aria-label="关闭设置" onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      <label className="config-field">
        <span>名称</span>
        <input
          value={name}
          maxLength={24}
          required
          onChange={e => setName(e.target.value)}
        />
      </label>

      {!isMain && mainStars.length > 1 && (
        <label className="config-field">
          <span>所属主星球</span>
          <select value={parentId} onChange={e => setParentId(e.target.value)}>
            {mainStars.map(m => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </label>
      )}

      <label className="config-field">
        <span>星球外观</span>
        <select value={theme} onChange={e => setTheme(e.target.value)}>
          <option value="">默认派生</option>
          {themeList.map(opt => (
            <option key={opt.id} value={opt.id}>{opt.label}</option>
          ))}
        </select>
      </label>

      {!isMain && (
        <>
          <label className="config-field">
            <span>轨道层级</span>
            <select value={orbitIndex} onChange={e => setOrbitIndex(e.target.value)}>
              <option value="">自动分配</option>
              {ORBIT_LANES.map(lane => (
                <option key={lane.index} value={String(lane.index)}>
                  轨道 {lane.index + 1}（{lane.radiusCqw}cqw）
                </option>
              ))}
            </select>
          </label>

          <label className="config-field">
            <span>半径倍率 ({orbitRadius.toFixed(2)}x)</span>
            <input
              type="range"
              min="0.92"
              max="1.08"
              step="0.01"
              value={orbitRadius}
              onChange={e => setOrbitRadius(Number(e.target.value))}
            />
          </label>

          <label className="config-field">
            <span>公转速度 ({orbitSpeed.toFixed(2)}x)</span>
            <input
              type="range"
              min="0.50"
              max="2.00"
              step="0.05"
              value={orbitSpeed}
              onChange={e => setOrbitSpeed(Number(e.target.value))}
            />
          </label>
        </>
      )}

      {siblings.length > 1 && siblingIndex >= 0 && (
        <div className="config-row">
          <span className="config-label">同层排序</span>
          <div className="config-btn-group">
            <button
              type="button"
              className="mini-btn"
              disabled={siblingIndex === 0}
              onClick={() => handleMove(-1)}
              title="上移"
            >
              <ArrowUp size={13} /> 上移
            </button>
            <button
              type="button"
              className="mini-btn"
              disabled={siblingIndex === siblings.length - 1}
              onClick={() => handleMove(1)}
              title="下移"
            >
              <ArrowDown size={13} /> 下移
            </button>
          </div>
        </div>
      )}

      <div className="config-actions">
        <button type="submit" className="primary-btn">保存配置</button>
        <button type="button" className="mini-btn" onClick={handleResetOrbit} title="恢复默认外观与轨道">
          <RotateCcw size={13} /> 恢复默认
        </button>
        {canDelete && !confirmDelete && (
          <button
            type="button"
            className="mini-btn danger ml-auto"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 size={13} /> 删除
          </button>
        )}
      </div>

      {canDelete && confirmDelete && (
        <div className="delete-confirm">
          <p>删除后该星球上的条目将迁移至：</p>
          <select value={reassignTo} onChange={e => setReassignTo(e.target.value)}>
            <option value="">待整理（收件箱）</option>
            {reassignOptions.map(t => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <div className="config-btn-group">
            <button
              type="button"
              className="mini-btn danger"
              onClick={() => {
                onDelete(target.id, reassignTo || null)
                onClose()
              }}
            >
              确认删除
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => setConfirmDelete(false)}
            >
              取消
            </button>
          </div>
        </div>
      )}
    </form>
  )
}
