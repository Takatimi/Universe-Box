import type {
  DesktopItem,
  ItemMetaEntry,
  Target,
  UsageStatEntry,
  Workspace,
} from './native/types'
import {
  getItemUsageStat,
  sortItemsByUsage,
  type SearchSortMode,
  type UsageStatsMap,
} from './usageStats.ts'
import { sortItems } from './workspaceModel.ts'

/**
 * Standard Mandarin pinyin syllable boundary anchors sorted in zh-Hans-CN
 * pinyin collation order. Combined with Intl.Collator('zh-Hans-CN'), this
 * resolves ~20,000+ CJK characters to their full pinyin syllable and initial
 * completely offline with zero external dependencies.
 */
const PINYIN_BOUNDARIES: readonly (readonly [string, string])[] = [
  ['a', '阿'], ['ai', '哎'], ['an', '安'], ['ang', '肮'], ['ao', '凹'],
  ['ba', '八'], ['bai', '白'], ['ban', '班'], ['bang', '邦'], ['bao', '包'],
  ['bei', '卑'], ['ben', '奔'], ['beng', '崩'], ['bi', '逼'], ['bian', '边'],
  ['biao', '标'], ['bie', '憋'], ['bin', '宾'], ['bing', '冰'], ['bo', '拨'], ['bu', '不'],
  ['ca', '擦'], ['cai', '猜'], ['can', '餐'], ['cang', '仓'], ['cao', '操'],
  ['ce', '册'], ['cen', '参'], ['ceng', '曾'], ['cha', '叉'], ['chai', '拆'],
  ['chan', '搀'], ['chang', '昌'], ['chao', '超'], ['che', '车'], ['chen', '尘'],
  ['cheng', '称'], ['chi', '吃'], ['chong', '充'], ['chou', '抽'], ['chu', '出'],
  ['chuai', '揣'], ['chuan', '川'], ['chuang', '窗'], ['chui', '吹'], ['chun', '春'],
  ['chuo', '戳'], ['ci', '疵'], ['cong', '聪'], ['cou', '凑'], ['cu', '粗'],
  ['cuan', '蹿'], ['cui', '催'], ['cun', '村'], ['cuo', '搓'],
  ['da', '搭'], ['dai', '呆'], ['dan', '单'], ['dang', '当'], ['dao', '刀'],
  ['de', '德'], ['dei', '得'], ['deng', '灯'], ['di', '低'], ['dian', '颠'],
  ['diao', '刁'], ['die', '爹'], ['ding', '丁'], ['diu', '丢'], ['dong', '东'],
  ['dou', '都'], ['du', '督'], ['duan', '端'], ['dui', '堆'], ['dun', '吨'], ['duo', '多'],
  ['e', '阿'], ['en', '恩'], ['er', '儿'],
  ['fa', '发'], ['fan', '帆'], ['fang', '方'], ['fei', '飞'], ['fen', '分'],
  ['feng', '风'], ['fo', '佛'], ['fou', '否'], ['fu', '夫'],
  ['ga', '嘎'], ['gai', '该'], ['gan', '干'], ['gang', '刚'], ['gao', '高'],
  ['ge', '哥'], ['gei', '给'], ['gen', '根'], ['geng', '更'], ['gong', '工'],
  ['gou', '勾'], ['gu', '估'], ['gua', '瓜'], ['guai', '乖'], ['guan', '关'],
  ['guang', '光'], ['gui', '归'], ['gun', '滚'], ['guo', '锅'],
  ['ha', '哈'], ['hai', '嗨'], ['han', '酣'], ['hang', '夯'], ['hao', '蒿'],
  ['he', '喝'], ['hei', '黑'], ['hen', '痕'], ['heng', '哼'], ['hong', '轰'],
  ['hou', '侯'], ['hu', '呼'], ['hua', '花'], ['huai', '怀'], ['huan', '欢'],
  ['huang', '荒'], ['hui', '灰'], ['hun', '昏'], ['huo', '豁'],
  ['ji', '击'], ['jia', '加'], ['jian', '坚'], ['jiang', '江'], ['jiao', '交'],
  ['jie', '阶'], ['jin', '斤'], ['jing', '京'], ['jiong', '窘'], ['jiu', '纠'],
  ['ju', '居'], ['juan', '捐'], ['jue', '决'], ['jun', '军'],
  ['ka', '咖'], ['kai', '开'], ['kan', '刊'], ['kang', '康'], ['kao', '考'],
  ['ke', '科'], ['ken', '肯'], ['keng', '坑'], ['kong', '空'], ['kou', '抠'],
  ['ku', '枯'], ['kua', '夸'], ['kuai', '块'], ['kuan', '宽'], ['kuang', '筐'],
  ['kui', '亏'], ['kun', '昆'], ['kuo', '扩'],
  ['la', '拉'], ['lai', '来'], ['lan', '兰'], ['lang', '郎'], ['lao', '捞'],
  ['le', '勒'], ['lei', '雷'], ['leng', '棱'], ['li', '哩'], ['lia', '俩'],
  ['lian', '连'], ['liang', '良'], ['liao', '撩'], ['lie', '列'], ['lin', '邻'],
  ['ling', '拎'], ['liu', '溜'], ['long', '龙'], ['lou', '楼'], ['lu', '撸'],
  ['lv', '驴'], ['luan', '挛'], ['lue', '略'], ['lun', '伦'], ['luo', '罗'],
  ['ma', '妈'], ['mai', '埋'], ['man', '蛮'], ['mang', '忙'], ['mao', '猫'],
  ['me', '么'], ['mei', '眉'], ['men', '门'], ['meng', '蒙'], ['mi', '咪'],
  ['mian', '棉'], ['miao', '苗'], ['mie', '灭'], ['min', '民'], ['ming', '名'],
  ['miu', '谬'], ['mo', '摸'], ['mou', '谋'], ['mu', '模'],
  ['na', '拿'], ['nai', '乃'], ['nan', '男'], ['nang', '囊'], ['nao', '挠'],
  ['ne', '呢'], ['nei', '内'], ['nen', '嫩'], ['neng', '能'], ['ni', '妮'],
  ['nian', '年'], ['niang', '娘'], ['niao', '鸟'], ['nie', '捏'], ['nin', '您'],
  ['ning', '宁'], ['niu', '牛'], ['nong', '农'], ['nu', '奴'], ['nv', '女'],
  ['nuan', '暖'], ['nue', '虐'], ['nuo', '挪'],
  ['o', '哦'], ['ou', '欧'],
  ['pa', '趴'], ['pai', '拍'], ['pan', '攀'], ['pang', '乓'], ['pao', '抛'],
  ['pei', '胚'], ['pen', '喷'], ['peng', '烹'], ['pi', '批'], ['pian', '偏'],
  ['piao', '飘'], ['pie', '撇'], ['pin', '拼'], ['ping', '平'], ['po', '坡'],
  ['pou', '剖'], ['pu', '扑'],
  ['qi', '七'], ['qia', '掐'], ['qian', '千'], ['qiang', '枪'], ['qiao', '敲'],
  ['qie', '切'], ['qin', '亲'], ['qing', '青'], ['qiong', '穷'], ['qiu', '丘'],
  ['qu', '区'], ['quan', '圈'], ['que', '缺'], ['qun', '群'],
  ['ran', '然'], ['rang', '嚷'], ['rao', '饶'], ['re', '惹'], ['ren', '人'],
  ['reng', '扔'], ['ri', '日'], ['rong', '容'], ['rou', '柔'], ['ru', '如'],
  ['ruan', '软'], ['rui', '锐'], ['run', '闰'], ['ruo', '若'],
  ['sa', '撒'], ['sai', '塞'], ['san', '三'], ['sang', '桑'], ['sao', '骚'],
  ['se', '色'], ['sen', '森'], ['seng', '僧'], ['sha', '杀'], ['shai', '筛'],
  ['shan', '山'], ['shang', '商'], ['shao', '烧'], ['she', '奢'], ['shen', '申'],
  ['sheng', '升'], ['shi', '失'], ['shou', '收'], ['shu', '书'], ['shua', '刷'],
  ['shuai', '衰'], ['shuan', '拴'], ['shuang', '双'], ['shui', '谁'], ['shun', '顺'],
  ['shuo', '说'], ['si', '司'], ['song', '松'], ['sou', '搜'], ['su', '苏'],
  ['suan', '酸'], ['sui', '虽'], ['sun', '孙'], ['suo', '缩'],
  ['ta', '他'], ['tai', '胎'], ['tan', '坍'], ['tang', '汤'], ['tao', '涛'],
  ['te', '特'], ['teng', '疼'], ['ti', '梯'], ['tian', '天'], ['tiao', '挑'],
  ['tie', '贴'], ['ting', '厅'], ['tong', '通'], ['tou', '偷'], ['tu', '突'],
  ['tuan', '湍'], ['tui', '推'], ['tun', '吞'], ['tuo', '托'],
  ['wa', '挖'], ['wai', '歪'], ['wan', '弯'], ['wang', '汪'], ['wei', '威'],
  ['wen', '温'], ['weng', '翁'], ['wo', '窝'], ['wu', '乌'],
  ['xi', '夕'], ['xia', '瞎'], ['xian', '先'], ['xiang', '乡'], ['xiao', '消'],
  ['xie', '些'], ['xin', '心'], ['xing', '星'], ['xiong', '兄'], ['xiu', '休'],
  ['xu', '虚'], ['xuan', '宣'], ['xue', '靴'], ['xun', '勋'],
  ['ya', '压'], ['yan', '烟'], ['yang', '央'], ['yao', '腰'], ['ye', '耶'],
  ['yi', '一'], ['yin', '音'], ['ying', '应'], ['yo', '哟'], ['yong', '拥'],
  ['you', '优'], ['yu', '迂'], ['yuan', '冤'], ['yue', '约'], ['yun', '晕'],
  ['za', '匝'], ['zai', '灾'], ['zan', '咱'], ['zang', '脏'], ['zao', '遭'],
  ['ze', '则'], ['zei', '贼'], ['zen', '怎'], ['zeng', '增'], ['zha', '扎'],
  ['zhai', '摘'], ['zhan', '占'], ['zhang', '张'], ['zhao', '招'], ['zhe', '折'],
  ['zhen', '真'], ['zheng', '争'], ['zhi', '之'], ['zhong', '中'], ['zhou', '州'],
  ['zhu', '朱'], ['zhua', '抓'], ['zhuai', '拽'], ['zhuan', '专'], ['zhuang', '装'],
  ['zhui', '追'], ['zhun', '准'], ['zhuo', '桌'], ['zi', '资'], ['zong', '宗'],
  ['zou', '走'], ['zu', '租'], ['zuan', '钻'], ['zui', '最'], ['zun', '尊'], ['zuo', '作'],
]

