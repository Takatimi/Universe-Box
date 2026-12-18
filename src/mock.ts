const targets = [
  ['main', '主星球'], ['work', '办公'], ['tools', '工具'], ['media', '影音'], ['files', '文件'],
].map(([id, name]) => ({ id, name }))

const examples = [
  ['项目资料', 'folder'], ['设计草稿.png', 'file'], ['浏览器', 'shortcut', 'public'],
  ['会议记录.docx', 'file'], ['照片', 'folder'], ['播放列表', 'shortcut'],
  ['预算.xlsx', 'file'], ['项目资料', 'folder', 'public'], ['Readme.txt', 'file'],
] as const

let items = examples.map(([name, kind, source = 'user'], i) => ({
  id: 'demo-' + i, name, kind, source, iconUrl: null, targetId: null as string | null,
}))

export async function getWorkspace() {
  return { items, targets }
}

export async function assignItem(itemId: string, targetId: string | null) {
  if (!items.some(item => item.id === itemId)) throw Error('条目已失效')
  if (targetId !== null && !targets.some(t => t.id === targetId)) throw Error('目标已失效')
  items = items.map(item => item.id === itemId ? { ...item, targetId } : item)
  return getWorkspace()
}

export async function launchItem(itemId: string) {
  if (!items.some(item => item.id === itemId)) throw Error('条目已失效')
}

export async function onDesktopChanged() { return () => {} }
export async function onWindowVisibilityChanged() { return () => {} }
