const { contextBridge, ipcRenderer: r } = require('electron');
contextBridge.exposeInMainWorld('ap', { on: (f) => r.on('ev', (_, m) => f(m)), op: (op, a) => r.invoke('op', op, a), dropped: (ws, x, y) => r.send('dropped', ws, x, y), ready: () => r.send('ready') });