/**
 * High-frequency overrides and polyphones for desktop files, folders, apps,
 * and Universe Box UI vocabulary to guarantee exact pinyin regardless of ICU
 * collation quirks or multi-reading characters.
 */
const CHAR_PINYIN_OVERRIDES: Record<string, readonly string[]> = {
  主: ['zhu'], 星: ['xing'], 球: ['qiu'], 办: ['ban'], 公: ['gong'],
  工: ['gong'], 具: ['ju'], 影: ['ying'], 音: ['yin'], 文: ['wen'],
  件: ['jian'], 项: ['xiang'], 目: ['mu'], 资: ['zi'], 料: ['liao'],
  设: ['she'], 计: ['ji'], 草: ['cao'], 稿: ['gao'], 浏: ['liu'],
  览: ['lan'], 器: ['qi'], 会: ['hui', 'kuai'], 议: ['yi'], 记: ['ji'],
  录: ['lu'], 照: ['zhao'], 片: ['pian'], 播: ['bo'], 放: ['fang'],
  列: ['lie'], 表: ['biao'], 预: ['yu'], 算: ['suan'], 外: ['wai'],
  部: ['bu'], 归: ['gui'], 档: ['dang'], 手: ['shou'], 册: ['ce'],
  旧: ['jiu'], 版: ['ban'], 合: ['he'], 同: ['tong'], 备: ['bei'],
  份: ['fen'], 研: ['yan'], 发: ['fa'], 系: ['xi', 'ji'], 前: ['qian'],
  端: ['duan'], 仓: ['cang'], 核: ['he'], 心: ['xin'], 素: ['su'],
  材: ['cai'], 库: ['ku'], 规: ['gui'], 范: ['fan'], 脚: ['jiao'],
  本: ['ben'], 季: ['ji'], 度: ['du'], 路: ['lu'], 线: ['xian'],
  图: ['tu'], 桌: ['zhuo'], 面: ['mian'], 置: ['zhi'], 顶: ['ding'],
  卫: ['wei'], 轨: ['gui'], 道: ['dao'], 搜: ['sou'], 索: ['suo'],
  重: ['zhong', 'chong'], 长: ['chang', 'zhang'], 行: ['xing', 'hang'],
  乐: ['le', 'yue'], 传: ['chuan', 'zhuan'], 调: ['diao', 'tiao'],
  数: ['shu'], 藏: ['cang', 'zang'], 便: ['bian', 'pian'], 解: ['jie', 'xie'],
  单: ['dan', 'shan'], 查: ['cha'], 校: ['xiao', 'jiao'], 参: ['can', 'shen'],
  差: ['cha', 'chai'], 率: ['lv', 'shuai'], 模: ['mo', 'mu'], 屏: ['ping'],
  软: ['ruan'], 游: ['you'], 戏: ['xi'], 视: ['shi'], 频: ['pin'],
  歌: ['ge'], 曲: ['qu'], 书: ['shu'], 签: ['qian'], 笔: ['bi'],
  报: ['bao'], 告: ['gao'], 总: ['zong'], 结: ['jie'], 划: ['hua'],
  清: ['qing'], 账: ['zhang'], 票: ['piao'], 税: ['shui'],
  微: ['wei'], 信: ['xin'], 钉: ['ding'], 飞: ['fei'], 腾: ['teng'],
  讯: ['xun'], 百: ['bai'], 网: ['wang'], 盘: ['pan'], 邮: ['you'],
  箱: ['xiang'], 截: ['jie'], 压: ['ya'], 缩: ['suo'], 包: ['bao'],
  下: ['xia'], 载: ['zai'], 临: ['lin'], 时: ['shi'], 测: ['ce'],
  试: ['shi'], 代: ['dai'], 码: ['ma'], 终: ['zhong'], 控: ['kong'],
  制: ['zhi'], 台: ['tai'], 统: ['tong'], 复: ['fu'],
}

