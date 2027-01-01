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
  async openFolder(id) {
    const error = await ipcRenderer.invoke('openFolder', id);
    if (error) throw new Error(error);
  },
  editors: () => ipcRenderer.invoke('editors'),
  setEditor: (id) => ipcRenderer.invoke('setEditor', id),
  pickEditor: () => ipcRenderer.invoke('pickEditor'),
  async openInEditor(id, file) {
    const error = await ipcRenderer.invoke('openInEditor', id, file);
    if (error) throw new Error(error);
  },
  front: (workspaceId, agentId) => ipcRenderer.send('front', workspaceId, agentId),
  tabDrag: (phase: string, tab?: unknown) => ipcRenderer.send('tabDrag', phase, tab),
  frame: (colors) => ipcRenderer.send('frame', colors),
  looking: (ids) => ipcRenderer.send('looking', ids),
  quit: (stopAgents) => ipcRenderer.send('quit', stopAgents),
  updates: (op) => ipcRenderer.invoke('updates', op),
  startup: (op) => ipcRenderer.invoke('startup', op),
  fleet: (at) => ipcRenderer.send('fleet', at),
  fleetAgain: () => ipcRenderer.send('fleetAgain'),
};
contextBridge.exposeInMainWorld('ap', bridge);
