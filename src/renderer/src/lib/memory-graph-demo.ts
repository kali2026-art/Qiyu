import type {
  ConversationMemory,
  KnowledgeTriple,
  MemoryEpisode,
  MemoryItem
} from '@shared/types'
import type { MemorySubcategoryId, MemoryDomainId } from '@shared/memory-taxonomy'
import { MEMORY_DOMAINS } from '@shared/memory-taxonomy'
import { buildMemoryGraph, type MemoryGraphDataset } from '@shared/memory-graph'

/**
 * 演示数据生成器：不触碰真实记忆文件，用于展示 1000+ 节点下的渲染与交互性能。
 * 全部随机量来自固定种子的伪随机数，保证同一次运行内节点 id、结构与数量稳定。
 */

export const DEMO_GRAPH_LABEL = '演示数据'

interface DemoScope {
  conversationId: string
  title: string
  personaId: string
  personaName: string
  memoryCount: number
  episodeCount: number
}

const DEMO_PERSONAS = [
  { id: 'builtin:companion', name: '聊天搭子' },
  { id: 'builtin:brainstorm', name: '灵感搭档' },
  { id: 'builtin:coder', name: '编程搭子' }
]

const DEMO_SCOPES: DemoScope[] = [
  {
    conversationId: 'demo-conversation-daily',
    title: '与知煜的日常',
    personaId: 'builtin:companion',
    personaName: '聊天搭子',
    memoryCount: 340,
    episodeCount: 15
  },
  {
    conversationId: 'demo-conversation-night',
    title: '深夜长谈',
    personaId: 'builtin:companion',
    personaName: '聊天搭子',
    memoryCount: 300,
    episodeCount: 15
  },
  {
    conversationId: 'demo-conversation-ideas',
    title: '灵感收集箱',
    personaId: 'builtin:brainstorm',
    personaName: '灵感搭档',
    memoryCount: 260,
    episodeCount: 15
  },
  {
    conversationId: 'demo-conversation-code',
    title: '代码与项目',
    personaId: 'builtin:coder',
    personaName: '编程搭子',
    memoryCount: 280,
    episodeCount: 15
  }
]

const PREFIXES = [
  '用户提到，',
  '用户说，',
  '记得那次，',
  '印象很深的是，',
  '聊天时聊到，',
  '反复确认过：',
  '最近又说起，',
  '顺手记下：',
  '有一回提到，',
  '后来又聊到，',
  '简单记一句：',
  '不太确定地补充，'
]