let zhCollator: Intl.Collator | null = null
let sortedBoundaries: (readonly [string, string])[] | null = null
const charCache = new Map<string, readonly string[]>()
const indexCache = new Map<string, PinyinIndex>()
const MAX_INDEX_CACHE = 1024

function ensureBoundaries(): {
  collator: Intl.Collator
  boundaries: (readonly [string, string])[]
} {
  if (!zhCollator || !sortedBoundaries) {
    zhCollator = new Intl.Collator('zh-Hans-CN', { sensitivity: 'base' })
    const col = zhCollator
    sortedBoundaries = [...PINYIN_BOUNDARIES].sort((a, b) => col.compare(a[1], b[1]))
  }
  return { collator: zhCollator, boundaries: sortedBoundaries }
}

function isCjkChar(char: string): boolean {
  const code = char.charCodeAt(0)
  return (code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)
}

export function getCharPinyins(char: string): readonly string[] {
  const cached = charCache.get(char)
  if (cached) return cached

  const override = CHAR_PINYIN_OVERRIDES[char]
  if (override) {
    charCache.set(char, override)
    return override
  }

  if (!isCjkChar(char)) {
    const lower = char.toLowerCase()
    const res = [lower]
    charCache.set(char, res)
    return res
  }

  const { collator, boundaries } = ensureBoundaries()
  let lo = 0
  let hi = boundaries.length - 1
  let best = 0
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const cmp = collator.compare(char, boundaries[mid][1])
    if (cmp >= 0) {
      best = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }

  const res = [boundaries[best][0]]
  charCache.set(char, res)
  return res
}

