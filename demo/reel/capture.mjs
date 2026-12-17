// Capture: drive real programs in an isolated tmux server and record what a viewer sees.
//
// A take is an asciinema cast of `tmux attach` plus a beat file: named moments in cast time
// that the video cuts on (scene starts, callouts, key presses, typing). The driver waits on
// real state (a pane option a hook set, text on screen), never on fixed sleeps, so a take
// shows what the programs really did. Rendering is a separate step, so the look can change
// without running anything again.

import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The real Claude Code binary: claude-account's stand-in knows it; otherwise the first `claude` on PATH. */
export function realClaude() {
  try {
    return execFileSync('claude-account', ['real'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return execFileSync('sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).trim();
  }
}

/** Environment for the tmux server: only what the programs need, nothing from the caller's session. */
export function cleanEnv(extra = {}) {
  const keep = ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'CLAUDE_CONFIG_DIR'];
  const env = { TERM: 'xterm-256color', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', COLORTERM: 'truecolor' };
  for (const k of keep) if (process.env[k]) env[k] = process.env[k];
  return { ...env, ...extra };
}

export class Take {
  /**
   * @param {object} o
   * @param {number} o.cols  terminal width the viewer sees
   * @param {number} o.rows  terminal height the viewer sees
   * @param {string} o.conf  tmux config text
   * @param {object} o.env   tmux server environment (cleanEnv())
   */
  constructor({ cols, rows, conf, env }) {
    this.cols = cols;
    this.rows = rows;
    this.env = env;
    this.socket = `reel-${process.pid}`;
    this.dir = mkdtempSync(join(tmpdir(), 'reel-'));
    this.confPath = join(this.dir, 'tmux.conf');
    writeFileSync(this.confPath, conf);
    this.beats = [];
    this.t0 = null;
  }

  tmux(...args) {
    return execFileSync('tmux', ['-L', this.socket, ...args], { encoding: 'utf8', env: this.env, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
  }

  tryTmux(...args) {
    try {
      return this.tmux(...args);
    } catch {
      return '';
    }
  }

  /**
   * Claude Code asks once per folder whether to trust it, and the default answer is "No, exit".
   * Answer yes for the stage folder (off camera, before recording). True once it is answered.
   */
  async trustIfAsked(pane) {
    if (!/trust this folder/i.test(this.screen(pane))) return false;
    // Keys sent while the menu is still drawing are lost, so move to "Yes" and look before
    // pressing Enter: an Enter on the default exits Claude Code.
    await this.until(async () => {
      if (/❯ Yes, I trust/.test(this.screen(pane))) return true;
      this.tmux('send-keys', '-t', pane, 'Down');
      await sleep(700);
      return /❯ Yes, I trust/.test(this.screen(pane));
    }, `the trust prompt in ${pane} to select Yes`, 20);
    this.tmux('send-keys', '-t', pane, 'Enter');
    return true;
  }

  /** The `TMUX` value a script needs to talk to this server as if it ran inside it. */
  tmuxEnv() {
    return `${this.tmux('display', '-p', '#{socket_path}')},0,0`;
  }

  start(session, firstWindow, command) {
    const args = ['-f', this.confPath, 'new-session', '-d', '-s', session, '-x', String(this.cols), '-y', String(this.rows), '-n', firstWindow];
    if (command) args.push(command);
    this.tmux(...args);
    this.session = session;
  }

  window(name, command, { cwd } = {}) {
    const args = ['new-window', '-d', '-t', `${this.session}:`, '-n', name, '-P', '-F', '#{pane_id}'];
    if (cwd) args.push('-c', cwd);
    if (command) args.push(command);
    return this.tmux(...args);
  }

  split(target, command, { cwd, horizontal = true, percent = 50 } = {}) {
    const args = ['split-window', '-d', horizontal ? '-h' : '-v', '-l', `${percent}%`, '-t', target, '-P', '-F', '#{pane_id}'];
    if (cwd) args.push('-c', cwd);
    if (command) args.push(command);
    return this.tmux(...args);
  }

  pane(target) {
    return this.tmux('display', '-p', '-t', target, '#{pane_id}');
  }

  screen(pane) {
    return this.tryTmux('capture-pane', '-p', '-t', pane);
  }

  option(pane, name) {
    return this.tryTmux('show', '-pv', '-t', pane, name);
  }

  /** Poll until fn() is truthy. Fails the take with `what` if it never is. */
  async until(fn, what, seconds = 180) {
    const end = Date.now() + seconds * 1000;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) throw new Error(`take: gave up waiting for ${what}`);
      await sleep(250);
    }
  }

  waitText(pane, re, seconds) {
    return this.until(() => re.test(this.screen(pane)), `${re} in ${pane}`, seconds);
  }

  /** Start recording what an attached client sees. Beats are timed from here. */
  async record(castPath) {
    mkdirSync(dirname(castPath), { recursive: true });
    this.castPath = castPath;
    this.rec = spawn(
      'asciinema',
      ['rec', '-q', '--headless', '--overwrite', '--window-size', `${this.cols}x${this.rows}`, '--idle-time-limit', '1000',
        '--command', `tmux -L ${this.socket} attach -t ${this.session}`, castPath],
      { env: this.env, stdio: 'ignore' },
    );
    this.t0 = performance.now();
    await this.until(() => this.tryTmux('list-clients', '-F', '#{client_name}'), 'the recording client to attach', 20);
    this.client = this.tmux('list-clients', '-F', '#{client_name}').split('\n')[0];
    await sleep(600);
  }

  now() {
    return (performance.now() - this.t0) / 1000;
  }

  beat(name, data = {}) {
    const b = { name, t: this.now(), ...data };
    this.beats.push(b);
    console.log(`  ${b.t.toFixed(1).padStart(6)}s  ${name}`);
    return b;
  }

  /** Press keys as the attached client, so key bindings run for real. `label` shows on screen. */
  async key(keys, label) {
    this.beat('key', { label: label ?? keys.join(' ') });
    for (const k of keys) {
      this.tmux('send-keys', '-K', '-c', this.client, k);
      await sleep(90);
    }
  }

  /** Type text into a pane at a person's pace, then (by default) press Enter. */
  async type(pane, text, { enter = true, cps = 30, pauseBeforeEnter = 600 } = {}) {
    const start = this.now();
    let seed = text.length;
    const jitter = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (const ch of text) {
      this.tmux('send-keys', '-t', pane, '-l', ch);
      await sleep(1000 / cps * (0.6 + 0.8 * jitter()) + (ch === ' ' ? 25 : 0));
    }
    this.beats.push({ name: 'typing', t: start, until: this.now() });
    if (enter) {
      await sleep(pauseBeforeEnter);
      this.tmux('send-keys', '-t', pane, 'Enter');
      this.beat('enter');
    }
  }

  async stop(beatsPath) {
    this.beat('end');
    await sleep(400);
    this.tryTmux('kill-server');
    await new Promise((r) => (this.rec.exitCode !== null ? r() : this.rec.on('exit', r)));
    writeFileSync(beatsPath, JSON.stringify({ cols: this.cols, rows: this.rows, beats: this.beats }, null, 2));
  }

  kill() {
    this.tryTmux('kill-server');
    this.rec?.kill();
  }
}