const TOPICS: Record<MemorySubcategoryId, string[]> = {
  basic_profile: [
    '自己叫阿屿，住在杭州',
    '今年 27 岁，做产品设计',
    '习惯用左手写字',
    '每天早上七点半起床',
    '不太爱拍照',
    '生日是三月十二'
  ],
  life_story: [
    '大学时组过一支乐队',
    '毕业后独自去过云南',
    '第一次搬家丢了整箱书',
    '小时候在奶奶家长大',
    '工作第三年换过一次城市',
    '养过一只叫年糕的橘猫'
  ],
  values: [
    '不喜欢被催促做决定',
    '觉得真诚比聪明重要',
    '愿意为长期关系花时间',
    '反感用情绪绑架别人',
    '相信小事上的一致性',
    '不愿把工作情绪带回家'
  ],
  self_perception: [
    '觉得自己容易想太多',
    '认为自己不太会拒绝人',
    '承认有点完美主义',
    '发现自己恢复得比想象中快',
    '不太擅长在人群里主动开口',
    '希望被看作可靠的人'
  ],
  our_bond: [
    '把这里当成可以随时说话的地方',
    '习惯睡前道一句晚安',
    '答应过吵架也要当天说开',
    '会讲一天里最小的开心',
    '喜欢被认真回应的感觉',
    '把不用解释太多当作默契'
  ],
  family: [
    '妈妈每周日会打电话',
    '爸爸退休后开始学钓鱼',
    '妹妹今年准备考研',
    '家里养了一只叫团子的狗',
    '过年一定回老家吃饭',
    '外婆做的桂花糕最好吃'
  ],
  friends: [
    '和阿哲认识十年了',
    '小林是能一起沉默的朋友',
    '大学室友每年聚一次',
    '同事阿岚会一起点下午茶',
    '老朋友都散在不同城市',
    '有个随时能借宿的朋友'
  ],
  partner: [
    '希望关系里保留各自空间',
    '更在意日常的照顾而不是仪式',
    '不喜欢冷处理',
    '觉得坦白比猜更省力',
    '会记得对方随口说的小事',
    '期待一起做长期的小计划'
  ],
  routines: [
    '晚上十一点后不再看工作消息',
    '每周三固定去游泳',
    '起床先喝一杯温水',
    '周末会花半天整理房间',
    '睡前必须读几页书',
    '周一会提前列好一周安排'
  ],
  health: [
    '颈椎不太好，久坐会疼',
    '对咖啡因敏感，下午不喝',
    '换季容易过敏',
    '最近在练肩背的拉伸',
    '体检报告里血脂略高',
    '压力大时会失眠'
  ],
  living_space: [
    '住在带阳台的小两居',
    '书桌正对着窗',
    '厨房很小但常做饭',
    '阳台养了薄荷和迷迭香',
    '喜欢暖色的灯',
    '楼下有一棵很大的桂花树'
  ],
  lifestyle: [
    '偏爱棉麻质地的衣服',
    '出门尽量步行',
    '不太爱逛商场',
    '喜欢在旧书店待一下午',
    '周末常常自己做饭',
    '买东西前会放几天再决定'
  ],
  career: [
    '在做一款工具类产品',
    '团队里负责交互和需求',
    '考虑明年转做独立产品',
    '不太喜欢无意义的会议',
    '希望作品能被长期使用',
    '最近在补数据分析'
  ],
  learning: [
    '在学 TypeScript 的类型系统',
    '每天背二十个英语单词',
    '对认知心理学很感兴趣',
    '最近在读非虚构写作',
    '学过一点吉他但没坚持',
    '想系统学一遍统计'
  ],
  goals: [
    '三年内做出自己的产品',
    '想把体重稳定在六十五公斤',
    '希望今年读完三十本书',
    '计划攒下一笔备用金',
    '想学会做三道拿手菜',
    '希望把作息慢慢调早'
  ],
  projects: [
    '在做一个本地优先的笔记工具',
    '帮朋友设计了工作室网站',
    '整理了一套素材管理流程',
    '周末在写一个小插件',
    '想把旧博客重新搭起来',
    '计划做一个旅行相册'
  ],
  procedures: [
    '写方案前先列三个问题',
    '遇到分歧先复述对方观点',
    '长任务拆成四十分钟一段',
    '做决定前先写下最坏结果',
    '整理文件按时间加主题命名',
    '复盘只写可执行的下一步'
  ],
  mood: [
    '阴天时情绪会低一点',
    '完成小任务会明显变轻松',
    '被误解时容易沉默',
    '最近整体状态比较平稳',
    '忙碌之后需要独处恢复',
    '听到熟悉的歌会突然开心'
  ],
  tastes: [
    '喜欢浅烘焙的手冲',
    '偏爱有钢琴的纯音乐',
    '喜欢木质调的味道',
    '讨厌香菜和太甜的东西',
    '喜欢看慢节奏的电影',
    '对旧建筑特别有兴趣'
  ],
  vulnerabilities: [
    '被否定努力时会难受',
    '不太能接受当众批评',
    '害怕重要的人突然冷淡',
    '对失联很敏感',
    '不喜欢被比较',
    '谈到家人健康会紧张'
  ],
  inside_jokes: [
    '把「年糕」当成拖延的代称',
    '用「三分钟热度」互相打趣',
    '说「桂花开了」代表想休息',
    '把深夜消息叫作「夜航」',
    '约好用「加冰」表示冷静一下',
    '管加班叫「再种一会儿地」'
  ],
  now: [
    '这周在赶一个版本',
    '这两天睡眠有点浅',
    '最近在控制咖啡量',
    '本周要交一份评审材料',
    '刚开始恢复晨跑',
    '这几天在整理旧照片'
  ],
  commitments: [
    '答应周日给妈妈回电话',
    '约好周五前交设计稿',
    '承诺这周不熬夜',
    '答应帮朋友看简历',
    '说好下周一起去爬山',
    '承诺每天留半小时读书'
  ],
  plans: [
    '下个月去苏州看展',
    '年底前整理完旧硬盘',
    '周末去看新开的书店',
    '计划十一月休假三天',
    '下周约一次体检',
    '明年春天想去看海'
  ],
  world: [
    '杭州入秋后昼夜温差大',
    '附近地铁新开了一站',
    '家附近的桂花今年开得早',
    '公司楼下换了新的咖啡店',
    '最近台风路径偏北',
    '小区门口的市集改到周六'
  ]
}

