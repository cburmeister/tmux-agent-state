#!/usr/bin/env node
// Cuts the tmux-agent-state video from a take recorded by capture.mjs: a cold open, the intro,
// a title card and the take for each scene, an info card on the adapters, and the outro.
//
//   node video.mjs [take-dir] [out-dir] [--only take-done,card,...]   # default out/take, out/video
//
// --only re-renders the clips whose names contain one of the words and reuses the rest, then
// re-cuts. Captions and callouts say what the plugin does, never what one take happened to show.

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, cli } from './reel/build.mjs';

// Catppuccin Mocha, the palette of the take's status bar.
const theme = {
  bg: '#0e0e16', glow1: '#7c3aed', glow2: '#1d4ed8', grid: '#ffffff12',
  accent: '#cba6f7', text: '#cdd6f4', dim: '#a6adc8', faint: '#7f849c',
  ok: '#a6e3a1', warn: '#f9e2af', err: '#f38ba8', okBg: '#11261bf2',
  term: {
    background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc', selectionBackground: '#585b70',
    black: '#45475a', red: '#f38ba8', green: '#a6e3a1', yellow: '#f9e2af', blue: '#89b4fa', magenta: '#f5c2e7', cyan: '#94e2d5', white: '#bac2de',
    brightBlack: '#585b70', brightRed: '#f38ba8', brightGreen: '#a6e3a1', brightYellow: '#f9e2af', brightBlue: '#89b4fa',
    brightMagenta: '#f5c2e7', brightCyan: '#94e2d5', brightWhite: '#a6adc8',
  },
};

/** A window tab drawn large, as the status bar shows it. */
const tab = (label, glyph, color, whole = false) => `<div style="font-family:'JetBrains Mono',monospace;font-size:72px;font-weight:700;
  padding:26px 40px;border-radius:22px;background:#181825;border:1px solid #ffffff1a;box-shadow:0 30px 90px #000b, 0 0 70px ${color}33;
  color:${whole ? color : '#cdd6f4'};white-space:pre"> ${label}${glyph ? ` <span style="color:${color}">${glyph}</span>` : ''} </div>`;

const scenes = [
  {
    id: 'working', title: 'Working',
    caption: 'Three agents, three windows: ~ on each tab while its agent works',
    callout: 'The state comes from Claude Code’s own hooks, not from reading the screen',
    focus: { at: 'callout', label: '3:web', scale: 1.7, hold: 2.2, color: 'warn', ty: 0.55, delay: 0.3 },
    visual: tab('3:web', '~', theme.warn),
  },
  {
    id: 'done', title: 'Done',
    caption: 'A turn ends: ✓ on its tab, and the pane’s bell rings',
    callout: '✓ clears when you visit the window, like tmux’s own bell flag',
    focus: { scale: 2.3, hold: 3.4, color: 'ok', ty: 0.5 },
    visual: tab('4:jobs', '✓', theme.ok),
  },
  {
    id: 'blocked', title: 'Needs you',
    caption: 'A permission prompt turns the whole tab red',
    callout: '! fires on the actual permission prompt',
    focus: { scale: 2.3, hold: 3.6, color: 'err', ty: 0.5 },
    visual: tab('3:web', '!', theme.err, true),
  },
  {
    id: 'triage', title: 'prefix + a',
    caption: 'One key goes straight to whatever needs you',
    callout: 'Blocked first, then the one that has waited longest',
    visual: `<div style="display:flex;gap:18px;font-family:Inter;font-weight:700;font-size:74px;color:#15151f">
      <span style="padding:24px 36px;border-radius:22px;background:#f4f4f8;box-shadow:0 10px 0 #9c9cab,0 30px 80px #000a">⌃B</span>
      <span style="padding:24px 40px;border-radius:22px;background:#f4f4f8;box-shadow:0 10px 0 #9c9cab,0 30px 80px #000a">a</span></div>`,
  },
  {
    id: 'panes', title: 'Panes',
    caption: 'Two agents in one window: the tab shows the worst, a red border shows which pane',
    callout: 'The tab shows the worst state across the window’s panes',
    panesFocus: { scale: 1, hold: 4.2, color: 'err' },
    visual: tab('2:api', '!', theme.err, true),
  },
];

const ADAPTERS = [
  ['Claude Code', '~!✓'], ['Codex CLI', '  ✓'], ['Gemini CLI', '~!✓'], ['OpenCode', '~!✓'], ['pi', '~ ✓'],
  ['Qwen Code', '~!✓'], ['Copilot CLI', '~!✓'], ['goose', '~ ✓'], ['Amp', '~ ✓'],
];
const glyph = (g, c) => [` ${g === ' ' ? '·' : g}  `, g === ' ' ? theme.faint : c];

const config = {
  name: 'tmux-agent-state',
  theme,
  title: 'tmux',
  hook: [
    { scene: 'working', beat: 'callout', after: 0.2, label: '3:web', word: 'Working.', color: 'warn', scale: 2.0 },
    { scene: 'blocked', beat: 'focus', after: 1.4, word: 'Blocked.', color: 'err', scale: 2.4 },
    { scene: 'done', beat: 'focus', after: 1.4, word: 'Done.', color: 'ok', scale: 2.4 },
  ],
  intro: {
    title: 'tmux-agent-state',
    tagline: 'Agent state on your tmux window tabs',
    mark: `<div style="display:flex;gap:22px;padding:20px 34px;border-radius:28px;background:linear-gradient(135deg,#313244,#181825);
      border:1px solid #ffffff22;box-shadow:0 20px 60px #0009;font-family:'JetBrains Mono';font-size:54px;font-weight:700">
      <span style="color:${theme.warn}">~</span><span style="color:${theme.err}">!</span><span style="color:${theme.ok}">✓</span></div>`,
    chips: [`<b style="color:${theme.warn}">~</b>&nbsp; working`, `<b style="color:${theme.err}">!</b>&nbsp; blocked`, `<b style="color:${theme.ok}">✓</b>&nbsp; done`, 'prefix + a'],
  },
  scenes,
  info: [{
    heading: 'Nine adapters ship in the repo. Each maps its agent’s own events onto one script.',
    lines: ADAPTERS.map(([name, g]) => [[name.padEnd(14), theme.text], glyph(g[0], theme.warn), glyph(g[1], theme.err), glyph(g[2], theme.ok)]),
    takeaway: 'Bash and tmux only: no daemon, no poller, no screen scraping',
    width: 1100,
    seconds: 6.2,
  }],
  outro: {
    kicker: 'Install',
    commands: [
      "set -g @plugin 'cburmeister/tmux-agent-state'",
      'claude plugin marketplace add cburmeister/tmux-agent-state',
      'claude plugin install tmux-agent-state@cburmeister',
    ],
    url: 'github.com/cburmeister/tmux-agent-state',
    chips: ['Claude Code', 'Codex', 'Gemini CLI', 'OpenCode', 'pi', 'Qwen Code', 'Copilot CLI', 'goose', 'Amp'],
  },
};

const { takeDir, outDir, only } = cli();
const here = dirname(fileURLToPath(import.meta.url));
build(config, { takeDir: resolve(takeDir ?? join(here, 'out/take')), outDir: resolve(outDir ?? join(here, 'out/video')), only }).catch((e) => {
  console.error(e.stack ?? e.message);
  process.exit(1);
});