export type PinyinIndex = {
  readonly rawLower: string
  readonly fullVariants: readonly string[]
  readonly initialVariants: readonly string[]
  readonly extraKeys: readonly string[]
}

const MAX_VARIANTS = 8

export function buildPinyinIndex(text: string, extraPinyinKeys?: readonly string[]): PinyinIndex {
  const extraKeySig =
    extraPinyinKeys && extraPinyinKeys.length > 0 ? extraPinyinKeys.join('\u0001') : ''
  const cacheKey = extraKeySig ? `${text}\u0000${extraKeySig}` : text
  const cached = indexCache.get(cacheKey)
  if (cached) return cached

  const rawLower = text.toLowerCase()
  let fullVariants = ['']
  let initialVariants = ['']

  for (const ch of text) {
    if (/\s/.test(ch)) continue
    if (isCjkChar(ch)) {
      const readings = getCharPinyins(ch)
      const nextFull: string[] = []
      const nextInit: string[] = []
      for (let i = 0; i < fullVariants.length; i++) {
        for (const r of readings) {
          if (nextFull.length < MAX_VARIANTS) {
            nextFull.push(fullVariants[i] + r)
            nextInit.push(initialVariants[i] + (r[0] ?? ''))
          }
        }
      }
      fullVariants = nextFull
      initialVariants = nextInit
    } else {
      const lower = ch.toLowerCase()
      const isAlnum = /[a-z0-9]/.test(lower)
      fullVariants = fullVariants.map(v => v + lower)
      if (isAlnum) {
        initialVariants = initialVariants.map(v => v + lower)
      }
    }
  }

  const extraKeys = (extraPinyinKeys ?? [])
    .map(k => k.trim().toLowerCase())
    .filter(k => k.length > 0)

  const built: PinyinIndex = {
    rawLower,
    fullVariants,
    initialVariants,
    extraKeys,
  }
  if (indexCache.size >= MAX_INDEX_CACHE) {
    const oldest = indexCache.keys().next().value
    if (oldest !== undefined) indexCache.delete(oldest)
  }
  indexCache.set(cacheKey, built)
  return built
}

