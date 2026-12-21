import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge } from '../shared/bridge.ts';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? '';

const bridge: Bridge = {
  platform: process.platform,
  windowId: arg('ap-window'),
  async call(op, args) {
    const r = await ipcRenderer.invoke('call', op, args);
    if (r.error !== undefined) throw new Error(r.error);
    return r.value;
  },
  on(name, f) {
    // biome-ignore lint/suspicious/noExplicitAny: the main process sends the type that belongs to this name
    const g = (_: unknown, value: any) => f(value);
    ipcRenderer.on(`ap:${name}`, g);
    return () => ipcRenderer.off(`ap:${name}`, g);
  },
  shown: (chars) => ipcRenderer.send('shown', chars),
  pickFolder: () => ipcRenderer.invoke('pickFolder'),
  openLink: (url) => ipcRenderer.send('openLink', url),
  tabDrag: (phase: string, tab?: unknown) => ipcRenderer.send('tabDrag', phase, tab),
  frame: (colors) => ipcRenderer.send('frame', colors),
  looking: (ids) => ipcRenderer.send('looking', ids),
  quit: (stopAgents) => ipcRenderer.send('quit', stopAgents),
};
contextBridge.exposeInMainWorld('ap', bridge);
