export type MemoryDomainId =
  | 'identity'
  | 'social'
  | 'daily'
  | 'pursuits'
  | 'inner'
  | 'temporal'

export type MemorySubcategoryId =
  | 'basic_profile'
  | 'life_story'
  | 'values'
  | 'self_perception'
  | 'our_bond'
  | 'family'
  | 'friends'
  | 'partner'
  | 'routines'
  | 'health'
  | 'living_space'
  | 'lifestyle'
  | 'career'
  | 'learning'
  | 'goals'
  | 'projects'
  | 'procedures'
  | 'mood'
  | 'tastes'
  | 'vulnerabilities'
  | 'inside_jokes'
  | 'now'
  | 'commitments'
  | 'plans'
  | 'world'

export interface MemoryMeta {
  weight: number
  confidence: number
  decayLambda: number
  selfRelevance: number
  retireDays?: number
}

export interface MemorySubcategoryDef extends MemoryMeta {
  id: MemorySubcategoryId
  label: string
}

export interface MemoryDomainDef {
  id: MemoryDomainId
  label: string
  subcategories: MemorySubcategoryDef[]
}

export interface MemoryCategory {
  domain: MemoryDomainId
  subcategory: MemorySubcategoryId
}

export const UNCATEGORIZED_LABEL = '未分类'

export const DEFAULT_MEMORY_META: MemoryMeta = {
  weight: 1,
  confidence: 0.8,
  decayLambda: 0,
  selfRelevance: 0.7
}

export const MEMORY_DOMAINS: MemoryDomainDef[] = [
  {
    id: 'identity',
    label: '自我认知',
    subcategories: [
      {
        id: 'basic_profile',
        label: '基本档案',
        weight: 3,
        confidence: 0.9,
        decayLambda: 0.001,
        selfRelevance: 1
      },
      {
        id: 'life_story',
        label: '人生经历',
        weight: 3,
        confidence: 0.9,
        decayLambda: 0.001,
        selfRelevance: 1
      },
      {
        id: 'values',
        label: '价值观念',
        weight: 2,
        confidence: 0.8,
        decayLambda: 0.003,
        selfRelevance: 0.95
      },
      {
        id: 'self_perception',
        label: '自我评价',
        weight: 2,
        confidence: 0.75,
        decayLambda: 0.005,
        selfRelevance: 1
      }
    ]
  },
  {
    id: 'social',
    label: '人际关系',
    subcategories: [
      {
        id: 'our_bond',
        label: '与我的关系',
        weight: 3,
        confidence: 0.9,
        decayLambda: 0.001,
        selfRelevance: 1
      },
      {
        id: 'family',
        label: '家人',
        weight: 2,
        confidence: 0.85,
        decayLambda: 0.002,
        selfRelevance: 0.9
      },
      {
        id: 'friends',
        label: '朋友',
        weight: 1.5,
        confidence: 0.75,
        decayLambda: 0.005,
        selfRelevance: 0.85
      },
      {
        id: 'partner',
        label: '伴侣',
        weight: 2,
        confidence: 0.8,
        decayLambda: 0.003,
        selfRelevance: 0.95
      }
    ]
  },
  {
    id: 'daily',
    label: '日常生活',
    subcategories: [
      {
        id: 'routines',
        label: '日常习惯',
        weight: 1,
        confidence: 0.7,
        decayLambda: 0.008,
        selfRelevance: 0.7
      },
      {
        id: 'health',
        label: '身心健康',
        weight: 2,
        confidence: 0.85,
        decayLambda: 0.002,
        selfRelevance: 0.95
      },
      {
        id: 'living_space',
        label: '居住环境',
        weight: 1,
        confidence: 0.75,
        decayLambda: 0.01,
        selfRelevance: 0.75
      },
      {
        id: 'lifestyle',
        label: '生活方式',
        weight: 1,
        confidence: 0.7,
        decayLambda: 0.01,
        selfRelevance: 0.75
      }
    ]
  },
  {
    id: 'pursuits',
    label: '追求目标',
    subcategories: [
      {
        id: 'career',
        label: '职业',
        weight: 1.5,
        confidence: 0.8,
        decayLambda: 0.005,
        selfRelevance: 0.85
      },
      {
        id: 'learning',
        label: '学习',
        weight: 1.2,
        confidence: 0.75,
        decayLambda: 0.008,
        selfRelevance: 0.8
      },
      {
        id: 'goals',
        label: '目标',
        weight: 1.5,
        confidence: 0.75,
        decayLambda: 0.005,
        selfRelevance: 0.85
      },
      {
        id: 'projects',
        label: '项目',
        weight: 1.2,
        confidence: 0.75,
        decayLambda: 0.008,
        selfRelevance: 0.8
      },
      {
        id: 'procedures',
        label: '做事方法',
        weight: 2,
        confidence: 0.85,
        decayLambda: 0.002,
        selfRelevance: 0.9
      }
    ]
  },
  {
    id: 'inner',
    label: '内心世界',
    subcategories: [
      {
        id: 'mood',
        label: '情绪状态',
        weight: 1,
        confidence: 0.65,
        decayLambda: 0.05,
        selfRelevance: 0.7
      },
      {
        id: 'tastes',
        label: '喜好',
        weight: 1.2,
        confidence: 0.8,
        decayLambda: 0.005,
        selfRelevance: 0.85
      },
      {
        id: 'vulnerabilities',
        label: '敏感点',
        weight: 2,
        confidence: 0.7,
        decayLambda: 0.003,
        selfRelevance: 1
      },
      {
        id: 'inside_jokes',
        label: '默契玩笑',
        weight: 1.2,
        confidence: 0.8,
        decayLambda: 0.005,
        selfRelevance: 0.9
      }
    ]
  },
  {
    id: 'temporal',
    label: '时效信息',
    subcategories: [
      {
        id: 'now',
        label: '近期状态',
        weight: 0.8,
        confidence: 0.65,
        decayLambda: 0.1,
        selfRelevance: 0.6,
        retireDays: 3
      },
      {
        id: 'commitments',
        label: '承诺',
        weight: 2,
        confidence: 0.9,
        decayLambda: 0,
        selfRelevance: 0.95
      },
      {
        id: 'plans',
        label: '计划',
        weight: 1,
        confidence: 0.75,
        decayLambda: 0.02,
        selfRelevance: 0.75,
        retireDays: 7
      },
      {
        id: 'world',
        label: '外部信息',
        weight: 0.8,
        confidence: 0.65,
        decayLambda: 0.1,
        selfRelevance: 0.55,
        retireDays: 7
      }
    ]
  }
]

