import type { DesktopItem, Target, TargetRole } from './native/types'

export function resolveTargetRole(target: Pick<Target, 'id' | 'role'>): TargetRole {
  return target.role ?? (target.id === 'main' ? 'main' : 'satellite')
}

export function compareTargets(a: Target, b: Target): number {
  const pinA = a.pinned ? 1 : 0
  const pinB = b.pinned ? 1 : 0
  if (pinA !== pinB) return pinB - pinA

  const orderA = typeof a.order === 'number' && Number.isFinite(a.order) ? a.order : Number.MAX_SAFE_INTEGER
  const orderB = typeof b.order === 'number' && Number.isFinite(b.order) ? b.order : Number.MAX_SAFE_INTEGER
  if (orderA !== orderB) return orderA - orderB

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function sortTargets(targets: readonly Target[]): Target[] {
  return [...targets].sort(compareTargets)
}

export function compareItems(a: DesktopItem, b: DesktopItem): number {
  const pinA = a.pinned ? 1 : 0
  const pinB = b.pinned ? 1 : 0
  if (pinA !== pinB) return pinB - pinA

  if (pinA === 1) {
    const orderA =
      typeof a.pinOrder === 'number' && Number.isFinite(a.pinOrder)
        ? a.pinOrder
        : Number.MAX_SAFE_INTEGER
    const orderB =
      typeof b.pinOrder === 'number' && Number.isFinite(b.pinOrder)
        ? b.pinOrder
        : Number.MAX_SAFE_INTEGER
    if (orderA !== orderB) return orderA - orderB
  }

  const nameA = a.name.toLowerCase()
  const nameB = b.name.toLowerCase()
  if (nameA !== nameB) return nameA < nameB ? -1 : 1

  if (a.source !== b.source) return a.source < b.source ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function sortItems(items: readonly DesktopItem[]): DesktopItem[] {
  return [...items].sort(compareItems)
}

export function getMainStars(targets: readonly Target[]): Target[] {
  return sortTargets(targets.filter(t => resolveTargetRole(t) === 'main'))
}

export function resolveTargetParentId(
  target: Target,
  mainStars: readonly Target[],
): string | null {
  if (resolveTargetRole(target) === 'main') return null
  if (target.parentId && mainStars.some(m => m.id === target.parentId)) {
    return target.parentId
  }
  const defaultMain = mainStars.find(m => m.id === 'main') ?? mainStars[0]
  return defaultMain ? defaultMain.id : null
}

export function getSatellitesForMain(
  targets: readonly Target[],
  mainId: string,
): Target[] {
  const mains = getMainStars(targets)
  const satellites = targets.filter(
    t => resolveTargetRole(t) === 'satellite' && resolveTargetParentId(t, mains) === mainId,
  )
  return sortTargets(satellites)
}

export function resolveActiveMainId(
  targets: readonly Target[],
  preferredMainId: string | null | undefined,
): string | null {
  const mains = getMainStars(targets)
  if (mains.length === 0) return null
  if (preferredMainId && mains.some(m => m.id === preferredMainId)) {
    return preferredMainId
  }
  return mains[0].id
}

export function getActiveSystemTargets(
  targets: readonly Target[],
  activeMainId: string | null,
): Target[] {
  const mains = getMainStars(targets)
  const resolvedMainId = resolveActiveMainId(targets, activeMainId)
  if (!resolvedMainId) return sortTargets(targets)

  const mainStar = mains.find(m => m.id === resolvedMainId)
  if (!mainStar) return sortTargets(targets)

  const satellites = getSatellitesForMain(targets, resolvedMainId)
  return [mainStar, ...satellites]
}

export function resolveMainIdForTarget(
  targets: readonly Target[],
  targetId: string | null,
): string | null {
  if (!targetId) return null
  const found = targets.find(t => t.id === targetId)
  if (!found) return null
  const mains = getMainStars(targets)
  if (resolveTargetRole(found) === 'main') return found.id
  return resolveTargetParentId(found, mains)
}

export function buildReorderedIds(
  siblings: readonly Target[],
  targetId: string,
  direction: 'up' | 'down',
): string[] | null {
  const ids = siblings.map(t => t.id)
  const index = ids.indexOf(targetId)
  if (index === -1) return null
  const swapIndex = direction === 'up' ? index - 1 : index + 1
  if (swapIndex < 0 || swapIndex >= ids.length) return null
  const next = [...ids]
  ;[next[index], next[swapIndex]] = [next[swapIndex], next[index]]
  return next
}
