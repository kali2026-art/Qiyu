import { contextBridge, ipcRenderer } from 'electron'
import type { AppApi } from '../shared/types'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: AppApi = {
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveProfile: (profile) => ipcRenderer.invoke('config:saveProfile', profile),
  deleteProfile: (id) => ipcRenderer.invoke('config:deleteProfile', { id }),
  setActiveProfile: (id) => ipcRenderer.invoke('config:setActiveProfile', { id }),
  testConnection: (profile) =>
    ipcRenderer.invoke('config:testConnection', profile),
  setSidebarCollapsed: (collapsed) =>
    ipcRenderer.invoke('config:setSidebarCollapsed', { collapsed }),
  listConversations: () => ipcRenderer.invoke('conversation:list'),
  getConversation: (id) => ipcRenderer.invoke('conversation:get', { id }),
  createConversation: (profileId, personaId) =>
    ipcRenderer.invoke('conversation:create', { profileId, personaId }),
  renameConversation: (id, title) =>
    ipcRenderer.invoke('conversation:rename', { id, title }),
  deleteConversation: (id) => ipcRenderer.invoke('conversation:delete', { id }),
  setConversationProfile: (id, profileId) =>
    ipcRenderer.invoke('conversation:setProfile', { id, profileId }),
  sendChat: (input) => ipcRenderer.invoke('chat:send', input),
  abortChat: (conversationId) =>
    ipcRenderer.invoke('chat:abort', { conversationId }),
  onChatDelta: (callback) => subscribe('chat:delta', callback),
  onChatDone: (callback) => subscribe('chat:done', callback),
  onChatError: (callback) => subscribe('chat:error', callback)
}

contextBridge.exposeInMainWorld('api', api)
