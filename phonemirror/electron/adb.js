'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const { adbCandidates } = require('./config');

function runFile(bin, args, { timeoutMs = 20000, cwd } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return reject(e);
    }
    const out = [];
    const err = [];
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        try {
          child.kill();
        } catch (_) {}
        reject(new Error(`命令超时(${timeoutMs}ms): ${bin} ${args.join(' ')}`));
      }
    }, timeoutMs);

    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const stderr = Buffer.concat(err).toString('utf8');
      if (code !== 0) {
        const e = new Error(stderr.trim() || `退出码 ${code}`);
        e.code = code;
        e.stderr = stderr;
        e.stdout = Buffer.concat(out).toString('utf8');
        return reject(e);
      }
      resolve({ stdout: Buffer.concat(out), stderr });
    });
  });
}

class Adb {
  constructor(bin) {
    this.bin = bin;
  }

  static async discover() {
    for (const p of adbCandidates()) {
      try {
        if (fs.existsSync(p)) return new Adb(p);
      } catch (_) {}
    }
    // 回退到 PATH
    try {
      const { stdout } = await runFile('where', ['adb'], { timeoutMs: 5000 });
      const first = stdout.toString('utf8').split(/\r?\n/).find((l) => l.trim());
      if (first) return new Adb(first.trim());
    } catch (_) {}
    try {
      await runFile('adb', ['--version'], { timeoutMs: 5000 });
      return new Adb('adb');
    } catch (_) {}
    return null;
  }

  run(args, opts) {
    return runFile(this.bin, args, opts);
  }

  async version() {
    const { stdout } = await this.run(['--version'], { timeoutMs: 8000 });
    return stdout.toString('utf8').split(/\r?\n/)[0] || '';
  }

  async listDevices() {
    const { stdout } = await this.run(['devices', '-l'], { timeoutMs: 12000 });
    const lines = stdout.toString('utf8').split(/\r?\n/);
    const devices = [];
    for (const line of lines) {
      const t = line.trim();
      if (!t || /^List of devices/i.test(t) || t.startsWith('*')) continue;
      const parts = t.split(/\s+/);
      if (parts.length < 2) continue;
      const [serial, state, ...rest] = parts;
      if (!/^(device|unauthorized|offline|bootloader|recovery|sideload|authorizing|connecting)$/.test(state)) continue;
      const info = { serial, state, model: '', product: '', transportId: '' };
      for (const kv of rest) {
        const i = kv.indexOf(':');
        if (i < 0) continue;
        const k = kv.slice(0, i);
        const v = kv.slice(i + 1);
        if (k === 'model') info.model = v.replace(/_/g, ' ');
        else if (k === 'product') info.product = v;
        else if (k === 'transport_id') info.transportId = v;
      }
      devices.push(info);
    }
    return devices;
  }

  async props(serial) {
    const cmd = 'getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk';
    const { stdout } = await this.run(['-s', serial, 'shell', cmd], { timeoutMs: 12000 });
    const [manufacturer, model, release, sdk] = stdout.toString('utf8').split(/\r?\n/);
    return {
      manufacturer: (manufacturer || '').trim(),
      model: (model || '').trim(),
      release: (release || '').trim(),
      sdk: (sdk || '').trim(),
    };
  }

  async push(serial, local, remote) {
    await this.run(['-s', serial, 'push', local, remote], { timeoutMs: 120000 });
  }

  async forward(serial, localPort, remoteSpec) {
    await this.run(['-s', serial, 'forward', `tcp:${localPort}`, remoteSpec], { timeoutMs: 15000 });
  }

  async removeForward(serial, localPort) {
    try {
      await this.run(['-s', serial, 'forward', '--remove', `tcp:${localPort}`], { timeoutMs: 8000 });
    } catch (_) {}
  }

  async spawnShell(serial, cmd) {
    return spawn(this.bin, ['-s', serial, 'shell', cmd], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  async screencap(serial) {
    const { stdout } = await this.run(['-s', serial, 'exec-out', 'screencap', '-p'], { timeoutMs: 30000 });
    return stdout;
  }
}

module.exports = { Adb, runFile };
