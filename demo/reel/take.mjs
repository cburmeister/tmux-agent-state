// Takes: a recorded asciinema cast replayed in xterm.js on the stage, cut into scenes by the
// capture's beats. The page holds one terminal for the whole take and replays output up to each
// frame's time, so the camera can push in on any part of the screen and the text stays sharp.
//
// Per scene the planner works out, from the beats:
//   - time: waits on the model (beats wait → waited) play fast, at a whole-number speed that a
//     chip in the window bar states; everything else plays in real time
//   - camera: a `focus` beat pushes in on a status-bar tab (or any text on the last row)
//   - captions: the scene's caption, replaced by its callout at the `callout` beat
//   - keys: each pressed key shows as a keycap chip
//   - sound cues: typing, key presses, real terminal bells (BEL in the output), the callout

import { readFileSync, writeFileSync } from 'node:fs';
import {
  H, MONO, SANS, W, asset, backdropHtml, baseCss, clamp01, ease, esc, openPage, renderClip, rise,
} from './render.mjs';

export function readCast(path) {
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
  const header = JSON.parse(lines[0]);
  const v3 = header.version >= 3;
  let t = 0;
  const events = [];
  for (const l of lines.slice(1)) {
    if (l.startsWith('#')) continue;
    const [time, code, data] = JSON.parse(l);
    t = v3 ? t + time : time;
    if (code === 'o') events.push([t, data]);
  }
  return { cols: v3 ? header.term.cols : header.width, rows: v3 ? header.term.rows : header.height, events };
}

/** Times of real terminal bells: BEL characters that do not end an escape sequence. */
export function bells(events) {
  const out = [];
  for (const [t, d] of events) {
    const clean = d.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b[P_^][\s\S]*?\x1b\\/g, '');
    if (clean.includes('\x07')) out.push(t);
  }
  return out;
}

/**
 * Replace text in the recorded output before it is drawn: for names and addresses that must not
 * be published. Each pair keeps the cell count the same, padding with spaces, so nothing that
 * the program laid out around it moves.
 */
export function redact(events, pairs) {
  if (!pairs?.length) return events;
  const subs = pairs.map(([from, to]) => {
    const pad = to.length < from.length ? to + ' '.repeat(from.length - to.length) : to.slice(0, from.length);
    return [from, pad];
  });
  return events.map(([t, d]) => [t, subs.reduce((s, [a, b]) => s.split(a).join(b), d)]);
}

