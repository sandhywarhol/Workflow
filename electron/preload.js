const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopNotify', {
  send: (title, body) => ipcRenderer.send('notify', { title, body }),
});

contextBridge.exposeInMainWorld('workflowAI', {
  // Gemini (Sole AI Provider for Reasoning, Strategy, Drafting & Writing)
  checkGeminiStatus: (payload) => ipcRenderer.invoke('ai:gemini-check', payload),
  geminiChat: (payload) => ipcRenderer.invoke('ai:gemini-chat', payload),
  // Stream & cancel
  cancel: (requestId) => ipcRenderer.invoke('ai:cancel', requestId),
  onChunk: (cb) => {
    const handler = (_event, data) => cb(data);
    ipcRenderer.on('ai:chunk', handler);
    return () => ipcRenderer.removeListener('ai:chunk', handler);
  },
});

contextBridge.exposeInMainWorld('workflowPresentations', {
  saveFile: (payload) => ipcRenderer.invoke('presentation:save', payload),
  openFile: (filePath) => ipcRenderer.invoke('presentation:open', filePath),
  revealFile: (filePath) => ipcRenderer.invoke('presentation:reveal', filePath),
  exportCopy: (payload) => ipcRenderer.invoke('presentation:export-copy', payload),
});

contextBridge.exposeInMainWorld('workflowPdf', {
  exportA4: (payload) => ipcRenderer.invoke('pdf:export-a4', payload),
});
