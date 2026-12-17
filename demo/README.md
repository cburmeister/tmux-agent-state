# The demo video

The video is cut from one take of real Claude Code sessions. Recording and cutting are two
steps, so the look can change without running a model again.

| Step | Command | What it does |
|---|---|---|
| Capture | `node capture.mjs` | Starts an isolated tmux server with four Claude Code sessions, loaded with this plugin, and records what an attached client sees (asciinema) plus a beat file: when each scene starts, each key, each wait. About 90 seconds; four short Sonnet turns. |
| Video | `node video.mjs` | Replays the take in xterm.js inside Chromium, frame by frame, with title cards, captions, a cold open and a synthesized soundtrack. Writes `out/video/tmux-agent-state.mp4` and a 720p copy. About 8 minutes. |

`node video.mjs --only take-done,card` re-renders the clips whose names
contain one of the words, reuses the rest, and cuts again.

## What you need

- Node 22 or later, then `npm ci` and `npx playwright install chromium` in this folder
- tmux with `send-keys -K` (recorded with 3.8a), asciinema 3, ffmpeg
- a logged-in `claude`

The old status-bar gif (`record.sh`) still works and still feeds the README until the video
replaces it.

## What is real

- Every state change on a tab is this plugin's hook firing in a real Claude Code session. The
  capture waits on the pane option the hooks set (`@agent_state`), never on a timer.
- Every key is pressed as the attached client (`tmux send-keys -K`), so `prefix + a` runs the
  real binding. The keycap on screen shows the key that was pressed.
- The permission prompts are real: the sessions run with `--permission-mode default`.
- Waits on the model play fast, at a whole-number speed that a chip in the window bar shows.
  Everything else plays in real time.

The agents first run a script of known length (`reindex.sh`, `lint.sh`, `load-test.sh`, written
into the stage folder by `capture.mjs`), each allowed by `--allowedTools`. That sets the order:
jobs finishes, then web stops for a permission, and api is still working when the take reaches
it. Without them Sonnet finishes before the prompts are typed.

## How the take stays clean

- Claude Code runs from `/tmp/agent-state-demo` with `--setting-sources ''` and
  `--strict-mcp-config`: no personal settings, hooks, CLAUDE.md or MCP servers. Its banner shows
  the version, the model and the plan.
- The tmux server gets only `HOME`, `PATH`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR` and
  `CLAUDE_CONFIG_DIR` from your environment, a bare bash and its own config.
- Claude Code asks once per folder whether to trust it. The capture answers yes for the stage
  folders, off camera, before recording.

## Captions

A caption or callout says what the plugin does, never what this take happened to show, because
the video step does not check the take. Read the take before you publish: the capture fails
loudly if a state never arrives, but it cannot judge a model's answer.

## Files

- `capture.mjs`, `video.mjs`: this repo's take and its scenes, cards and text
- `reel/`: the engine, the same files as in
  [claude-account-failover](https://github.com/cburmeister/claude-account-failover/tree/main/demo/reel):
  `capture.mjs` (tmux, asciinema, beats), `take.mjs` (replay, time map, camera, captions),
  `cards.mjs`, `audio.mjs` (the soundtrack, synthesized, no samples), `cut.mjs` (cross-fades,
  mux), `build.mjs`, `render.mjs`
- `out/` (ignored): takes, clips and videos
