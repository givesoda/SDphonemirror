'use strict';

/* global mirror */
(() => {
  const $ = (sel) => document.querySelector(sel);

  const el = {
    deviceSelect: $('#deviceSelect'),
    refreshBtn: $('#refreshBtn'),
    connectBtn: $('#connectBtn'),
    disconnectBtn: $('#disconnectBtn'),
    sizeSelect: $('#sizeSelect'),
    fpsSelect: $('#fpsSelect'),
    statusPill: $('#statusPill'),
    statusText: $('#statusText'),
    stage: $('#stage'),
    canvas: $('#screen'),
    overlay: $('#overlay'),
    overlayHint: $('#overlayHint'),
    toast: $('#toast'),
    stats: $('#stats'),
    textInput: $('#textInput'),
    sendTextBtn: $('#sendTextBtn'),
    screenshotBtn: $('#screenshotBtn'),
    fullscreenBtn: $('#fullscreenBtn'),
    log: $('#log'),
  };

  const ctx = el.canvas.getContext('2d', { alpha: false });
  el.canvas.classList.add('idle');

  const state = {
    connected: false,
    connecting: false,
    serial: '',
    codec: 'h264',
    videoWidth: 0,
    videoHeight: 0,
    decoder: null,
    configured: false,
    configData: null,
    lastPts: 0,
    frames: 0,
    dropped: 0,
    pointerDown: false,
    lastPoint: null,
    moveScheduled: false,
  };

  const BITRATE_BY_SIZE = { 1920: 8000000, 1600: 6000000, 1280: 4000000, 1024: 2500000 };

  // ---------------- 基础 UI ----------------

  function log(msg) {
    const line = `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${msg}`;
    el.log.textContent += (el.log.textContent ? '\n' : '') + line;
    const lines = el.log.textContent.split('\n');
    if (lines.length > 300) el.log.textContent = lines.slice(-300).join('\n');
    el.log.scrollTop = el.log.scrollHeight;
  }

  let toastTimer = 0;
  function toast(message, kind = '', action = null) {
    el.toast.className = 'toast' + (kind ? ' ' + kind : '');
    el.toast.textContent = message;
    if (action) {
      const a = document.createElement('a');
      a.textContent = action.label;
      a.onclick = action.onClick;
      el.toast.appendChild(a);
    }
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, action ? 9000 : 4200);
  }

  function setStatus(kind, text) {
    el.statusPill.className = 'pill' + (kind ? ' ' + kind : '');
    el.statusText.textContent = text;
  }

  function setBusy(busy) {
    state.connecting = busy;
    el.connectBtn.disabled = busy;
    el.refreshBtn.disabled = busy;
    el.deviceSelect.disabled = busy;
    el.connectBtn.textContent = busy ? '连接中 ...' : '连接';
  }

  function showOverlay(text) {
    el.overlay.classList.remove('hidden');
    el.canvas.classList.add('idle');
    if (text) el.overlayHint.textContent = text;
  }

  function hideOverlay() {
    el.overlay.classList.add('hidden');
    el.canvas.classList.remove('idle');
  }

  // ---------------- 设备列表 ----------------

  let deviceTimer = 0;

  async function refreshDevices() {
    const res = await mirror.listDevices();
    if (!res.ok) {
      el.deviceSelect.innerHTML = '<option value="">未找到设备</option>';
      showOverlay(res.error);
      setStatus('error', 'adb 不可用');
      log(`设备枚举失败: ${res.error}`);
      return;
    }
    const prev = el.deviceSelect.value;
    el.deviceSelect.innerHTML = '';
    if (res.devices.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '未检测到设备';
      el.deviceSelect.appendChild(opt);
      showOverlay('未检测到设备，请用数据线连接手机并允许 USB 调试');
      setStatus('', '未连接');
      return;
    }
    for (const d of res.devices) {
      const opt = document.createElement('option');
      opt.value = d.serial;
      const name = d.model || d.serial;
      const stateLabel = d.state === 'device' ? '' : ` · ${d.state}`;
      opt.textContent = `${name}  (${d.serial})${stateLabel}`;
      opt.disabled = d.state !== 'device';
      el.deviceSelect.appendChild(opt);
    }
    const usable = res.devices.filter((d) => d.state === 'device');
    if (usable.length) {
      const keep = usable.find((d) => d.serial === prev) || usable[0];
      el.deviceSelect.value = keep.serial;
      if (!state.connected) {
        const unauthorized = res.devices.some((d) => d.state === 'unauthorized');
        showOverlay(
          unauthorized
            ? '手机未授权调试，请在手机屏幕上点「允许」'
            : '设备已就绪，点击「连接」开始投屏'
        );
      }
    } else {
      const unauthorized = res.devices.some((d) => d.state === 'unauthorized');
      showOverlay(unauthorized ? '手机未授权调试，请在手机屏幕上点「允许」' : '设备状态异常，请重新插拔数据线');
      setStatus('error', '设备未授权');
    }
  }

  function startDevicePolling() {
    clearInterval(deviceTimer);
    deviceTimer = setInterval(() => {
      if (!state.connected && !state.connecting) refreshDevices().catch(() => {});
    }, 3000);
  }

  // ---------------- 解码管道 ----------------

  function resetPipeline() {
    if (state.decoder) {
      try {
        state.decoder.close();
      } catch (_) {}
      state.decoder = null;
    }
    state.configured = false;
    state.configData = null;
    state.lastPts = 0;
    state.frames = 0;
    state.dropped = 0;
  }

  function ensureDecoder(codecString) {
    if (state.configured) return true;
    if (typeof window.VideoDecoder !== 'function') {
      toast('当前环境不支持 WebCodecs，无法解码视频', 'error');
      return false;
    }
    state.decoder = new VideoDecoder({
      output: drawFrame,
      error: (e) => {
        log(`解码器错误: ${e.message}`);
        toast(`解码错误: ${e.message}`, 'error');
      },
    });
    try {
      state.decoder.configure({
        codec: codecString,
        optimizeForLatency: true,
        avc: { format: 'annexb' },
      });
    } catch (e) {
      log(`解码器配置失败(${codecString}): ${e.message}`);
      toast(`解码器配置失败: ${e.message}`, 'error');
      return false;
    }
    log(`解码器就绪: ${codecString}`);
    state.configured = true;
    return true;
  }

  function drawFrame(frame) {
    try {
      const w = frame.displayWidth;
      const h = frame.displayHeight;
      if (el.canvas.width !== w || el.canvas.height !== h) {
        el.canvas.width = w;
        el.canvas.height = h;
      }
      ctx.drawImage(frame, 0, 0, w, h);
      state.frames++;
    } finally {
      frame.close();
    }
  }

  function codecStringFromSps(spb) {
    const hex = (n) => n.toString(16).padStart(2, '0');
    const toCodec = (profile, compat, level) => `avc1.${hex(profile)}${hex(compat)}${hex(level)}`;
    return toCodec(spb[1], spb[2], spb[3]);
  }

  // 在 Annex-B 数据里找第一个 SPS
  function findNal(buf) {
    const len = buf.length;
    let i = 0;
    while (i + 4 < len) {
      if (buf[i] === 0 && buf[i + 1] === 0 && (buf[i + 2] === 1 || (buf[i + 2] === 0 && buf[i + 3] === 1))) {
        const start = buf[i + 2] === 1 ? i + 3 : i + 4;
        if (start < len) return { type: buf[start] & 0x1f, data: buf.subarray(start) };
        return null;
      }
      i++;
    }
    return null;
  }

  function onPacket(p) {
    mirror.ack(1);

    const data = p.data instanceof Uint8Array ? p.data : new Uint8Array(p.data);

    // 配置包（SPS/PPS）可能在 start() 返回前就到达，必须无条件缓存
    if (p.config) {
      state.configData = data;
      if (!state.configured) {
        const nal = findNal(data);
        if (nal && nal.type === 7) ensureDecoder(codecStringFromSps(nal.data));
      }
      return;
    }

    // 注意：不能因为还没 connected 就丢包 —— scrcpy 只在画面变化时才发帧，
    // 首次连接的关键帧一旦丢掉，静止画面可能再也不会重发，画面会一直黑着
    if (!state.configured) {
      const nal = findNal(data);
      const sps = nal && nal.type === 7 ? nal : state.configData ? findNal(state.configData) : null;
      if (!p.key || !sps || sps.type !== 7) {
        state.dropped++;
        return;
      }
      if (!ensureDecoder(codecStringFromSps(sps.data))) return;
    }

    if (!p.key && state.decoder.decodeQueueSize > 2) {
      state.dropped++;
      return;
    }

    let payload = data;
    if (p.key && state.configData && state.configData.length) {
      payload = new Uint8Array(state.configData.length + data.length);
      payload.set(state.configData, 0);
      payload.set(data, state.configData.length);
    }

    const pts = Math.max(state.lastPts + 1, Math.round(p.pts || 0));
    state.lastPts = pts;
    try {
      state.decoder.decode(
        new EncodedVideoChunk({
          type: p.key ? 'key' : 'delta',
          timestamp: pts,
          data: payload,
        })
      );
    } catch (e) {
      state.dropped++;
      log(`提交解码失败: ${e.message}`);
    }
  }

  function setVideoSize(w, h) {
    if (!w || !h) return;
    state.videoWidth = w;
    state.videoHeight = h;
    log(`视频尺寸: ${w}x${h}`);
  }

  // ---------------- 控制输入 ----------------

  const ACTION = { DOWN: 0, UP: 1, MOVE: 2 };
  const POINTER_ID = -1;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function toDevice(ev) {
    const r = el.canvas.getBoundingClientRect();
    if (!r.width || !r.height || !state.videoWidth) return { x: 0, y: 0 };
    return {
      x: clamp(Math.round(((ev.clientX - r.left) / r.width) * state.videoWidth), 0, state.videoWidth - 1),
      y: clamp(Math.round(((ev.clientY - r.top) / r.height) * state.videoHeight), 0, state.videoHeight - 1),
    };
  }

  function sendTouch(action, point, actionButton, buttons) {
    mirror.op({
      type: 'touch',
      action,
      pointerId: POINTER_ID,
      x: point.x,
      y: point.y,
      w: state.videoWidth,
      h: state.videoHeight,
      pressure: action === ACTION.UP ? 0 : 1,
      actionButton,
      buttons,
    });
  }

  function keySeq(code, meta = 0) {
    mirror.op({ type: 'keyseq', keycode: code, meta });
  }

  function sendText(text) {
    if (!text) return;
    if (/^[\x00-\x7f]*$/.test(text)) {
      mirror.op({ type: 'text', text });
    } else {
      mirror.op({ type: 'clipboard', text, seq: Date.now() });
    }
  }

  el.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  el.canvas.addEventListener('pointerdown', (e) => {
    if (!state.connected) return;
    if (e.button === 2) {
      keySeq(4); // 右键 = 返回
      return;
    }
    if (e.button === 1) {
      keySeq(3); // 中键 = Home
      return;
    }
    e.preventDefault();
    el.canvas.setPointerCapture(e.pointerId);
    state.pointerDown = true;
    const point = toDevice(e);
    state.lastPoint = point;
    sendTouch(ACTION.DOWN, point, 1, 1);
  });

  el.canvas.addEventListener('pointermove', (e) => {
    if (!state.pointerDown) return;
    state.lastPoint = toDevice(e);
    if (state.moveScheduled) return;
    state.moveScheduled = true;
    requestAnimationFrame(() => {
      state.moveScheduled = false;
      if (state.pointerDown && state.lastPoint) {
        sendTouch(ACTION.MOVE, state.lastPoint, 0, 1);
      }
    });
  });

  function endPointer(e) {
    if (!state.pointerDown) return;
    state.pointerDown = false;
    const point = toDevice(e);
    sendTouch(ACTION.UP, point, 1, 0);
    try {
      el.canvas.releasePointerCapture(e.pointerId);
    } catch (_) {}
  }

  el.canvas.addEventListener('pointerup', endPointer);
  el.canvas.addEventListener('pointercancel', endPointer);

  el.canvas.addEventListener(
    'wheel',
    (e) => {
      if (!state.connected) return;
      e.preventDefault();
      const modeScale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const point = state.lastPoint || toDevice(e);
      mirror.op({
        type: 'scroll',
        x: point.x,
        y: point.y,
        w: state.videoWidth,
        h: state.videoHeight,
        hscroll: (-e.deltaX * modeScale) / 120 * 16,
        vscroll: (-e.deltaY * modeScale) / 120 * 16,
        buttons: 0,
      });
    },
    { passive: false }
  );

  const NON_PRINTABLE = {
    Enter: 66,
    NumpadEnter: 66,
    Backspace: 67,
    Delete: 112,
    Escape: 111,
    Tab: 61,
    ArrowUp: 19,
    ArrowDown: 20,
    ArrowLeft: 21,
    ArrowRight: 22,
    Home: 122,
    End: 123,
    PageUp: 92,
    PageDown: 93,
    Insert: 124,
  };
  for (let i = 1; i <= 12; i++) NON_PRINTABLE[`F${i}`] = 130 + i;

  const LETTER_KEYCODE = {};
  'abcdefghijklmnopqrstuvwxyz'.split('').forEach((ch, i) => {
    LETTER_KEYCODE[ch] = 29 + i;
  });
  '0123456789'.split('').forEach((ch, i) => {
    LETTER_KEYCODE[ch] = 7 + i;
  });

  function metaState(e) {
    return (e.shiftKey ? 1 : 0) | (e.altKey ? 2 : 0) | (e.ctrlKey ? 4096 : 0) | (e.metaKey ? 65536 : 0);
  }

  window.addEventListener(
    'keydown',
    (e) => {
      if (!state.connected) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'F11') return; // 交给菜单/系统全屏
      if (e.repeat) {
        if (NON_PRINTABLE[e.key] || e.key === ' ') e.preventDefault();
        return;
      }

      if (e.ctrlKey || e.altKey || e.metaKey) {
        const ch = e.key.toLowerCase();
        const code = LETTER_KEYCODE[ch] || NON_PRINTABLE[e.key];
        if (code) {
          e.preventDefault();
          keySeq(code, metaState(e));
        }
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        keySeq(62);
        return;
      }

      const code = NON_PRINTABLE[e.key];
      if (code) {
        e.preventDefault();
        keySeq(code);
        return;
      }

      if (e.key.length === 1) {
        e.preventDefault();
        sendText(e.key);
      }
    },
    true
  );

  // ---------------- 连接管理 ----------------

  async function connect() {
    const serial = el.deviceSelect.value;
    if (!serial) {
      toast('请先选择设备', 'error');
      return;
    }
    resetPipeline();
    state.serial = serial;
    setBusy(true);
    setStatus('connecting', '连接中 ...');
    el.connectBtn.hidden = true;
    log(`开始连接 ${serial}`);

    const maxSize = Number(el.sizeSelect.value);
    const options = {
      maxSize,
      maxFps: Number(el.fpsSelect.value),
      bitrate: BITRATE_BY_SIZE[maxSize] || 4000000,
    };

    const res = await mirror.start(serial, options);
    setBusy(false);
    if (!res.ok) {
      el.connectBtn.hidden = false;
      setStatus('error', '连接失败');
      showOverlay('连接失败：' + res.error);
      toast(res.error, 'error');
      return;
    }
    state.connected = true;
    el.connectBtn.hidden = true;
    el.disconnectBtn.hidden = false;
    setStatus('online', '已连接');
    hideOverlay();
    log(`连接成功 codec=${res.codec} ${res.width}x${res.height}`);
  }

  async function disconnect() {
    await mirror.stop();
    handleClosed('已断开');
  }

  function handleClosed(reason) {
    state.connected = false;
    state.pointerDown = false;
    el.disconnectBtn.hidden = true;
    el.connectBtn.hidden = false;
    setBusy(false);
    resetPipeline();
    el.canvas.classList.add('idle');
    showOverlay('连接已断开，点击「连接」重试');
    setStatus('', '未连接');
    if (reason) log(`连接结束: ${reason}`);
    refreshDevices().catch(() => {});
  }

  el.connectBtn.onclick = () => connect().catch((e) => toast(e.message, 'error'));
  el.disconnectBtn.onclick = () => disconnect().catch(() => {});
  el.refreshBtn.onclick = () => refreshDevices().catch(() => {});

  el.sendTextBtn.onclick = () => {
    const text = el.textInput.value;
    if (!text) return;
    sendText(text);
    el.textInput.value = '';
  };

  el.textInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      el.sendTextBtn.click();
    }
  });

  el.screenshotBtn.onclick = async () => {
    if (!state.connected) {
      toast('未连接设备', 'error');
      return;
    }
    const res = await mirror.screenshot();
    if (res.ok) {
      toast('已保存截图', '', {
        label: '打开文件夹',
        onClick: () => mirror.reveal(res.path),
      });
      log(`截图: ${res.path}`);
    } else {
      toast(`截图失败: ${res.error}`, 'error');
    }
  };

  el.fullscreenBtn.onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  };

  document.querySelectorAll('[data-keyseq]').forEach((btn) => {
    btn.onclick = () => {
      if (!state.connected) return;
      keySeq(Number(btn.dataset.keyseq));
    };
  });

  document.querySelectorAll('[data-op]').forEach((btn) => {
    btn.onclick = () => {
      log(`操作: ${btn.dataset.op} connected=${state.connected}`);
      if (!state.connected) return;
      mirror.op({ type: btn.dataset.op });
    };
  });

  // ---------------- 主进程事件 ----------------

  mirror.on('stream:codec', (d) => {
    state.codec = d.codec;
    log(`视频编码: ${d.codec}`);
  });

  mirror.on('stream:session', (d) => {
    setVideoSize(d.width, d.height);
    if (d.resized) log('设备报告调整了视频尺寸');
    hideOverlay();
  });

  mirror.on('stream:packet', onPacket);

  mirror.on('stream:error', (d) => {
    log(`流错误: ${d.message}`);
    toast(`流错误: ${d.message}`, 'error');
  });

  mirror.on('stream:closed', (d) => {
    if (state.connected) handleClosed(d.reason || '流已关闭');
  });

  mirror.on('session:status', (d) => {
    if (d.phase === 'starting') setStatus('connecting', d.message);
  });

  mirror.on('session:log', (d) => {
    const text = String(d).trim();
    if (text) log(text);
  });

  setInterval(() => {
    if (!state.connected) {
      el.stats.textContent = '—';
      return;
    }
    const w = state.videoWidth || '?';
    const h = state.videoHeight || '?';
    el.stats.textContent = `${w}×${h} · ${state.frames} fps · ${state.codec.toUpperCase()} · 丢帧 ${state.dropped}`;
    state.frames = 0;
  }, 1000);

  // ---------------- 启动 ----------------

  mirror
    .info()
    .then((info) => log(`PhoneMirror ${info.version} · Electron ${info.electron} · Chromium ${info.chrome}`))
    .catch(() => {});

  if (typeof window.VideoDecoder !== 'function') {
    showOverlay('当前运行环境不支持 WebCodecs(H.264)，无法显示画面');
  }

  refreshDevices().catch((e) => log(`初始化失败: ${e.message}`));
  startDevicePolling();
})();
