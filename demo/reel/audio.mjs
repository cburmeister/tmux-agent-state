// The soundtrack, synthesized: a quiet music bed and sound effects at the moments the clips ask
// for. No samples, no licensed music, and seeded noise, so a rebuild sounds the same.
//
// Clips list their moments in `<clip>.events.json` ([{ t, type, until? }]); cut.mjs shifts
// them to where each clip lands and calls soundtrack(). Types: whoosh, impact, chime, pop, tick,
// typing, key, bell.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const SR = 44100;

export const readEvents = (clip) => (existsSync(`${clip}.events.json`) ? JSON.parse(readFileSync(`${clip}.events.json`, 'utf8')) : []);

function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}
const hz = (n) => 440 * 2 ** ((n - 69) / 12);

function bus(seconds) {
  const n = Math.ceil(seconds * SR);
  return { L: new Float32Array(n), R: new Float32Array(n), n };
}
function put(b, i, v, pan = 0) {
  if (i < 0 || i >= b.n) return;
  const a = ((pan + 1) * Math.PI) / 4;
  b.L[i] += v * Math.cos(a);
  b.R[i] += v * Math.sin(a);
}
function lowpass(arr, cutoff) {
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / SR);
  let y = 0;
  for (let i = 0; i < arr.length; i++) arr[i] = y += a * (arr[i] - y);
}

// ── music ────────────────────────────────────────────────────────────────────────────────
// 92 BPM. Dm9, B♭maj7, Fmaj7, C6: unhurried, a little bright.
const BPM = 92;
const BEAT = 60 / BPM;
const BAR = 4 * BEAT;
const CHORDS = [
  { bass: 38, pad: [62, 65, 69, 76], arp: [74, 77, 81, 76] },
  { bass: 34, pad: [58, 62, 65, 69], arp: [70, 74, 77, 74] },
  { bass: 41, pad: [60, 65, 69, 76], arp: [72, 77, 81, 77] },
  { bass: 36, pad: [60, 64, 67, 69], arp: [72, 76, 79, 76] },
];