function takeHtml({ theme, cols, rows, title, fontSize }) {
  const t = theme;
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${asset('@xterm/xterm/css/xterm.css')}">
<style>${baseCss(t)}
  #cam { position: absolute; inset: 0; transform-origin: 0 0; }
  #win { position: absolute; left: 50%; top: ${t.winTop ?? 34}px; transform: translateX(-50%); border-radius: 16px; overflow: hidden;
    background: ${t.term.background}; box-shadow: 0 40px 120px #000d, 0 0 0 1px #ffffff1c, 0 0 90px ${t.glow1}40; }
  .bar { position: relative; height: 46px; display: flex; align-items: center; gap: 9px; padding: 0 18px;
    background: #ffffff07; border-bottom: 1px solid #ffffff0f; font-family: ${SANS}; }
  .dot { width: 14px; height: 14px; border-radius: 50%; flex: none; }
  .title { position: absolute; left: 0; right: 0; text-align: center; color: ${t.faint}; font-size: 17px; font-weight: 500; pointer-events: none; }
  #badge { margin-left: auto; padding: 5px 14px; border-radius: 999px; background: ${t.accent}; color: ${t.bg};
    font-weight: 800; font-size: 18px; letter-spacing: .02em; opacity: 0; }
  #termwrap { padding: 16px 20px 18px; }
  .xterm .xterm-viewport { overflow: hidden !important; background: transparent !important; }
  #spot { position: absolute; border-radius: 9px; opacity: 0; pointer-events: none; }
  .band { position: absolute; left: 0; right: 0; display: flex; align-items: center; justify-content: center; }
  .pill { display: flex; align-items: center; gap: 20px; padding: 15px 30px; border-radius: 999px; max-width: ${W - 160}px;
    background: #15151fef; border: 1px solid #ffffff1f; box-shadow: 0 12px 40px #0009; font-size: 29px; color: ${t.text}; white-space: nowrap; }
  .pill .n { font-family: ${MONO}; font-size: 23px; color: ${t.accent}; letter-spacing: .04em; }
  .pill .h { font-weight: 700; }
  .pill .c { color: ${t.dim}; overflow: hidden; text-overflow: ellipsis; }
  .pill.ok { border-color: ${t.ok}66; background: ${t.okBg ?? '#0f2418f2'}; }
  .pill.ok .tick { display: inline-flex; width: 38px; height: 38px; border-radius: 50%; background: ${t.ok}; color: #06210f;
    align-items: center; justify-content: center; font-weight: 800; font-size: 24px; flex: none; }
  #key { position: absolute; padding: 12px 22px; border-radius: 14px; background: #f4f4f8; color: #15151f; font-family: ${SANS};
    font-weight: 700; font-size: 34px; letter-spacing: .02em; box-shadow: 0 6px 0 #9c9cab, 0 16px 40px #000a; opacity: 0; white-space: nowrap; }
  #note { position: absolute; padding: 8px 18px; border-radius: 999px; background: ${t.warn}; color: #1d1405; font-weight: 700;
    font-size: 20px; opacity: 0; white-space: nowrap; }
  #shade { position: absolute; inset: 0; background: linear-gradient(180deg, transparent 40%, ${t.bg}f2 88%); opacity: 0; }
  #word { position: absolute; left: 120px; bottom: 80px; font-size: 150px; font-weight: 800; letter-spacing: -.035em; line-height: 1;
    color: #fff; text-shadow: 0 10px 40px #000; opacity: 0; }
</style></head><body>${backdropHtml}
<div id="cam"><div id="win"><div class="bar">
  <span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span>
  <div class="title">${esc(title)}</div><div id="badge"></div></div>
  <div id="termwrap"><div id="term"></div></div></div><div id="spot"></div></div>
<div id="cap" class="band"><div class="pill"><span class="n"></span><span class="h"></span><span class="c"></span></div></div>
<div id="call" class="band"><div class="pill ok"><span class="tick">✓</span><span class="h"></span></div></div>
<div id="key"></div><div id="note"></div><div id="shade"></div><div id="word"></div>
<script src="${asset('@xterm/xterm/lib/xterm.js')}"></script>
<script src="${asset('@xterm/addon-unicode11/lib/addon-unicode11.js')}"></script>
<script>
const term = new Terminal({ cols: ${cols}, rows: ${rows}, fontFamily: ${JSON.stringify(t.termFont ?? MONO)}, fontSize: ${fontSize},
  lineHeight: ${t.lineHeight ?? 1.0}, theme: ${JSON.stringify(t.term)}, allowProposedApi: true, cursorBlink: false,
  cursorStyle: 'block', cursorInactiveStyle: 'block',
  scrollback: 0, customGlyphs: true, drawBoldTextInBrightColors: false, minimumContrastRatio: 1 });
const uni = new (Unicode11Addon.Unicode11Addon ?? Unicode11Addon)();
term.loadAddon(uni); term.unicode.activeVersion = '11';
term.open(document.getElementById('term'));
let events = [], idx = 0, cur = -1;
const write = (d) => new Promise((r) => term.write(d, r));
const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const $ = (id) => document.getElementById(id);
let base = null;
window.setup = async (ev, texts) => {
  events = ev;
  await raf();
  const s = term.element.querySelector('.xterm-screen').getBoundingClientRect();
  base = { x: s.left, y: s.top, cw: s.width / term.cols, ch: s.height / term.rows };
  const w = $('win').getBoundingClientRect();
  base.win = { x: w.left, y: w.top, w: w.width, h: w.height };
  for (const id of ['cap', 'call']) { $(id).style.top = w.bottom + 'px'; $(id).style.height = (${H} - w.bottom) + 'px'; }
  $('key').style.right = (${W} - w.right + 26) + 'px'; $('key').style.bottom = (${H} - w.bottom + 26) + 'px';
  $('note').style.left = (w.left + 22) + 'px'; $('note').style.top = (w.top + 62) + 'px';
  return base;
};
window.texts = (x) => {
  const cap = $('cap').firstElementChild.children;
  cap[0].textContent = x.n ?? ''; cap[1].textContent = x.title ?? ''; cap[2].textContent = x.caption ?? '';
  $('call').querySelector('.h').textContent = x.callout ?? '';
  $('note').textContent = x.note ?? '';
};
async function seekTerm(t) {
  if (t < cur) { term.reset(); idx = 0; }
  let buf = '';
  while (idx < events.length && events[idx][0] <= t) buf += events[idx++][1];
  cur = t;
  if (buf) await write(buf);
}
function lineText(y) { return term.buffer.active.getLine(term.buffer.active.viewportY + y)?.translateToString(false) ?? ''; }
/**
 * Where a label is on screen. On the status bar (the default row) the box widens to the whole
 * window tab; with row 'any' the screen is searched from the bottom up and the box runs to the
 * end of that line's text.
 */
function labelRect(label, row) {
  let y = row ?? term.rows - 1;
  let line = '';
  let i = -1;
  if (row === 'any') {
    for (y = term.rows - 1; y >= 0; y--) { line = lineText(y); i = line.indexOf(label); if (i >= 0) break; }
    if (i < 0) return { x: base.x, y: base.y + (term.rows - 1) * base.ch, w: term.cols * base.cw, h: base.ch, missing: true };
    const end = line.trimEnd().length;
    return { x: base.x + (i - 1) * base.cw, y: base.y + y * base.ch, w: (end - i + 2) * base.cw, h: base.ch };
  }
  line = lineText(y);
  i = line.indexOf(label);
  if (i < 0) return { x: base.x, y: base.y + y * base.ch, w: term.cols * base.cw, h: base.ch, missing: true };
  let end = i + label.length;
  const rest = line.slice(end);
  const m = rest.search(/ \\d+:|  {2,}|\\|/);
  end += m < 0 ? Math.min(rest.length, 3) : m;
  return { x: base.x + (i - 1) * base.cw, y: base.y + y * base.ch, w: (end - i + 1) * base.cw, h: base.ch };
}
window.find = (label, row) => labelRect(label, row);
window.frame = async (s) => {
  await seekTerm(s.t);
  for (const a of document.getAnimations()) { a.pause(); a.currentTime = (s.glowT ?? 0) * 1000; }
  let R = null;
  if (s.focus) R = labelRect(s.focus.label, s.focus.row);
  const cam = $('cam');
  if (s.cam && R && s.cam.a > 0) {
    const F = { x: R.x + R.w / 2, y: R.y + R.h / 2 };
    const sc = s.cam.s, a = s.cam.a;
    const px = F.x + (s.cam.tx - F.x) * a, py = F.y + (s.cam.ty - F.y) * a;
    cam.style.transform = 'translate(' + (px - F.x * sc) + 'px,' + (py - F.y * sc) + 'px) scale(' + sc + ')';
  } else cam.style.transform = 'none';
  const sp = $('spot');
  if (R && s.spot && s.spot.o > 0) {
    const p = 5;
    Object.assign(sp.style, { left: (R.x - p) + 'px', top: (R.y - p) + 'px', width: (R.w + 2 * p) + 'px', height: (R.h + 2 * p) + 'px',
      opacity: s.spot.o, border: '2px solid ' + s.spot.color, boxShadow: '0 0 18px ' + s.spot.color + ', inset 0 0 10px ' + s.spot.color + '55' });
  } else sp.style.opacity = 0;
  const band = (id, v) => { const el = $(id); el.style.opacity = v.o; el.style.transform = 'translateY(' + v.y + 'px)'; };
  band('cap', s.cap); band('call', s.call);
  $('badge').textContent = s.badge.text; $('badge').style.opacity = s.badge.o;
  const k = $('key'); k.textContent = s.key.text; k.style.opacity = s.key.o; k.style.transform = 'scale(' + s.key.s + ')';
  $('note').style.opacity = s.note.o;
  $('shade').style.opacity = s.shade ?? 0;
  const w = $('word'); w.textContent = s.word?.text ?? ''; w.style.opacity = s.word?.o ?? 0; w.style.transform = 'translateY(' + (s.word?.y ?? 0) + 'px)';
  await raf();
};
</script></body></html>`;
}

export class TakeRenderer {
  constructor(browser, { castPath, beatsPath, theme, title, fontSize = 24, workDir, redactions }) {
    this.browser = browser;
    this.cast = readCast(castPath);
    this.cast.events = redact(this.cast.events, redactions);
    this.beats = JSON.parse(readFileSync(beatsPath, 'utf8')).beats;
    this.bells = bells(this.cast.events);
    this.theme = theme;
    this.title = title;
    this.fontSize = fontSize;
    this.workDir = workDir;
  }

  async open() {
    const { cols, rows } = this.cast;
    this.page = await openPage(this.browser, takeHtml({ theme: this.theme, cols, rows, title: this.title, fontSize: this.fontSize }), this.workDir, 'take');
    this.base = await this.page.evaluate((ev) => window.setup(ev), this.cast.events);
    return this;
  }

  close() {
    return this.page?.close();
  }

  /** The beats of one scene: from its `scene:<id>` beat to the next scene or the end. */
  sceneBeats(id) {
    const i = this.beats.findIndex((b) => b.name === `scene:${id}`);
    if (i < 0) throw new Error(`no scene:${id} beat in the take`);
    let j = this.beats.findIndex((b, k) => k > i && (b.name.startsWith('scene:') || b.name === 'end'));
    if (j < 0) j = this.beats.length - 1;
    return { from: this.beats[i].t, to: this.beats[j].t, beats: this.beats.slice(i + 1, j) };
  }

  /**
   * Plan a scene: the time map and every cue, in scene video time.
   * scene: { id, focus?: { scale, hold, ty, color, row }, fast?: { min, target } , tail?: seconds }
   */
  plan(scene) {
    const { from, to: end, beats } = this.sceneBeats(scene.id);
    const to = Math.min(end, from + (scene.maxSeconds ?? 1e9));
    const fast = [];
    for (let i = 0; i < beats.length; i++) {
      if (beats[i].name !== 'wait') continue;
      const done = beats.slice(i + 1).find((b) => b.name === 'waited');
      if (!done) continue;
      const a = beats[i].t + 0.4;
      const b = done.t - 0.3;
      const len = b - a;
      if (len < 2.5) continue;
      const target = 1.6 + len * 0.1;
      const speed = Math.max(2, Math.round(len / target));
      fast.push({ a, b, speed });
    }
    const segs = [];
    let c = from;
    for (const r of fast.sort((x, y) => x.a - y.a)) {
      if (r.a > c) segs.push({ a: c, b: r.a, speed: 1 });
      segs.push({ a: Math.max(r.a, c), b: Math.min(r.b, to), speed: r.speed });
      c = r.b;
    }
    if (c < to) segs.push({ a: c, b: to, speed: 1 });
    let v = 0;
    for (const s of segs) {
      s.v0 = v;
      v += (s.b - s.a) / s.speed;
      s.v1 = v;
    }
    const duration = v;
    const toVideo = (t) => {
      const s = segs.find((x) => t >= x.a && t <= x.b) ?? (t < from ? segs[0] : segs[segs.length - 1]);
      return s.v0 + (Math.max(s.a, Math.min(s.b, t)) - s.a) / s.speed;
    };
    const toCast = (vt) => {
      const s = segs.find((x) => vt >= x.v0 && vt <= x.v1) ?? segs[segs.length - 1];
      return s.a + (Math.min(vt, s.v1) - s.v0) * s.speed;
    };
    const speedAt = (vt) => (segs.find((x) => vt >= x.v0 && vt < x.v1) ?? { speed: 1 }).speed;
    const at = (name, k = 0) => beats.filter((b) => b.name === name)[k];
    const callout = at('callout');
    const focus = beats.filter((b) => b.name === (scene.focus?.at ?? 'focus'));
    const sounds = [];
    for (const b of beats) {
      if (b.name === 'typing') sounds.push({ t: toVideo(b.t), type: 'typing', until: toVideo(b.until) });
      if (b.name === 'key' || b.name === 'enter') sounds.push({ t: toVideo(b.t), type: 'key' });
    }
    for (const t of this.bells) if (t >= from && t <= to) sounds.push({ t: toVideo(t), type: 'bell' });
    if (callout && scene.callout) sounds.push({ t: toVideo(callout.t) + 0.15, type: 'chime' });
    return {
      from, to, duration, toVideo, toCast, speedAt, fast, sounds,
      calloutAt: callout && scene.callout ? toVideo(callout.t) : null,
      focus: focus.map((b) => ({
        ...(scene.focus ?? {}), ...(b.panes ? scene.panesFocus ?? {} : {}),
        v: toVideo(b.t) + (scene.focus?.delay ?? 0), label: b.tab ?? b.label ?? scene.focus?.label, row: b.row ?? scene.focus?.row,
      })),
      keys: beats.filter((b) => b.name === 'key').map((b) => ({ v: toVideo(b.t), text: b.label })),
      notes: scene.note ? [{ v0: scene.note.from ? toVideo(at(scene.note.from)?.t ?? from) : 0, v1: scene.note.until ? toVideo(at(scene.note.until)?.t ?? to) : duration }] : [],
    };
  }

  stateAt(plan, v, { glowOffset = 0 } = {}) {
    const th = this.theme;
    const t = plan.toCast(v);
    // Camera: in over 0.8s, hold, out over 0.7s.
    let cam = null;
    let focus = null;
    let spot = null;
    for (const f of plan.focus) {
      const hold = f.hold ?? 3;
      const a = ease.inOut(clamp01((v - f.v) / 0.8)) * (1 - ease.inOut(clamp01((v - f.v - 0.8 - hold) / 0.7)));
      if (a <= 0) continue;
      const S = f.scale ?? 2.2;
      focus = { label: f.label, row: f.row };
      // Scale 1 is a spotlight without a camera move.
      cam = S === 1 ? null : { s: 1 + (S - 1) * a, a, tx: W * 0.5, ty: H * (f.ty ?? 0.55) };
      spot = { o: a * (f.spot === false ? 0 : 1), color: th[f.color] ?? f.color ?? th.accent };
    }
    const c0 = plan.calloutAt;
    const capIn = rise(v, 0.25, 0.5);
    const capOut = c0 != null ? rise(v, c0, 0.35) : 0;
    const callIn = c0 != null ? rise(v, c0 + 0.15, 0.45) : 0;
    let key = { text: '', o: 0, s: 1 };
    for (const k of plan.keys) {
      if (v < k.v || v > k.v + 1.6) continue;
      key = { text: k.text, o: rise(v, k.v, 0.12) * (1 - rise(v, k.v + 1.2, 0.3)), s: 0.86 + 0.14 * rise(v, k.v, 0.22) };
    }
    const sp = plan.speedAt(v);
    const n = plan.notes.find((x) => v >= x.v0 - 0.3 && v <= x.v1 + 0.3);
    return {
      t, glowT: glowOffset + v, focus, cam, spot,
      cap: { o: capIn * (1 - capOut), y: 22 * (1 - capIn) },
      call: { o: callIn, y: 22 * (1 - callIn) },
      badge: { text: `▶▶ ${sp}×`, o: sp > 1 ? 1 : 0 },
      key,
      note: { o: n ? rise(v, n.v0, 0.3) * (1 - rise(v, n.v1, 0.3)) : 0 },
    };
  }

  async renderScene(scene, out, { n } = {}) {
    const plan = this.plan(scene);
    await this.page.evaluate((x) => window.texts(x), { n, title: scene.title, caption: scene.caption, callout: scene.callout, note: scene.note?.text });
    await renderClip(this.page, plan.duration + (scene.tail ?? 0), (v) => this.page.evaluate((s) => window.frame(s), this.stateAt(plan, v)), out);
    writeFileSync(`${out}.events.json`, JSON.stringify(plan.sounds));
    return { plan, out };
  }

  /** The cast time of a scene's beat, for stills (the cold open). */
  beatTime(sceneId, name, k = 0) {
    const { beats } = this.sceneBeats(sceneId);
    const b = beats.filter((x) => x.name === name)[k];
    if (!b) throw new Error(`no ${name} beat in scene ${sceneId}`);
    return b;
  }

  /**
   * Cold open: each shot holds one moment of the take, pushed in on a label, under one word.
   * shots: [{ scene, beat, after?, label, scale, ty, color, word }]
   */
  async renderHook(shots, out, per = 1.35) {
    await this.page.evaluate((x) => window.texts(x), {});
    const resolved = shots.map((s) => {
      const b = this.beatTime(s.scene, s.beat ?? 'focus');
      return { ...s, t: b.t + (s.after ?? 1.2), label: s.label ?? b.tab ?? b.label, row: s.row ?? b.row };
    });
    const sounds = resolved.map((_, i) => ({ t: i * per + 0.08, type: 'impact' }));
    const th = this.theme;
    await renderClip(this.page, resolved.length * per, (v) => {
      const i = Math.min(resolved.length - 1, Math.floor(v / per));
      const s = resolved[i];
      const lv = v - i * per;
      const S = (s.scale ?? 2.2) * (1 + 0.07 * ease.out(clamp01(lv / per)));
      const wIn = rise(lv, 0.1, 0.4);
      return this.page.evaluate((st) => window.frame(st), {
        t: s.t, glowT: v, focus: { label: s.label, row: s.row }, cam: { s: S, a: 1, tx: W * 0.5, ty: H * (s.ty ?? 0.42) },
        spot: { o: s.spot === false ? 0 : 1, color: th[s.color] ?? s.color ?? th.accent },
        cap: { o: 0, y: 0 }, call: { o: 0, y: 0 }, badge: { text: '', o: 0 }, key: { text: '', o: 0, s: 1 }, note: { o: 0 },
        shade: 1, word: { text: s.word, o: wIn, y: 50 * (1 - wIn) },
      });
    }, out);
    writeFileSync(`${out}.events.json`, JSON.stringify(sounds));
    return out;
  }
}
