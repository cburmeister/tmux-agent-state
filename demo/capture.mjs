#!/usr/bin/env node
// Records the take for the tmux-agent-state video: four real Claude Code sessions in an
// isolated tmux server, loaded with this plugin via --plugin-dir. Every state change on screen
// is a real hook firing, and every key is pressed as the attached client, so prefix + a runs
// the real binding. The driver waits on the pane option the hooks set (@agent_state), so the
// timing is whatever the model took; the video speeds the waits up and says so.
//
// Claude Code runs with --setting-sources '' and --strict-mcp-config: no personal settings,
// hooks, CLAUDE.md or MCP servers, and --permission-mode default so the Write and Bash calls
// really prompt. It uses your login. Costs four short Sonnet turns.
//
//   node capture.mjs [out-dir]        # default out/take

import { mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Take, cleanEnv, realClaude, sleep } from './reel/capture.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const out = resolve(process.argv[2] ?? join(here, 'out/take'));
const stage = '/tmp/agent-state-demo';
const COLS = 100;
const ROWS = 28;

// A small project for the agents to work on. Paths show in Claude Code's banner, so they are
// short and carry no user name.
function setStage() {
  rmSync(stage, { recursive: true, force: true });
  const f = (p, s, mode) => {
    mkdirSync(join(stage, p, '..'), { recursive: true });
    writeFileSync(join(stage, p), s);
    if (mode) chmodSync(join(stage, p), mode);
  };
  f('api/server.py', `from http.server import BaseHTTPRequestHandler, HTTPServer
import json

SESSIONS = {}

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"ok": True})
        token = self.headers.get("Authorization", "").removeprefix("Bearer ")
        user = SESSIONS.get(token)
        if not user:
            return self.reply(401, {"error": "unauthorized"})
        self.reply(200, {"user": user})

    def reply(self, code, body):
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())

if __name__ == "__main__":
    HTTPServer(("", 8080), Handler).serve_forever()
`);
  // The agents run these first. Their lengths set the order things happen in: jobs finishes,
  // then web stops for a permission, while api is still working when the take reaches it.
  f('api/run-tests.sh', `#!/bin/sh
echo "collecting..."; sleep 1
printf "test_health .... ok\\ntest_auth ...... ok\\ntest_reply ..... ok\\n"; sleep 1
echo "3 passed in 2.04s"
`, 0o755);
  f('api/load-test.sh', `#!/bin/sh
echo "load test: 200 rps for 45s against localhost:8080"
for i in 1 2 3 4 5 6 7 8 9; do sleep 5; echo "  \${i}0%  p50 12ms  p99 $((40 + i))ms"; done
echo "done: p50 12ms, p99 49ms, 0 errors"
`, 0o755);
  f('web/settings.tsx', `export function Settings() {\n  return <section><h1>Settings</h1></section>;\n}\n`);
  f('web/lint.sh', `#!/bin/sh
echo "linting 214 files"
for d in components hooks pages settings styles utils; do sleep 4.3; echo "  $d ... ok"; done
echo "0 errors, 2 warnings"
`, 0o755);
  f('jobs/reindex.py', `def run(batch):\n    docs = list(fetch_all())\n    for chunk in split(docs, batch):\n        index(chunk)\n`);
  f('jobs/reindex.sh', `#!/bin/sh
echo "reindex (dry run): 1,204,311 documents in 8 batches"
for i in 1 2 3 4 5 6 7 8; do sleep 2.2; echo "batch $i/8  ok  rss $((900 + i * 280)) MB"; done
echo "peak memory 3.14 GB of 4 GB"
`, 0o755);
}

const CONF = `
set -g base-index 1
set -g pane-base-index 1
set -g renumber-windows on
set -g status-interval 1
set -g status-justify left
set -g status-style 'bg=#181825,fg=#cdd6f4'
set -g status-left "#[fg=#a6e3a1,bold] #S #[fg=#45475a]| "
set -g status-right "#[fg=#6c7086] %H:%M "
setw -g window-status-style 'fg=#6c7086'
setw -g window-status-format ' #I:#W '
setw -g window-status-current-style 'fg=#89b4fa,bold'
setw -g window-status-current-format ' #I:#W '
set -g window-status-bell-style none
set -g pane-border-style 'fg=#313244'
set -g pane-active-border-style 'fg=#585b70'
set -g pane-border-lines heavy
set -g bell-action any
set -g visual-bell off
set -g escape-time 0
set -g focus-events on
set -as terminal-features ',xterm-256color:RGB'
`;