const DOMAIN_BY_ID = new Map<string, MemoryDomainDef>(
  MEMORY_DOMAINS.map((domain) => [domain.id, domain])
)

const SUBCATEGORY_BY_DOMAIN = new Map<string, Map<string, MemorySubcategoryDef>>(
  MEMORY_DOMAINS.map((domain) => [
    domain.id,
    new Map(domain.subcategories.map((subcategory) => [subcategory.id, subcategory]))
  ])
)

const SUBCATEGORY_BY_ID = new Map<string, MemorySubcategoryDef>(
  MEMORY_DOMAINS.flatMap((domain) =>
    domain.subcategories.map(
      (subcategory) => [subcategory.id, subcategory] as const
    )
  )
)

export function isMemoryDomain(value: unknown): value is MemoryDomainId {
  return typeof value === 'string' && DOMAIN_BY_ID.has(value)
}

export function isMemorySubcategory(
  domain: unknown,
  value: unknown
): value is MemorySubcategoryId {
  if (!isMemoryDomain(domain) || typeof value !== 'string') return false
  return SUBCATEGORY_BY_DOMAIN.get(domain)?.has(value) ?? false
}

export function memoryDomainLabel(domain: string | null | undefined): string {
  if (!domain) return UNCATEGORIZED_LABEL
  return DOMAIN_BY_ID.get(domain)?.label ?? UNCATEGORIZED_LABEL
}

export function memorySubcategoryLabel(
  subcategory: string | null | undefined
): string {
  if (!subcategory) return UNCATEGORIZED_LABEL
  return SUBCATEGORY_BY_ID.get(subcategory)?.label ?? UNCATEGORIZED_LABEL
}

export function resolveMemoryCategory(
  domain: unknown,
  subcategory: unknown
): MemoryCategory | null {
  if (!isMemoryDomain(domain)) return null
  if (!isMemorySubcategory(domain, subcategory)) return null
  return { domain, subcategory }
}

export function memoryMetaOf(
  domain: string | null | undefined,
  subcategory: string | null | undefined
): MemoryMeta {
  if (!isMemoryDomain(domain) || !isMemorySubcategory(domain, subcategory)) {
    return DEFAULT_MEMORY_META
  }
  const def = SUBCATEGORY_BY_DOMAIN.get(domain)?.get(subcategory)
  if (!def) return DEFAULT_MEMORY_META
  return {
    weight: def.weight,
    confidence: def.confidence,
    decayLambda: def.decayLambda,
    selfRelevance: def.selfRelevance,
    ...(def.retireDays !== undefined ? { retireDays: def.retireDays } : {})
  }
}

export const MEMORY_TAXONOMY_PROMPT = MEMORY_DOMAINS.map(
  (domain) =>
    `${domain.id} ${domain.label}：${domain.subcategories
      .map((subcategory) => `${subcategory.id} ${subcategory.label}`)
      .join('、')}`
).join('\n')
