import type { MemoryGraphDataset } from '../../shared/memory-graph'
import { buildMemoryGraph } from '../../shared/memory-graph'
import type { ConfigStore } from '../storage/config'
import type { ConversationRepo } from '../storage/conversations'
import type { MemoryStore } from './store'

export interface MemoryGraphDeps {
  memoryStore: Pick<MemoryStore, 'readAll'>
  repo: Pick<ConversationRepo, 'list'>
  configStore: Pick<ConfigStore, 'getAllPersonas'>
  now?: () => number
}

/**
 * 聚合所有「会话 + 人格」的记忆文件，产出可视化图谱。
 * 只读操作，不改动任何存储内容。
 */
export async function loadMemoryGraph(
  deps: MemoryGraphDeps
): Promise<MemoryGraphDataset> {
  const [entries, conversations] = await Promise.all([
    deps.memoryStore.readAll(),
    deps.repo.list()
  ])

  return buildMemoryGraph({
    entries,
    conversations: conversations.map((conversation) => ({
      id: conversation.id,
      title: conversation.title,
      personaId: conversation.personaId
    })),
    personas: deps.configStore.getAllPersonas().map((persona) => ({
      id: persona.id,
      name: persona.name
    })),
    builtAt: deps.now ? deps.now() : Date.now()
  })
}
