#!/usr/bin/env bash
# tmux-agent-state, Claude Code adapter: hooks/hooks.json calls this with one word, and it hands
# the word to scripts/agent-state.sh. In a tmux pane it does nothing else.
#
# A Claude Code session sent to the background (for example with ← on an empty prompt) goes on in
# a job process outside tmux, while its pane keeps showing it. The job's hooks have no TMUX_PANE,
# so without this their events land nowhere, and the tab keeps whatever state it had when the
# session moved. Claude Code keeps the link in the viewing process's session file,
# <config>/sessions/<pid>.json: "parkedJobId" starts the job's session id, and "tmux" ends in
# the pane id. Those files are Claude Code internals, not an interface, so anything unexpected
# means no pane, as before. That is why this lives in the Claude Code adapter: agent-state.sh
# stays the same for every agent.
#
# The link is to the session sent from that pane. Claude Code does not update it when the pane
# goes on to show another session, so the tab then follows the first one (a README limit).
# Hooks do not see CLAUDE_CODE_SESSION_KIND, which the job process itself has: do not guard on
# it. The lookup makes no tmux calls: a few small file reads, and only when there is no pane.
#
# A turn can end while a background task it started still runs: a shell started with
# run_in_background, a background subagent. Claude Code fires Stop then, as for any turn, and
# starts the next turn by itself when the task finishes. Stop's JSON lists those tasks in
# "background_tasks". A Stop that lists a running subagent hands on `working`, not `done`: a
# subagent is the agent's own work and it ends, so the tab must not go blank when you visit it.
# The next turn's Stop, with no subagent left, is the real `done`. A running shell does not
# count. It can be a dev server that never ends, and then every turn ends at `working`: no ✓, no
# bell, no jump, while the agent waits for you. Of the two errors, a `done` that goes blank while
# a shell still works costs less: the turn that the shell's end starts rings again. A subagent you
# stop by hand fires no event, so the tab stays at `working` until a turn ends with no subagent
# running (a README limit).
#
# Like agent-state.sh: always exits 0 and prints nothing.
case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
core=$here/../scripts/agent-state.sh
[ -x "$core" ] || exit 0

# The hook's JSON, read once and only where it decides something: with no pane, or at the end of
# a turn. Every other event (each tool call) never reads it. Run by hand, there is none to read.
input=''
if [ -z "${TMUX_PANE:-}" ] || [ "${1:-}" = 'done' ]; then
  [ -t 0 ] || IFS= read -r -d '' -t 1 input   # read stops at EOF and returns non-zero there
fi

bg_pane() {   # print the pane that shows this background session, or nothing
  local sid f body job pane
  local re_sid='"session_id"[[:space:]]*:[[:space:]]*"([A-Za-z0-9-]+)"'
  local re_job='"parkedJobId"[[:space:]]*:[[:space:]]*"([A-Za-z0-9-]+)"'
  local re_tmux='"tmux"[[:space:]]*:[[:space:]]*"[^"]*(%[0-9]+)"'
  local re_pid='"pid"[[:space:]]*:[[:space:]]*([0-9]+)'
  [[ $input =~ $re_sid ]] || return 0
  sid=${BASH_REMATCH[1]}
  for f in "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/sessions/*.json; do
    [ -f "$f" ] || continue
    body=$(cat "$f" 2>/dev/null)
    [[ $body =~ $re_job ]] || continue
    job=${BASH_REMATCH[1]}
    case "$sid" in "$job"*) ;; *) continue ;; esac
    [[ $body =~ $re_tmux ]] || continue
    pane=${BASH_REMATCH[1]}
    [[ $body =~ $re_pid ]] || continue
    kill -0 "${BASH_REMATCH[1]}" 2>/dev/null || continue   # the viewer has gone: its pane may show something else now
    printf '%s' "$pane"; return 0
  done
  return 0
}

subagent_running() {   # does the hook's JSON list a background subagent that still runs?
  # One match on the JSON as it came: a substitution over it costs seconds in bash 3.2 when the
  # reply is long. The pattern steps over whole JSON strings, escapes included, so a `]`, a brace
  # or a "type" inside a command is not ours, and it stops at the array's own `]`. It looks for
  # one task object whose "type" is "subagent" and whose "status" is "running", in either order.
  local str='"([^"\\]|\\.)*"' sp='[[:space:]]*'
  local in='([^]{}"]|'$str')*'   # inside one task object, which holds no object of its own
  local sub='"type"'$sp':'$sp'"subagent"' run='"status"'$sp':'$sp'"running"'
  local re='"background_tasks"'$sp':'$sp'\[([^]"]|'$str')*\{'$in'('$sub$in$run'|'$run$in$sub')'
  [[ $input =~ $re ]]
}

if [ -z "${TMUX_PANE:-}" ]; then
  pane=$(bg_pane)
  [ -n "$pane" ] && export TMUX_PANE="$pane"
fi
[ "${1:-}" = 'done' ] && subagent_running && set -- working
exec "$core" "$@"