const EPISODE_SUMMARIES = [
  '聊了最近的工作节奏，情绪从紧绷慢慢松下来',
  '说起家里的小事，话题落在妈妈的一通电话上',
  '讨论了周末的安排，最后决定留半天给自己',
  '从一本书聊到童年记忆，气氛安静而温和',
  '一起梳理了项目的下一步，把大任务拆小了',
  '夜里谈起不安，最后用一个小玩笑收尾',
  '分享了新发现的小店，顺带聊到口味偏好',
  '复盘了一次争执，彼此都说了真实想法',
  '聊到旅行计划，情绪明显轻快起来',
  '说起身体的疲惫，约好一起早点睡',
  '讨论学习方法，尝试给每天定一个小目标',
  '回忆了老朋友，感叹大家散在不同城市',
  '聊到最近的灵感，把几个想法记进收集箱',
  '处理了一次误会，确认了表达方式上的差异',
  '临睡前交换了当天最开心的一件小事'
]

const ENTITY_NAMES = [
  '妈妈', '爸爸', '妹妹', '外婆', '阿哲', '小林', '阿岚', '年糕', '团子',
  '知煜', '奶奶', '室友', '同事', '邻居', '店长', '老同学',
  '杭州', '苏州', '云南', '老家', '北京', '上海', '成都', '厦门',
  '书房', '阳台', '厨房', '客厅', '公司', '书店', '咖啡馆', '公园',
  '西湖', '地铁', '机场', '车站', '菜市场', '电影院', '美术馆', '体育馆',
  '手冲咖啡', '桂花糕', '薄荷', '迷迭香', '橘猫', '吉他', '相机', '旧书',
  'TypeScript', 'React', 'Electron', '数据分析', '认知心理学', '统计学', '设计系统', '笔记工具',
  '产品设计', '交互稿', '评审材料', '版本发布', '需求文档', '素材库', '工作流', '插件',
  '睡眠', '晨跑', '游泳', '拉伸', '体检', '过敏', '咖啡因', '血脂',
  '电影', '纯音乐', '钢琴', '纪录片', '播客', '旧建筑', '棉麻', '木质调',
  '旅行相册', '旧硬盘', '备忘录', '待办清单', '灵感收集箱', '周计划', '长期目标', '备用金',
  '桂花', '秋天', '台风', '雨天', '深夜', '清晨', '周末', '假期'
]

const RELATIONS = [
  '住在',
  '喜欢',
  '计划去',
  '一起做',
  '提到',
  '擅长',
  '担心',
  '最近在看',
  '习惯用',
  '和朋友去了',
  '答应',
  '想学'
]

const SUBCATEGORY_SLOTS = MEMORY_DOMAINS.flatMap((domain) =>
  domain.subcategories.map((subcategory) => ({
    domain: domain.id as MemoryDomainId,
    subcategory: subcategory.id,
    label: subcategory.label
  }))
)

