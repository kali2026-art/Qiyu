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
  saveImageProfile: (profile) =>
    ipcRenderer.invoke('config:saveImageProfile', profile),
  deleteImageProfile: (id) =>
    ipcRenderer.invoke('config:deleteImageProfile', { id }),
  setActiveImageProfile: (id) =>
    ipcRenderer.invoke('config:setActiveImageProfile', { id }),
  testImageConnection: (profile) =>
    ipcRenderer.invoke('config:testImageConnection', profile),
  listComfyCheckpoints: (profile) =>
    ipcRenderer.invoke('config:listComfyCheckpoints', profile),
  setSidebarCollapsed: (collapsed) =>
    ipcRenderer.invoke('config:setSidebarCollapsed', { collapsed }),
  savePersona: (input) => ipcRenderer.invoke('persona:save', input),
  deletePersona: (id) => ipcRenderer.invoke('persona:delete', { id }),
  duplicatePersona: (id) => ipcRenderer.invoke('persona:duplicate', { id }),
  listStickers: () => ipcRenderer.invoke('sticker:list'),
  importStickers: () => ipcRenderer.invoke('sticker:import'),
  importStickerFolder: () => ipcRenderer.invoke('sticker:import-folder'),
  renameSticker: (id, name) => ipcRenderer.invoke('sticker:rename', { id, name }),
  deleteSticker: (id) => ipcRenderer.invoke('sticker:delete', { id }),
  captionSticker: (id) => ipcRenderer.invoke('sticker:caption', { id }),
  captionAllStickers: (force) =>
    ipcRenderer.invoke('sticker:captionAll', { force }),
  updateStickerCaption: (id, input) =>
    ipcRenderer.invoke('sticker:captionUpdate', { id, input }),
  saveStickerCaptionConfig: (input) =>
    ipcRenderer.invoke('sticker:captionConfig:save', input),
  testStickerCaptionConnection: (input) =>
    ipcRenderer.invoke('sticker:captionConfig:test', input),
  onStickerCaptionProgress: (callback) =>
    subscribe('sticker:captionProgress', callback),
  listConversations: () => ipcRenderer.invoke('conversation:list'),
  getConversation: (id) => ipcRenderer.invoke('conversation:get', { id }),
  createConversation: (profileId, personaId) =>
    ipcRenderer.invoke('conversation:create', { profileId, personaId }),
  renameConversation: (id, title) =>
    ipcRenderer.invoke('conversation:rename', { id, title }),
  deleteConversation: (id) => ipcRenderer.invoke('conversation:delete', { id }),
  setConversationProfile: (id, profileId) =>
    ipcRenderer.invoke('conversation:setProfile', { id, profileId }),
  setConversationPersona: (id, personaId) =>
    ipcRenderer.invoke('conversation:setPersona', { id, personaId }),
  sendChat: (input) => ipcRenderer.invoke('chat:send', input),
  pickChatImages: (conversationId) =>
    ipcRenderer.invoke('chat:image:pick', { conversationId }),
  abortChat: (conversationId) =>
    ipcRenderer.invoke('chat:abort', { conversationId }),
  onChatDelta: (callback) => subscribe('chat:delta', callback),
  onChatDone: (callback) => subscribe('chat:done', callback),
  onChatError: (callback) => subscribe('chat:error', callback),
  generateImage: (input) => ipcRenderer.invoke('image:generate', input),
  abortImage: (conversationId) =>
    ipcRenderer.invoke('image:abort', { conversationId }),
  onImageProgress: (callback) => subscribe('image:progress', callback),
  onImageDone: (callback) => subscribe('image:done', callback),
  onImageError: (callback) => subscribe('image:error', callback),
  listMemory: (input) => ipcRenderer.invoke('memory:list', input),
  addMemory: (input) => ipcRenderer.invoke('memory:add', input),
  updateMemory: (input) => ipcRenderer.invoke('memory:update', input),
  deleteMemory: (input) => ipcRenderer.invoke('memory:delete', input),
  clearMemory: (input) => ipcRenderer.invoke('memory:clear', input),
  getMemoryGraph: () => ipcRenderer.invoke('memory:graph'),
  exportMemoryArchive: () => ipcRenderer.invoke('memory:exportArchive'),
  rebuildMemoryIndex: () => ipcRenderer.invoke('memory:rebuildIndex'),
  onMemoryUpdated: (callback) => subscribe('memory:updated', callback),
  listDiaries: (personaId) => ipcRenderer.invoke('diary:list', { personaId }),
  generateDiary: (personaId, date) =>
    ipcRenderer.invoke('diary:generate', { personaId, date }),
  updateDiary: (input) => ipcRenderer.invoke('diary:update', input),
  deleteDiary: (personaId, date) =>
    ipcRenderer.invoke('diary:delete', { personaId, date }),
  onDiaryUpdated: (callback) => subscribe('diary:updated', callback),
  revealImage: (conversationId: string, file: string) =>
    ipcRenderer.invoke('image:reveal', { conversationId, file }),
  importWallpapers: () => ipcRenderer.invoke('wallpaper:import'),
  renameWallpaper: (id, name) =>
    ipcRenderer.invoke('wallpaper:rename', { id, name }),
  deleteWallpaper: (id) => ipcRenderer.invoke('wallpaper:delete', { id }),
  getWallpaperUsage: () => ipcRenderer.invoke('wallpaper:usage'),
  setDefaultWallpaper: (selection) =>
    ipcRenderer.invoke('wallpaper:setDefault', { selection }),
  setConversationWallpaper: (id, selection) =>
    ipcRenderer.invoke('wallpaper:setConversation', { id, selection }),
  saveWallpaperSettings: (settings) =>
    ipcRenderer.invoke('wallpaper:saveSettings', settings),
  tintTitleBar: (selection) =>
    ipcRenderer.invoke('wallpaper:tintTitleBar', { selection }),
  getQqStatus: () => ipcRenderer.invoke('qq:status'),
  saveQqConfig: (input) => ipcRenderer.invoke('qq:saveConfig', input),
  onQqStatus: (callback) => subscribe('qq:status', callback),
  saveVoiceConfig: (input) => ipcRenderer.invoke('voice:saveConfig', input),
  savePersonaVoice: (personaId, input) =>
    ipcRenderer.invoke('voice:savePersonaVoice', { personaId, ...input }),
  testVoice: (input) => ipcRenderer.invoke('voice:test', input),
  previewVoice: (input) => ipcRenderer.invoke('voice:preview', input),
  synthesizeVoice: (conversationId, messageId) =>
    ipcRenderer.invoke('voice:synthesize', { conversationId, messageId }),
  onConversationsChanged: (callback) => subscribe('conversations:changed', callback)
}

contextBridge.exposeInMainWorld('api', api)
