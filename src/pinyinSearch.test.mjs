import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPinyinIndex,
  matchesPinyinQuery,
  matchPinyinIndex,
  searchWorkspace,
} from './pinyinSearch.ts'

test('offline pinyin search: full pinyin, initials acronym, polyphones, and fuzzy match', () => {
  const idx = buildPinyinIndex('项目资料')
  assert.ok(idx.fullVariants.includes('xiangmuziliao'))
  assert.ok(idx.initialVariants.includes('xmzl'))

  assert.equal(matchesPinyinQuery('项目资料', 'xiangmu'), true)
  assert.equal(matchesPinyinQuery('项目资料', 'xmzl'), true)
  assert.equal(matchesPinyinQuery('设计草稿.png', 'sjcg'), true)
  assert.equal(matchesPinyinQuery('设计草稿.png', 'shejicaogao'), true)
  assert.equal(matchesPinyinQuery('设计草稿.png', 'sjpg'), true) // fuzzy
  assert.equal(matchesPinyinQuery('浏览器', 'llq'), true)
  assert.equal(matchesPinyinQuery('会议记录.docx', 'hyjl'), true)
  assert.equal(matchesPinyinQuery('播放列表', 'bflb'), true)
  assert.equal(matchesPinyinQuery('预算.xlsx', 'ys'), true)

  // Polyphone support
  assert.equal(matchesPinyinQuery('重要文件', 'zywj'), true)
  assert.equal(matchesPinyinQuery('重复任务', 'cfrw'), true)
  assert.equal(matchesPinyinQuery('音乐播放器', 'yybfq'), true)

  // Non-match
  assert.equal(matchesPinyinQuery('项目资料', 'zzzzzz'), false)
})

test('offline pinyin search: merges backend optional pinyinKeys and ranks workspace hits', () => {
  const workspace = {
    targets: [
      { id: 'main', name: '主星球', role: 'main', parentId: null, pinned: true },
      { id: 'work', name: '办公', role: 'satellite', parentId: 'main' },
      { id: 'tools', name: '工具', role: 'satellite', parentId: 'main' },
    ],
    items: [
      {
        id: 'i1',
        name: 'Microsoft Store',
        source: 'user',
        kind: 'shortcut',
        iconUrl: null,
        targetId: 'tools',
        pinyinKeys: ['weiruanshangdian', 'wrsd'],
      },
      {
        id: 'i2',
        name: '旧版合同备份.docx',
        source: 'external',
        kind: 'file',
        iconUrl: null,
        targetId: 'work',
        missing: true,
      },
      {
        id: 'i3',
        name: '合同模板.docx',
        source: 'user',
        kind: 'file',
        iconUrl: null,
        targetId: 'work',
        pinned: true,
      },
    ],
  }

  // Matches via backend pinyinKeys
  const storeHits = searchWorkspace(workspace, 'wrsd')
  assert.equal(storeHits.length, 1)
  assert.equal(storeHits[0].kind, 'item')
  assert.equal(storeHits[0].item.id, 'i1')

  // Matches target by initials
  const targetHits = searchWorkspace(workspace, 'bg')
  assert.ok(targetHits.some(h => h.kind === 'target' && h.target.id === 'work'))

  // Pinned healthy item ranks above missing item for same query "ht"
  const htHits = searchWorkspace(workspace, 'ht')
  assert.equal(htHits.length, 2)
  assert.equal(htHits[0].kind, 'item')
  assert.equal(htHits[0].item.id, 'i3')
  assert.equal(htHits[1].item.id, 'i2')

  // Direct name match outranks pinyin match
  const direct = matchPinyinIndex(buildPinyinIndex('办公'), '办公')
  const pinyin = matchPinyinIndex(buildPinyinIndex('办公'), 'bangong')
  assert.ok(direct && pinyin && direct.score > pinyin.score)
})