function isOrderedSubsequence(haystack: string, needle: string): boolean {
  let hi = 0
  for (let ni = 0; ni < needle.length; ni++) {
    const idx = haystack.indexOf(needle[ni], hi)
    if (idx === -1) return false
    hi = idx + 1
  }
  return true
}

export type MatchType = 'name' | 'pinyin' | 'initials' | 'fuzzy'

export type MatchResult = {
  score: number
  matchType: MatchType
}

export function matchPinyinIndex(index: PinyinIndex, rawQuery: string): MatchResult | null {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return { score: 1, matchType: 'name' }
  const compactQ = q.replace(/\s+/g, '')

  // 1. Direct name match (exact > prefix > substring)
  if (index.rawLower === q) return { score: 100, matchType: 'name' }
  if (index.rawLower.startsWith(q)) return { score: 92, matchType: 'name' }
  if (index.rawLower.includes(q)) return { score: 82, matchType: 'name' }

  // 2. Full pinyin / backend pinyinKeys match (prefix > substring)
  for (const key of [...index.fullVariants, ...index.extraKeys]) {
    if (key === compactQ) return { score: 88, matchType: 'pinyin' }
    if (key.startsWith(compactQ)) return { score: 78, matchType: 'pinyin' }
    if (key.includes(compactQ)) return { score: 68, matchType: 'pinyin' }
  }

  // 3. Initials acronym match (prefix > substring)
  for (const init of index.initialVariants) {
    if (init === compactQ) return { score: 84, matchType: 'initials' }
    if (init.startsWith(compactQ)) return { score: 74, matchType: 'initials' }
    if (init.includes(compactQ)) return { score: 64, matchType: 'initials' }
  }

  // 4. Fuzzy ordered subsequence match on name, initials, full pinyin, or extraKeys
  if (compactQ.length >= 2) {
    if (isOrderedSubsequence(index.rawLower.replace(/\s+/g, ''), compactQ)) {
      return { score: 52, matchType: 'fuzzy' }
    }
    for (const init of index.initialVariants) {
      if (isOrderedSubsequence(init, compactQ)) {
        return { score: 46, matchType: 'fuzzy' }
      }
    }
    for (const key of [...index.fullVariants, ...index.extraKeys]) {
      if (isOrderedSubsequence(key, compactQ)) {
        return { score: 40, matchType: 'fuzzy' }
      }
    }
  }

  return null
}

