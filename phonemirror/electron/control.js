'use strict';
// scrcpy 5.x 控制通道消息编码（大端）
// 参考: Genymobile/scrcpy app/src/control_msg.h + server/src/main/java/com/genymobile/scrcpy/control/ControlMessage.java

const TYPE = {
  KEYCODE: 0,
  TEXT: 1,
  TOUCH: 2,
  SCROLL: 3,
  BACK_OR_SCREEN_ON: 4,
  EXPAND_NOTIFICATION_PANEL: 5,
  EXPAND_SETTINGS_PANEL: 6,
  COLLAPSE_PANELS: 7,
  GET_CLIPBOARD: 8,
  SET_CLIPBOARD: 9,
  SET_DISPLAY_POWER: 10,
  ROTATE_DEVICE: 11,
  UHID_CREATE: 12,
  UHID_INPUT: 13,
  UHID_DESTROY: 14,
  OPEN_HARD_KEYBOARD_SETTINGS: 15,
  START_APP: 16,
  RESET_VIDEO: 17,
};

const ACTION = { DOWN: 0, UP: 1, MOVE: 2, CANCEL: 3, OUTSIDE: 4, POINTER_DOWN: 5, POINTER_UP: 6, HOVER_MOVE: 7 };

const BUTTON = { PRIMARY: 1, SECONDARY: 2, TERTIARY: 4, BACK: 8, FORWARD: 16 };

const POINTER_ID_MOUSE = -1n;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const u16fp = (f) => Math.round(clamp(f, 0, 1) * 0xffff) & 0xffff;
const i16fp = (f) => Math.round(clamp(f, -1, 1) * 0x7fff) & 0xffff;

function typeOnly(type) {
  return Buffer.from([type]);
}

function typeAction(type, action) {
  return Buffer.from([type, action]);
}

function keycode(action, keycodeValue, repeat = 0, metaState = 0) {
  const b = Buffer.alloc(14);
  b.writeUInt8(TYPE.KEYCODE, 0);
  b.writeUInt8(action, 1);
  b.writeUInt32BE(keycodeValue >>> 0, 2);
  b.writeUInt32BE(repeat >>> 0, 6);
  b.writeUInt32BE(metaState >>> 0, 10);
  return b;
}

function text(str) {
  const data = Buffer.from(String(str), 'utf8');
  const head = Buffer.alloc(5);
  head.writeUInt8(TYPE.TEXT, 0);
  head.writeUInt32BE(data.length, 1);
  return Buffer.concat([head, data]);
}

function touch(action, pointerId, x, y, width, height, pressure, actionButton = 0, buttons = 0) {
  const b = Buffer.alloc(32);
  b.writeUInt8(TYPE.TOUCH, 0);
  b.writeUInt8(action, 1);
  b.writeBigUInt64BE(BigInt.asUintN(64, BigInt(pointerId)), 2);
  b.writeUInt32BE(clamp(Math.round(x), 0, 0xffffffff) >>> 0, 10);
  b.writeUInt32BE(clamp(Math.round(y), 0, 0xffffffff) >>> 0, 14);
  b.writeUInt16BE(clamp(Math.round(width), 0, 0xffff), 18);
  b.writeUInt16BE(clamp(Math.round(height), 0, 0xffff), 20);
  b.writeUInt16BE(u16fp(pressure), 22);
  b.writeUInt32BE(actionButton >>> 0, 24);
  b.writeUInt32BE(buttons >>> 0, 28);
  return b;
}

function scroll(x, y, width, height, hscroll, vscroll, buttons = 0) {
  const b = Buffer.alloc(21);
  b.writeUInt8(TYPE.SCROLL, 0);
  b.writeUInt32BE(clamp(Math.round(x), 0, 0xffffffff) >>> 0, 1);
  b.writeUInt32BE(clamp(Math.round(y), 0, 0xffffffff) >>> 0, 5);
  b.writeUInt16BE(clamp(Math.round(width), 0, 0xffff), 9);
  b.writeUInt16BE(clamp(Math.round(height), 0, 0xffff), 11);
  b.writeUInt16BE(i16fp(hscroll / 16), 13);
  b.writeUInt16BE(i16fp(vscroll / 16), 15);
  b.writeUInt32BE(buttons >>> 0, 17);
  return b;
}

function setClipboard(sequence, str, paste) {
  const data = Buffer.from(String(str), 'utf8');
  const head = Buffer.alloc(14);
  head.writeUInt8(TYPE.SET_CLIPBOARD, 0);
  head.writeBigUInt64BE(BigInt.asUintN(64, BigInt(sequence)), 1);
  head.writeUInt8(paste ? 1 : 0, 9);
  head.writeUInt32BE(data.length, 10);
  return Buffer.concat([head, data]);
}

const backOrScreenOn = (action) => typeAction(TYPE.BACK_OR_SCREEN_ON, action);
const expandNotificationPanel = () => typeOnly(TYPE.EXPAND_NOTIFICATION_PANEL);
const expandSettingsPanel = () => typeOnly(TYPE.EXPAND_SETTINGS_PANEL);
const collapsePanels = () => typeOnly(TYPE.COLLAPSE_PANELS);
const getClipboard = (copyKey) => typeAction(TYPE.GET_CLIPBOARD, copyKey ? 1 : 0);
const setDisplayPower = (on) => typeAction(TYPE.SET_DISPLAY_POWER, on ? 1 : 0);
const rotateDevice = () => typeOnly(TYPE.ROTATE_DEVICE);
const openHardKeyboardSettings = () => typeOnly(TYPE.OPEN_HARD_KEYBOARD_SETTINGS);
const resetVideo = () => typeOnly(TYPE.RESET_VIDEO);

module.exports = {
  TYPE,
  ACTION,
  BUTTON,
  POINTER_ID_MOUSE,
  keycode,
  text,
  touch,
  scroll,
  setClipboard,
  backOrScreenOn,
  expandNotificationPanel,
  expandSettingsPanel,
  collapsePanels,
  getClipboard,
  setDisplayPower,
  rotateDevice,
  openHardKeyboardSettings,
  resetVideo,
};