async function main() {
  setStage();
  const claude = realClaude();
  const take = new Take({
    cols: COLS, rows: ROWS, conf: CONF,
    env: cleanEnv({ PS1: '\\[\\e[1;38;2;137;180;250m\\]\\W\\[\\e[0m\\] \\$ ', BASH_SILENCE_DEPRECATION_WARNING: '1' }),
  });
  const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const cc = (allow) => `exec ${q(claude)} --plugin-dir ${q(repo)} --setting-sources '' --strict-mcp-config --permission-mode default --model sonnet` +
    (allow ? ` --allowedTools ${q(`Bash(${allow}:*)`)}` : '');
  const shell = 'exec bash --noprofile --norc -i';
  process.on('exit', () => take.kill());

  take.start('work', 'shell', `cd ${stage} && ${shell}`);
  const api = take.window('api', cc('./load-test.sh'), { cwd: `${stage}/api` });
  const tests = take.split(api, cc(), { cwd: `${stage}/api` });
  const web = take.window('web', cc('./lint.sh'), { cwd: `${stage}/web` });
  const jobs = take.window('jobs', cc('./reindex.sh'), { cwd: `${stage}/jobs` });
  take.tmux('setw', '-t', 'work:api', 'pane-border-status', 'top');
  take.tmux('setw', '-t', 'work:api', 'pane-border-format', ' #{?#{==:#{pane_index},1},api,tests} ');
  // The plugin's real setup, as tpack or TPM would run it: marker, ack hook, prefix + a.
  const { execFileSync } = await import('node:child_process');
  execFileSync(join(repo, 'agent-state.tmux'), { env: { ...take.env, TMUX: take.tmuxEnv() } });

  // Each session reports idle from its SessionStart hook. A folder Claude Code has not seen
  // asks to be trusted first: accept it, off camera.
  const answered = new Set();
  for (const p of [api, tests, web, jobs]) {
    await take.until(async () => {
      if (!answered.has(p) && (await take.trustIfAsked(p))) {
        answered.add(p);
        await sleep(1500);
      }
      return take.option(p, '@agent_state') === 'idle';
    }, `${p} to start (is claude logged in?)\n${take.screen(p)}`, 120);
  }
  take.tmux('select-window', '-t', 'work:shell');
  take.tmux('send-keys', '-t', 'work:shell', 'clear', 'Enter');
  await sleep(800);

  const state = (p) => take.option(p, '@agent_state');
  const waitState = (p, s, secs = 180) => take.until(() => state(p) === s, `${p} to be ${s} (it is ${state(p) || 'unset'})`, secs);

  await take.record(join(out, 'take.cast'));

  // ── 1. three agents get work ─────────────────────────────────────────────
  take.beat('scene:working');
  await sleep(1200);
  await take.key(['C-b', '4'], '⌃B 4');
  await sleep(600);
  await take.type(jobs, 'Run ./reindex.sh --dry-run, then tell me the peak memory in one line.', { cps: 34 });
  await sleep(700);
  await take.key(['C-b', '3'], '⌃B 3');
  await sleep(600);
  await take.type(web, 'Run ./lint.sh, then write plan.md: a three-line plan for a dark mode toggle.', { cps: 34 });
  await sleep(700);
  await take.key(['C-b', '2'], '⌃B 2');
  await sleep(600);
  await take.type(api, 'Run ./load-test.sh and give me the p99 latency in one line.', { cps: 34 });
  await sleep(700);
  await take.key(['C-b', '1'], '⌃B 1');
  await sleep(500);
  await take.type('work:shell', 'ls', { cps: 12 });
  await take.until(() => [jobs, web, api].every((p) => state(p) === 'working'), 'all three agents to be working', 30);
  take.beat('callout');
  await sleep(3000);

  // ── 2. one finishes ──────────────────────────────────────────────────────
  take.beat('scene:done');
  await sleep(600);
  take.beat('wait');
  await waitState(jobs, 'done');
  take.beat('waited');
  take.beat('focus', { tab: '4:jobs' });
  await sleep(1200);
  take.beat('callout');
  await sleep(3000);

  // ── 3. one needs you ─────────────────────────────────────────────────────
  take.beat('scene:blocked');
  await sleep(600);
  take.beat('wait');
  await waitState(web, 'blocked');
  take.beat('waited');
  take.beat('focus', { tab: '3:web' });
  await sleep(1200);
  take.beat('callout');
  await sleep(3000);

  // ── 4. prefix + a goes to it ─────────────────────────────────────────────
  take.beat('scene:triage');
  await sleep(1000);
  const where = () => take.tmux('display', '-p', '-c', take.client, '#{window_name}');
  await take.key(['C-b', 'a'], '⌃B a');
  await take.until(() => where() === 'web', 'prefix + a to land on web', 10);
  take.beat('landed', { on: 'web' });
  await sleep(3000);
  await take.key(['Enter'], '⏎  yes');
  await waitState(web, 'working', 30);
  await sleep(1800);
  // Nothing is blocked now: the next press goes to the finished agent that has waited longest.
  await take.key(['C-b', 'a'], '⌃B a');
  await take.until(() => where() !== 'web', 'prefix + a to move on', 10);
  take.beat('landed', { on: where() });
  await sleep(600);
  take.beat('callout');
  await sleep(3200);

  // ── 5. two agents in one window ──────────────────────────────────────────
  take.beat('scene:panes');
  await sleep(600);
  await take.key(['C-b', '2'], '⌃B 2');
  await sleep(1200);
  if (state(api) !== 'working') {
    // The load test has finished already: give the left agent something to do.
    await take.type(api, 'Read server.py and suggest one improvement, in two sentences.', { cps: 34 });
    await sleep(500);
  }
  await take.key(['C-b', 'Right'], '⌃B →');
  await sleep(600);
  await take.type(tests, 'Run ./run-tests.sh and give me the result in one line.', { cps: 34 });
  await sleep(500);
  // Back to the left pane: tmux draws the pane you are in with pane-active-border-style, so
  // the blocked pane's own border colour shows once you have moved off it.
  await take.key(['C-b', 'Left'], '⌃B ←');
  take.beat('wait');
  await waitState(tests, 'blocked');
  take.beat('waited');
  take.beat('focus', { tab: '2:api', panes: true });
  await sleep(1200);
  take.beat('callout');
  await sleep(3400);
  await take.key(['C-b', 'Right'], '⌃B →');
  await sleep(600);
  await take.key(['Enter'], '⏎  yes');
  take.beat('wait');
  await waitState(tests, 'done', 120);
  take.beat('waited');
  await sleep(2500);
  await take.key(['C-b', '1'], '⌃B 1');
  await sleep(2000);
  await take.stop(join(out, 'take.beats.json'));
  console.log(`wrote ${join(out, 'take.cast')}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