export function matchesPinyinQuery(
  text: string,
  query: string,
  extraPinyinKeys?: readonly string[],
): boolean {
  if (!query.trim()) return true
  return matchPinyinIndex(buildPinyinIndex(text, extraPinyinKeys), query) !== null
}

export type ItemSearchMatchField = 'name' | 'alias' | 'note'

export type WorkspaceSearchHit =
  | { kind: 'target'; target: Target; score: number; matchType: MatchType }
  | {
      kind: 'item'
      item: DesktopItem
      targetName: string
      score: number
      matchType: MatchType
      matchedBy?: ItemSearchMatchField
    }

export type SearchWorkspaceOptions = {
  usageStatsMap?: UsageStatsMap | null
  sortMode?: SearchSortMode
}

function getHitUsage(
  hit: WorkspaceSearchHit,
  usageStatsMap?: UsageStatsMap | null,
): UsageStatEntry {
  if (hit.kind !== 'item' || !usageStatsMap) {
    return { launch_count: 0, last_opened_at: 0 }
  }
  return getItemUsageStat(usageStatsMap, hit.item.id) ?? { launch_count: 0, last_opened_at: 0 }
}

function compareHitNames(
  a: WorkspaceSearchHit,
  b: WorkspaceSearchHit,
  itemMetaMap?: Readonly<Record<string, ItemMetaEntry>>,
): number {
  const nameA =
    a.kind === 'target'
      ? a.target.name
      : itemMetaMap?.[a.item.id]?.alias?.trim() || a.item.name
  const nameB =
    b.kind === 'target'
      ? b.target.name
      : itemMetaMap?.[b.item.id]?.alias?.trim() || b.item.name
  return nameA.localeCompare(nameB, 'zh-Hans-CN')
}

