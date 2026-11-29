// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildMemoryGraph, type MemoryGraphNode } from '../../src/shared/memory-graph'
import type { AppApi } from '../../src/shared/types'
import MemoryGraphView from '../../src/renderer/src/components/graph/MemoryGraphView'
import { startForceLayout } from '../../src/renderer/src/components/graph/layout'

vi.mock('../../src/renderer/src/components/graph/GraphCanvas', async () => {
  const { forwardRef } = await import('react')
  return { GraphCanvas: forwardRef(({ dataKey, nodes, onSelect }: {
    dataKey: string; nodes: MemoryGraphNode[]; onSelect: (node: MemoryGraphNode) => void
  }, _ref) =>
    <div data-testid="graph-canvas" data-key={dataKey}>
      {nodes.filter(node => node.type === 'memory').slice(0, 1).map(node =>
        <button key={node.id} onClick={() => onSelect(node)}>选中测试记忆</button>)}
    </div>) }
})
vi.mock('../../src/renderer/src/components/graph/layout', () => ({
  personaClusterLayout: vi.fn(() => new Map()),
  startForceLayout: vi.fn(() => vi.fn())
}))

function graph(id = 'm1') {
  return buildMemoryGraph({
    conversations: [{ id: 'c1', title: '测试会话', personaId: null }],
    personas: [],
    entries: [{ conversationId: 'c1', corrupted: false, memory: {
      conversationId: 'c1', personaId: null, lastExtractedMessageId: null,
      items: [{ id, kind: 'detail', content: '喜欢咖啡', source: 'manual', enabled: true, createdAt: 1, updatedAt: 1 }]
    } }]
  })
}

let updated: () => void
let getMemoryGraph: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  getMemoryGraph = vi.fn(async () => graph())
  Object.defineProperty(window, 'api', { configurable: true, value: {
    getMemoryGraph,
    updateMemory: vi.fn(async () => ({ ok: true })),
    deleteMemory: vi.fn(async () => ({ ok: true })),
    onMemoryUpdated: vi.fn((callback: () => void) => { updated = callback; return vi.fn() })
  } as unknown as AppApi })
})

describe('MemoryGraphView regressions', () => {
  it('节点详情编辑和删除使用节点所属会话及条目 ID，并刷新图谱', async () => {
    render(<MemoryGraphView onClose={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: '选中测试记忆' }))
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    fireEvent.change(screen.getByLabelText('编辑记忆内容'), { target: { value: '改为喜欢茶' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(window.api.updateMemory).toHaveBeenCalledWith({
      conversationId: 'c1', personaId: null,
      item: expect.objectContaining({ id: 'm1', content: '改为喜欢茶' })
    }))
    await waitFor(() => expect(screen.getByRole('button', { name: '编辑' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '删除这条记忆' }))
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(window.api.deleteMemory).toHaveBeenCalledWith({
      conversationId: 'c1', personaId: null, id: 'm1'
    }))
    await waitFor(() => expect(screen.queryByLabelText('节点详情')).not.toBeInTheDocument())
    expect(getMemoryGraph).toHaveBeenCalledTimes(3)
  })

  it('同数量节点替换后重算力导向，搜索变化更新画布适应标记', async () => {
    render(<MemoryGraphView onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('button', { name: '新增记忆' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '力导向布局' }))
    await waitFor(() => expect(startForceLayout).toHaveBeenCalledTimes(1))
    getMemoryGraph.mockResolvedValueOnce(graph('m2'))
    act(() => updated())
    await waitFor(() => expect(startForceLayout).toHaveBeenCalledTimes(2))
    const key = screen.getByTestId('graph-canvas').getAttribute('data-key')
    fireEvent.change(screen.getByLabelText('搜索记忆'), { target: { value: '咖啡' } })
    expect(screen.getByTestId('graph-canvas').getAttribute('data-key')).not.toBe(key)
  })

  it('后台刷新图谱不会清空新增记忆的草稿', async () => {
    render(<MemoryGraphView onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('button', { name: '新增记忆' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '新增记忆' }))
    fireEvent.change(screen.getByLabelText('记忆内容'), { target: { value: '正在输入的记忆' } })
    act(() => updated())
    await waitFor(() => expect(getMemoryGraph).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText('刷新中…')).not.toBeInTheDocument())
    expect(screen.getByLabelText('记忆内容')).toHaveValue('正在输入的记忆')
  })

  it('退出演示但真实数据加载失败时，不保留可编辑的演示数据', async () => {
    render(<MemoryGraphView onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('button', { name: '新增记忆' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '加载 1000+ 节点的演示数据' }))
    await waitFor(() => expect(screen.getByText('图谱概览')).toBeInTheDocument())
    getMemoryGraph.mockRejectedValueOnce(new Error('读取失败'))
    fireEvent.click(screen.getByRole('button', { name: '退出演示数据' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('读取失败')
    expect(screen.queryByText('图谱概览')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新增记忆' })).toBeDisabled()
  })
})