function music(b, seconds, { drumsAt = 0, level = 1 } = {}) {
  const rand = rng(11);
  const bars = Math.ceil(seconds / BAR) + 1;
  const pad = bus(seconds);
  for (let k = 0; k < bars; k++) {
    const ch = CHORDS[k % CHORDS.length];
    const t0 = k * BAR;
    for (let i = Math.floor(t0 * SR); i < Math.min(pad.n, (t0 + BAR + 1) * SR); i++) {
      const t = i / SR - t0;
      const env = Math.min(1, t / 0.8) * (t > BAR ? Math.max(0, 1 - (t - BAR)) : 1);
      let l = 0;
      let r = 0;
      for (const note of ch.pad) {
        const f = hz(note);
        const ph = 2 * Math.PI * f * (i / SR);
        // A soft saw from four partials, detuned left and right.
        const tone = (d) => Math.sin(ph * d) + 0.45 * Math.sin(2 * ph * d) + 0.2 * Math.sin(3 * ph * d) + 0.1 * Math.sin(4 * ph * d);
        l += tone(0.996);
        r += tone(1.004);
      }
      const trem = 1 + 0.06 * Math.sin(2 * Math.PI * 0.25 * (i / SR));
      pad.L[i] += 0.016 * env * l * trem;
      pad.R[i] += 0.016 * env * r * trem;
    }
  }
  lowpass(pad.L, 1100);
  lowpass(pad.R, 1100);
  for (let i = 0; i < b.n; i++) {
    b.L[i] += pad.L[i] * level;
    b.R[i] += pad.R[i] * level;
  }
  // Plucked arpeggio in eighths, with a dotted-eighth echo on the other side.
  const eighth = BEAT / 2;
  for (let e = 0; e * eighth < seconds; e++) {
    const ch = CHORDS[Math.floor((e * eighth) / BAR) % CHORDS.length];
    const f = hz(ch.arp[e % 4] + (e % 8 === 7 ? 12 : 0));
    const fadeIn = Math.min(1, (e * eighth) / (2 * BAR));
    for (const [delay, gain, pan] of [[0, 1, e % 2 ? 0.3 : -0.3], [0.75 * BEAT, 0.35, e % 2 ? -0.5 : 0.5]]) {
      const start = Math.floor((e * eighth + delay) * SR);
      for (let j = 0; j < 0.45 * SR; j++) {
        const t = j / SR;
        const v = 0.03 * gain * fadeIn * Math.exp(-t / 0.13) * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t / 0.04));
        put(b, start + j, v * level, pan);
      }
    }
  }
  // Sub bass on 1 and 3; drums from drumsAt: kick on 1 and 3, a rim on 2 and 4, hats on eighths.
  for (let beat = 0; beat * BEAT < seconds; beat++) {
    const t0 = beat * BEAT;
    const ch = CHORDS[Math.floor(t0 / BAR) % CHORDS.length];
    const start = Math.floor(t0 * SR);
    if (beat % 2 === 0) {
      const f = hz(ch.bass);
      for (let j = 0; j < 2 * BEAT * SR; j++) {
        const t = j / SR;
        put(b, start + j, 0.075 * level * Math.min(1, t / 0.02) * Math.exp(-t / 0.7) * (Math.sin(2 * Math.PI * f * t) + 0.15 * Math.sin(4 * Math.PI * f * t)));
      }
    }
    if (t0 < drumsAt || t0 > seconds - 2) continue;
    if (beat % 2 === 0) {
      let ph = 0;
      for (let j = 0; j < 0.32 * SR; j++) {
        const t = j / SR;
        ph += (2 * Math.PI * (48 + 80 * Math.exp(-t / 0.035))) / SR;
        put(b, start + j, 0.16 * level * Math.exp(-t / 0.13) * Math.sin(ph));
      }
    } else {
      let prev = 0;
      for (let j = 0; j < 0.08 * SR; j++) {
        const t = j / SR;
        const n = rand() * 2 - 1;
        const bp = n - prev;
        prev = n * 0.6;
        put(b, start + j, 0.035 * level * Math.exp(-t / 0.025) * (bp + 0.6 * Math.sin(2 * Math.PI * 820 * t)), 0.1);
      }
    }
    for (const off of [0, BEAT / 2]) {
      const h = Math.floor((t0 + off) * SR);
      let prev = 0;
      const g = off ? 0.016 : 0.009;
      for (let j = 0; j < 0.045 * SR; j++) {
        const n = rand() * 2 - 1;
        const hp = n - prev;
        prev = n;
        put(b, h + j, g * level * Math.exp(-j / SR / 0.012) * hp, 0.25);
      }
    }
  }
}

// ── effects ──────────────────────────────────────────────────────────────────────────────

