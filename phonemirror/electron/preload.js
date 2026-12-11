'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = new Set([
  'session:log',
  'session:status',
  'stream:codec',
  'stream:session',
  'stream:packet',
  'stream:error',
  'stream:closed',
]);

contextBridge.exposeInMainWorld('mirror', {
  info: () => ipcRenderer.invoke('app:info'),
  listDevices: () => ipcRenderer.invoke('devices:list'),
  deviceProps: (serial) => ipcRenderer.invoke('device:props', serial),
  start: (serial, options) => ipcRenderer.invoke('session:start', { serial, options }),
  stop: () => ipcRenderer.invoke('session:stop'),
  op: (payload) => ipcRenderer.send('control:op', payload),
  ack: (n) => ipcRenderer.send('frame:ack', n),
  screenshot: () => ipcRenderer.invoke('screenshot'),
  reveal: (p) => ipcRenderer.invoke('reveal-path', p),
  on: (channel, cb) => {
    if (!EVENTS.has(channel)) throw new Error(`非法事件: ${channel}`);
    ipcRenderer.on(channel, (_e, data) => cb(data));
  },
});
