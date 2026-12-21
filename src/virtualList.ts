export type VirtualWindowInput = {
  totalCount: number
  scrollTop: number
  viewportHeight: number
  rowHeight: number
  columns?: number
  overscanRows?: number
  threshold?: number
}

export type VirtualWindowResult = {
  virtualized: boolean
  startIndex: number
  endIndex: number
  topSpacerPx: number
  bottomSpacerPx: number
}

/**
 * Pure virtual-window range calculator for large desktop item lists and grids.
 * Keeps small lists (<= threshold) completely unvirtualized (zero overhead),
 * and slices large lists (e.g. 200+ items) to only visible rows + overscan.
 */
export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindowResult {
  const totalCount = Math.max(0, Math.floor(input.totalCount))
  const threshold = input.threshold ?? 32
  if (totalCount <= threshold || input.rowHeight <= 0) {
    return {
      virtualized: false,
      startIndex: 0,
      endIndex: totalCount,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
    }
  }

  const columns = Math.max(1, Math.floor(input.columns ?? 1))
  const overscanRows = Math.max(1, Math.floor(input.overscanRows ?? 5))
  const totalRows = Math.ceil(totalCount / columns)
  const safeViewport = Math.max(input.rowHeight * 2, input.viewportHeight || input.rowHeight * 8)
  const safeScrollTop = Math.max(0, input.scrollTop)

  const firstVisibleRow = Math.floor(safeScrollTop / input.rowHeight)
  const visibleRows = Math.ceil(safeViewport / input.rowHeight)

  const startRow = Math.max(0, firstVisibleRow - overscanRows)
  const endRow = Math.min(totalRows, firstVisibleRow + visibleRows + overscanRows)

  const startIndex = Math.min(totalCount, startRow * columns)
  const endIndex = Math.min(totalCount, endRow * columns)
  const topSpacerPx = startRow * input.rowHeight
  const bottomSpacerPx = Math.max(0, (totalRows - endRow) * input.rowHeight)

  return {
    virtualized: true,
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
  }
}