function whoosh(b, t0, rand, dur = 0.55, gain = 0.15) {
  let low = 0;
  let band = 0;
  const s = Math.floor(t0 * SR);
  for (let j = 0; j < dur * SR; j++) {
    const x = j / (dur * SR);
    const f = 2 * Math.sin((Math.PI * (300 * (4000 / 300) ** x)) / SR);
    const n = rand() * 2 - 1;
    low += f * band;
    band += f * (n - low - 0.7 * band);
    put(b, s + j, gain * Math.sin(Math.PI * x) ** 2 * band, (x - 0.5) * 0.9);
  }
}
function impact(b, t0, rand, gain = 0.38) {
  const s = Math.floor(t0 * SR);
  let ph = 0;
  for (let j = 0; j < 0.8 * SR; j++) {
    const t = j / SR;
    ph += (2 * Math.PI * (38 + 95 * Math.exp(-t / 0.05))) / SR;
    put(b, s + j, gain * (Math.exp(-t / 0.28) * Math.sin(ph) + (rand() * 2 - 1) * Math.exp(-t / 0.018) * 0.35));
  }
}
function chime(b, t0, gain = 0.08) {
  const s = Math.floor(t0 * SR);
  for (const [note, delay, pan] of [[86, 0, -0.25], [93, 0.08, 0.25]]) {
    const f = hz(note);
    const o = s + Math.floor(delay * SR);
    for (let j = 0; j < 1.3 * SR; j++) {
      const t = j / SR;
      put(b, o + j, gain * Math.min(1, t / 0.003) * Math.exp(-t / 0.38) * (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(2 * Math.PI * f * 2.76 * t)), pan);
    }
  }
}
/** The terminal bell, made pleasant: one bright, short bell tone. */
function bell(b, t0, gain = 0.085) {
  const s = Math.floor(t0 * SR);
  const f = hz(91);
  for (let j = 0; j < 1.1 * SR; j++) {
    const t = j / SR;
    const v = Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 2.0 * t) * Math.exp(-t / 0.08) + 0.2 * Math.sin(2 * Math.PI * f * 3.01 * t) * Math.exp(-t / 0.05);
    put(b, s + j, gain * Math.min(1, t / 0.002) * Math.exp(-t / 0.3) * v, 0.15);
  }
}
function pop(b, t0, gain = 0.065) {
  const s = Math.floor(t0 * SR);
  let ph = 0;
  for (let j = 0; j < 0.09 * SR; j++) {
    const t = j / SR;
    ph += (2 * Math.PI * (650 + 950 * (t / 0.09))) / SR;
    put(b, s + j, gain * Math.sin((Math.PI * t) / 0.09) * Math.sin(ph));
  }
}
function tick(b, t0, gain = 0.045) {
  const s = Math.floor(t0 * SR);
  for (let j = 0; j < 0.03 * SR; j++) {
    const t = j / SR;
    put(b, s + j, gain * Math.exp(-t / 0.006) * Math.sin(2 * Math.PI * 1900 * t), 0.15);
  }
}
/** One key: a short click with a little body, so a key press reads as a key, not a tick. */
function key(b, t0, rand, gain = 0.09) {
  const s = Math.floor(t0 * SR);
  let prev = 0;
  for (let j = 0; j < 0.05 * SR; j++) {
    const t = j / SR;
    const n = rand() * 2 - 1;
    const hp = n - prev;
    prev = n;
    put(b, s + j, gain * (Math.exp(-t / 0.004) * hp + 0.5 * Math.exp(-t / 0.018) * Math.sin(2 * Math.PI * 180 * t)), 0.05);
  }
}
function typing(b, t0, t1, rand, gain = 0.05) {
  for (let t = t0; t < t1; t += 0.04 + rand() * 0.05) {
    const s = Math.floor(t * SR);
    const g = gain * (0.55 + 0.45 * rand());
    const pan = (rand() - 0.5) * 0.3;
    let prev = 0;
    for (let j = 0; j < 0.014 * SR; j++) {
      const n = rand() * 2 - 1;
      const hp = n - prev;
      prev = n;
      put(b, s + j, g * Math.exp(-j / SR / 0.0035) * hp, pan);
    }
  }
}

/** Render the soundtrack for `video` and write `out` with it. */
export function soundtrack({ video, out, duration, events, wav, drumsAt = 0, musicLevel = 1 }) {
  const b = bus(duration);
  music(b, duration, { drumsAt, level: musicLevel });
  const rand = rng(42);
  for (const e of events) {
    if (!(e.t >= 0 && e.t < duration)) continue;
    if (e.type === 'whoosh') whoosh(b, e.t, rand);
    else if (e.type === 'impact') impact(b, e.t, rand);
    else if (e.type === 'chime') chime(b, e.t);
    else if (e.type === 'bell') bell(b, e.t);
    else if (e.type === 'pop') pop(b, e.t);
    else if (e.type === 'tick') tick(b, e.t);
    else if (e.type === 'key') key(b, e.t, rand);
    else if (e.type === 'typing') typing(b, e.t, Math.min(e.until ?? e.t + 1, duration), rand);
  }
  let peak = 0;
  for (let i = 0; i < b.n; i++) {
    const g = Math.min(1, i / (0.3 * SR), (b.n - i) / (2.5 * SR));
    b.L[i] *= g;
    b.R[i] *= g;
    peak = Math.max(peak, Math.abs(b.L[i]), Math.abs(b.R[i]));
  }
  const norm = peak > 0 ? 0.89 / peak : 1;
  const data = Buffer.alloc(b.n * 4);
  for (let i = 0; i < b.n; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, b.L[i] * norm)) * 32767), i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, b.R[i] * norm)) * 32767), i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(wav, Buffer.concat([h, data]));
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
    '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`ffmpeg could not mux the soundtrack into ${out}`);
  return out;
}
