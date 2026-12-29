export type VirtualWindowInput = {
  totalCount: number
  scrollTop: number
  viewportHeight: number
  rowHeight: number
  rowGap?: number
  columns?: number
  overscanRows?: number
  threshold?: number
}

export type VirtualWindowResult = {
  virtualized: boolean
  startIndex: number
  endIndex: number
  offsetY: number
  totalHeightPx: number
  topSpacerPx: number
  bottomSpacerPx: number
}

/**
 * Pure virtual-window range calculator for large desktop item lists and grids.
 * Keeps small lists (<= threshold) completely unvirtualized (zero overhead),
 * slices large lists (e.g. 81+ / 240 items) to only visible rows + overscan,
 * clamps stale scrollTop after list shrinkage, and provides an invariant
 * runway height + exact offsetY so mid-commit DOM deletions never collapse
 * scrollHeight or shift scrollTop.
 */
export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindowResult {
  const totalCount = Math.max(0, Math.floor(input.totalCount))
  const threshold = input.threshold ?? 32
  if (totalCount <= threshold || input.rowHeight <= 0) {
    return {
      virtualized: false,
      startIndex: 0,
      endIndex: totalCount,
      offsetY: 0,
      totalHeightPx: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
    }
  }

  const columns = Math.max(1, Math.floor(input.columns ?? 1))
  const overscanRows = Math.max(1, Math.floor(input.overscanRows ?? 5))
  const rowGap = Math.max(0, Math.min(input.rowGap ?? 0, Math.max(0, input.rowHeight - 1)))
  const totalRows = Math.ceil(totalCount / columns)
  const safeViewport = Math.max(input.rowHeight * 2, input.viewportHeight || input.rowHeight * 8)
  const totalContentHeight = Math.max(0, totalRows * input.rowHeight - rowGap)
  const maxScrollTop = Math.max(0, totalContentHeight - safeViewport)
  const safeScrollTop = Math.min(maxScrollTop, Math.max(0, input.scrollTop))

  const firstVisibleRow = Math.min(
    Math.max(0, totalRows - 1),
    Math.floor(safeScrollTop / input.rowHeight),
  )
  const visibleRows = Math.ceil(safeViewport / input.rowHeight)

  const startRow = Math.max(0, firstVisibleRow - overscanRows)
  const endRow = Math.min(totalRows, firstVisibleRow + visibleRows + overscanRows)

  const startIndex = Math.min(totalCount, startRow * columns)
  const endIndex = Math.min(totalCount, endRow * columns)
  const offsetY = startRow * input.rowHeight
  const topSpacerPx = startRow > 0 ? Math.max(0, offsetY - rowGap) : 0
  const bottomSpacerPx =
    endRow < totalRows ? Math.max(0, (totalRows - endRow) * input.rowHeight - rowGap) : 0

  return {
    virtualized: true,
    startIndex,
    endIndex,
    offsetY,
    totalHeightPx: totalContentHeight,
    topSpacerPx,
    bottomSpacerPx,
  }
}