function mulberry32(seed: number): () => number {
  let value = seed >>> 0
  return () => {
    value = (value + 0x6d2b79f5) >>> 0
    let t = value
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function buildItems(
  scope: DemoScope,
  scopeIndex: number,
  now: number,
  random: () => number
): MemoryItem[] {
  const items: MemoryItem[] = []
  const coreBySubcategory = new Map<MemorySubcategoryId, string[]>()
  const day = 24 * 60 * 60 * 1000

  for (let index = 0; index < scope.memoryCount; index += 1) {
    const slot = SUBCATEGORY_SLOTS[(index * 7 + scopeIndex * 5) % SUBCATEGORY_SLOTS.length]
    const topics = TOPICS[slot.subcategory]
    const content = `${PREFIXES[(index + scopeIndex * 3) % PREFIXES.length]}${
      topics[(index * 5 + scopeIndex) % topics.length]
    }`
    const kind: MemoryItem['kind'] = index % 6 === 0 ? 'core' : 'detail'
    const id = `demo-item-${scopeIndex}-${index}`

    const createdOffset = ((index * 37 + scopeIndex * 211) % 420) * day
    const createdAt = now - createdOffset - Math.floor(random() * 20) * 60 * 60 * 1000
    const updatedAt = Math.min(now, createdAt + Math.floor(random() * 12) * day)

    const item: MemoryItem = {
      id,
      kind,
      content,
      source: index % 5 === 0 ? 'manual' : 'auto',
      enabled: index % 23 !== 0,
      domain: slot.domain,
      subcategory: slot.subcategory,
      weight: 1 + (index % 3) * 0.5,
      confidence: 0.6 + (index % 4) * 0.1,
      selfRelevance: 0.5 + (index % 5) * 0.1,
      emotionalIntensity: Number(((index % 9) / 10).toFixed(1)),
      dominantEmotion: ['平静', '愉快', '低落', '期待', '疲惫', '安心'][
        (index + scopeIndex) % 6
      ],
      recallCount: (index * 3 + scopeIndex) % 17,
      detailRetention: 55 + ((index * 11) % 46),
      lastRecalledAt: now - ((index * 13 + scopeIndex * 7) % 120) * day,
      sensitivity: index % 17 === 0 ? 'avoid' : undefined,
      sourceTurnIndex: index * 2,
      createdAt,
      updatedAt
    }

    if (index % 3 === 0) {
      item.triggers = [slot.label]
    } else if (index % 7 === 0) {
      item.triggers = [topics[index % topics.length].slice(0, 4), slot.label]
    }

    if (kind === 'core') {
      const list = coreBySubcategory.get(slot.subcategory)
      if (list) list.push(id)
      else coreBySubcategory.set(slot.subcategory, [id])
    } else if (index % 9 === 0) {
      const sources = coreBySubcategory.get(slot.subcategory)
      if (sources && sources.length > 0) {
        item.derivedFrom = [sources[index % sources.length]]
      }
    }

    items.push(item)
  }

  return items
}

function buildEpisodes(
  scope: DemoScope,
  scopeIndex: number,
  now: number,
  random: () => number
): MemoryEpisode[] {
  const episodes: MemoryEpisode[] = []
  const day = 24 * 60 * 60 * 1000
  for (let index = 0; index < scope.episodeCount; index += 1) {
    const startTurn = index * 58
    episodes.push({
      id: `demo-episode-${scopeIndex}-${index}`,
      summary: EPISODE_SUMMARIES[(index + scopeIndex * 4) % EPISODE_SUMMARIES.length],
      emotionalIntensity: Number((0.2 + random() * 0.7).toFixed(2)),
      dominantEmotion: ['平静', '愉快', '低落', '期待', '疲惫'][index % 5],
      keywords: [
        ['工作', '节奏', '睡眠'],
        ['家人', '电话', '老家'],
        ['朋友', '聚会', '城市'],
        ['计划', '旅行', '书店']
      ][index % 4],
      prevEpisodeId: index === 0 ? undefined : `demo-episode-${scopeIndex}-${index - 1}`,
      startTurn,
      endTurn: startTurn + 56,
      createdAt:
        now - ((scope.episodeCount - index) * 9 + scopeIndex * 3) * day
    })
  }
  return episodes
}

function buildTriples(
  scopeIndex: number,
  now: number,
  random: () => number
): KnowledgeTriple[] {
  const day = 24 * 60 * 60 * 1000
  const triples: KnowledgeTriple[] = []
  const total = ENTITY_NAMES.length + 40

  for (let index = 0; index < total; index += 1) {
    const subjectIndex = index % ENTITY_NAMES.length
    const objectIndex =
      index < ENTITY_NAMES.length
        ? (subjectIndex * 17 + 23) % ENTITY_NAMES.length
        : Math.floor(random() * ENTITY_NAMES.length)
    if (subjectIndex === objectIndex) continue
    const createdAt = now - ((index * 13 + scopeIndex * 71) % 380) * day
    triples.push({
      id: `demo-triple-${scopeIndex}-${index}`,
      subject: ENTITY_NAMES[subjectIndex],
      relation: RELATIONS[index % RELATIONS.length],
      object: ENTITY_NAMES[objectIndex],
      weight: Number((0.5 + (index % 4) * 0.4).toFixed(1)),
      createdAt,
      updatedAt: createdAt + (index % 30) * day
    })
  }
  return triples
}

let cached: MemoryGraphDataset | null = null

export function buildDemoMemoryGraph(now: number = Date.now()): MemoryGraphDataset {
  if (cached && Math.abs(cached.builtAt - now) < 60_000) return cached

  const random = mulberry32(20261026)
  const entries = DEMO_SCOPES.map((scope, scopeIndex) => {
    const memory: ConversationMemory = {
      conversationId: scope.conversationId,
      personaId: scope.personaId,
      lastExtractedMessageId: null,
      items: buildItems(scope, scopeIndex, now, random),
      episodes: buildEpisodes(scope, scopeIndex, now, random),
      triples: buildTriples(scopeIndex, now, random)
    }
    return { conversationId: scope.conversationId, memory, corrupted: false }
  })

  cached = buildMemoryGraph({
    entries,
    conversations: DEMO_SCOPES.map((scope) => ({
      id: scope.conversationId,
      title: scope.title,
      personaId: scope.personaId
    })),
    personas: DEMO_PERSONAS,
    builtAt: now
  })
  return cached
}
