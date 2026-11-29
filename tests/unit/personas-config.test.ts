import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore } from '../../src/main/storage/config'
import { BUILTIN_PERSONAS } from '../../src/main/personas/builtin'

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value, 'utf8'),
  decryptString: (value: Buffer) => value.toString('utf8')
}

let dir: string
let store: ConfigStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-persona-'))
  store = new ConfigStore(dir, safeStorage)
  await store.load()
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('ConfigStore personas', () => {
  it('getAllPersonas 返回内置 + 自定义', async () => {
    await store.savePersona({
      name: '我的写手',
      description: '测试',
      systemPrompt: '写得简洁'
    })

    const all = store.getAllPersonas()
    expect(all.filter((persona) => persona.builtin)).toHaveLength(
      BUILTIN_PERSONAS.length
    )
    expect(all.some((persona) => persona.name === '我的写手')).toBe(true)
  })

  it('新增、修改并持久化自定义人格', async () => {
    const created = await store.savePersona({
      name: '  产品经理  ',
      description: '  关注需求  ',
      systemPrompt: '  先问清楚目标  '
    })

    expect(created.name).toBe('产品经理')
    expect(created.description).toBe('关注需求')
    expect(created.builtin).toBe(false)

    const updated = await store.savePersona({
      id: created.id,
      name: '高级产品经理',
      description: '',
      systemPrompt: '先问清楚目标，再拆解。'
    })
    expect(updated.id).toBe(created.id)
    expect(store.getPersona(created.id)?.name).toBe('高级产品经理')

    const reloaded = new ConfigStore(dir, safeStorage)
    await reloaded.load()
    expect(reloaded.getPersona(created.id)?.systemPrompt).toContain('拆解')
  })

  it('拒绝超过 30 字的名称与空设定', async () => {
    await expect(
      store.savePersona({
        name: '一'.repeat(31),
        description: '',
        systemPrompt: '有效'
      })
    ).rejects.toThrow('人格名称需为 1–30 个字符')

    await expect(
      store.savePersona({ name: '空设定', description: '', systemPrompt: '   ' })
    ).rejects.toThrow('人格设定需为 1–8000 个字符')
  })

  it('内置人格不可修改、不可删除，但可以复制', async () => {
    await expect(
      store.savePersona({
        id: 'builtin:general',
        name: '篡改',
        description: '',
        systemPrompt: '篡改'
      })
    ).rejects.toThrow('内置人格不可修改')

    await expect(store.deletePersona('builtin:general')).rejects.toThrow(
      '内置人格不可删除'
    )

    const copy = await store.duplicatePersona('builtin:general')
    expect(copy.builtin).toBe(false)
    expect(copy.name).toBe('通用助手 副本')
    expect(copy.systemPrompt).toBe(BUILTIN_PERSONAS[0].systemPrompt)
  })

  it('删除自定义人格', async () => {
    const created = await store.savePersona({
      name: '临时',
      description: '',
      systemPrompt: '临时设定'
    })
    await store.deletePersona(created.id)
    expect(store.getPersona(created.id)).toBeNull()
  })

  it('保存自定义人格的音色与风格提示', async () => {
    const created = await store.savePersona({
      name: '配音员',
      description: '',
      systemPrompt: '朗读清楚',
      voice: { voice: ' 茉莉 ', styleHint: ' 温柔一点 ' }
    })
    expect(created.voice).toEqual({ voice: '茉莉', styleHint: '温柔一点' })
  })

  it('非预设音色归一为空串，但保留风格提示', async () => {
    const created = await store.savePersona({
      name: '自定义音色',
      description: '',
      systemPrompt: '测试',
      voice: { voice: 'unknown-voice', styleHint: '轻快' }
    })
    expect(created.voice).toEqual({ voice: '', styleHint: '轻快' })
  })

  it('风格提示最多 120 字', async () => {
    const created = await store.savePersona({
      name: '长风格',
      description: '',
      systemPrompt: '测试',
      voice: { voice: '苏打', styleHint: '一'.repeat(200) }
    })
    expect(created.voice?.styleHint).toHaveLength(120)
  })

  it('音色与风格都为空时移除人格音色', async () => {
    const created = await store.savePersona({
      name: '清空音色',
      description: '',
      systemPrompt: '测试',
      voice: { voice: '冰糖', styleHint: '' }
    })
    expect(created.voice?.voice).toBe('冰糖')

    const cleared = await store.savePersona({
      id: created.id,
      name: created.name,
      description: '',
      systemPrompt: created.systemPrompt,
      voice: { voice: '', styleHint: '' }
    })
    expect(cleared.voice).toBeUndefined()
    expect(store.getPersona(created.id)?.voice).toBeUndefined()
  })
})