export function searchWorkspace(
  workspace: Workspace,
  query: string,
  limit = 24,
  itemMetaMap?: Readonly<Record<string, ItemMetaEntry>>,
  options?: SearchWorkspaceOptions,
): WorkspaceSearchHit[] {
  const q = query.trim()
  if (!q) return []

  const usageStatsMap = options?.usageStatsMap ?? null
  const sortMode: SearchSortMode = options?.sortMode ?? 'relevance'
  const targetNameById = new Map(workspace.targets.map(t => [t.id, t.name]))
  const hits: WorkspaceSearchHit[] = []

  for (const target of workspace.targets) {
    const match = matchPinyinIndex(buildPinyinIndex(target.name), q)
    if (match) {
      hits.push({
        kind: 'target',
        target,
        score: match.score + (target.pinned ? 4 : 0),
        matchType: match.matchType,
      })
    }
  }

  for (const item of workspace.items) {
    const meta = itemMetaMap?.[item.id]
    const aliasText = typeof meta?.alias === 'string' ? meta.alias.trim() : ''
    const noteText = typeof meta?.note === 'string' ? meta.note.trim() : ''

    let bestScore = -Infinity
    let bestMatchType: MatchType | null = null
    let bestField: ItemSearchMatchField = 'name'

    const nameMatch = matchPinyinIndex(buildPinyinIndex(item.name, item.pinyinKeys), q)
    if (nameMatch && nameMatch.score > bestScore) {
      bestScore = nameMatch.score
      bestMatchType = nameMatch.matchType
      bestField = 'name'
    }

    if (aliasText) {
      const aliasMatch = matchPinyinIndex(buildPinyinIndex(aliasText), q)
      if (aliasMatch && aliasMatch.score + 2 > bestScore) {
        bestScore = aliasMatch.score + 2
        bestMatchType = aliasMatch.matchType
        bestField = 'alias'
      }
    }

    if (noteText) {
      const noteMatch = matchPinyinIndex(buildPinyinIndex(noteText), q)
      if (noteMatch && noteMatch.score - 8 > bestScore) {
        bestScore = noteMatch.score - 8
        bestMatchType = noteMatch.matchType
        bestField = 'note'
      }
    }

    if (bestMatchType !== null) {
      hits.push({
        kind: 'item',
        item,
        targetName: item.targetId ? (targetNameById.get(item.targetId) ?? '待整理') : '待整理',
        score: bestScore + (item.pinned ? 3 : 0) - (item.missing ? 15 : 0),
        matchType: bestMatchType,
        matchedBy: bestField,
      })
    }
  }

  hits.sort((a, b) => {
    const usageA = getHitUsage(a, usageStatsMap)
    const usageB = getHitUsage(b, usageStatsMap)

    if (sortMode === 'most_used') {
      if (usageB.launch_count !== usageA.launch_count) {
        return usageB.launch_count - usageA.launch_count
      }
      if (usageB.last_opened_at !== usageA.last_opened_at) {
        return usageB.last_opened_at - usageA.last_opened_at
      }
      if (b.score !== a.score) return b.score - a.score
      if (a.kind !== b.kind) return a.kind === 'target' ? -1 : 1
      return compareHitNames(a, b, itemMetaMap)
    }

    if (sortMode === 'recent') {
      if (usageB.last_opened_at !== usageA.last_opened_at) {
        return usageB.last_opened_at - usageA.last_opened_at
      }
      if (usageB.launch_count !== usageA.launch_count) {
        return usageB.launch_count - usageA.launch_count
      }
      if (b.score !== a.score) return b.score - a.score
      if (a.kind !== b.kind) return a.kind === 'target' ? -1 : 1
      return compareHitNames(a, b, itemMetaMap)
    }

    // Default 'relevance' mode: keep strict relevance score first,
    // and boost higher-frequency / more-recent items under equal relevance score.
    if (b.score !== a.score) return b.score - a.score
    if (a.kind !== b.kind) return a.kind === 'target' ? -1 : 1
    if (a.kind === 'item' && b.kind === 'item') {
      if (usageB.launch_count !== usageA.launch_count) {
        return usageB.launch_count - usageA.launch_count
      }
      if (usageB.last_opened_at !== usageA.last_opened_at) {
        return usageB.last_opened_at - usageA.last_opened_at
      }
    }
    return compareHitNames(a, b, itemMetaMap)
  })

  return hits.slice(0, limit)
}

/**
 * Builds quick-access hits when Ctrl+K search query is empty and local usage stats exist.
 * Ordered strictly by preferredMode ('most_used' or 'recent').
 */
export function buildQuickUsageSearchHits(
  workspace: Workspace,
  usageStatsMap: UsageStatsMap | null | undefined,
  preferredMode: 'most_used' | 'recent' = 'most_used',
  limit = 12,
): WorkspaceSearchHit[] {
  if (!usageStatsMap) return []
  const trackedItems = sortItems(
    workspace.items.filter(item => getItemUsageStat(usageStatsMap, item.id) !== null),
  )
  if (trackedItems.length === 0) return []

  const ordered = sortItemsByUsage(trackedItems, preferredMode, usageStatsMap)
  const targetNameById = new Map(workspace.targets.map(t => [t.id, t.name]))

  return ordered.slice(0, limit).map(item => ({
    kind: 'item',
    item,
    targetName: item.targetId ? (targetNameById.get(item.targetId) ?? '待整理') : '待整理',
    score: 0,
    matchType: 'name',
    matchedBy: 'name',
  }))
}
