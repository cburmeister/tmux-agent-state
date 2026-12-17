// The cut: clips joined with cross-fades, the soundtrack laid under them, and a smaller copy
// for places with an upload limit (a GitHub comment or README takes 10 MB on a free plan).

import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { readEvents, soundtrack } from './audio.mjs';

export function duration(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return Number(r.stdout.trim());
}

function ffmpeg(args, what) {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${what}`);
}

/**
 * clips: [{ file, transition }]: `transition` is the xfade that brings the clip in (fade,
 * smoothleft, smoothup, fadewhite, ...). Returns the duration and where each clip starts.
 */
export function crossfade(clips, out, fade = 0.45) {
  const durs = clips.map((c) => duration(c.file));
  const graph = [];
  let prev = '[0:v]';
  let offset = 0;
  for (let i = 1; i < clips.length; i++) {
    offset += durs[i - 1] - fade;
    const label = i === clips.length - 1 ? '[v]' : `[x${i}]`;
    graph.push(`${prev}[${i}:v]xfade=transition=${clips[i].transition ?? 'fade'}:duration=${fade}:offset=${offset.toFixed(3)}${label}`);
    prev = label;
  }
  if (clips.length === 1) graph.push('[0:v]null[v]');
  ffmpeg([...clips.flatMap((c) => ['-i', c.file]), '-filter_complex', graph.join(';'), '-map', '[v]',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out], 'cross-fade');
  const starts = durs.map((_, i) => durs.slice(0, i).reduce((a, d) => a + d - fade, 0));
  return { duration: duration(out), starts };
}

/** Join, score, and write `out` plus `<out>-720p.mp4`. */
export function cut(clips, out, { workDir, drumsFrom = 0, fade = 0.45 } = {}) {
  const silent = join(workDir, 'silent.mp4');
  const { duration: secs, starts } = crossfade(clips, silent, fade);
  const events = clips.flatMap((c, i) => [
    ...readEvents(c.file).map((e) => ({ ...e, t: e.t + starts[i], until: e.until != null ? e.until + starts[i] : undefined })),
    ...(i > 0 && c.transition && c.transition !== 'fade' ? [{ t: starts[i] - 0.12, type: 'whoosh' }] : []),
  ]);
  soundtrack({ video: silent, out, duration: secs, events, wav: join(workDir, 'soundtrack.wav'), drumsAt: starts[Math.min(drumsFrom, clips.length - 1)] });
  const small = out.replace(/\.mp4$/, '-720p.mp4');
  ffmpeg(['-i', out, '-vf', 'scale=1280:720:flags=lanczos', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-c:a', 'copy', '-movflags', '+faststart', small], '720p copy');
  const mb = (f) => (statSync(f).size / 1e6).toFixed(1);
  console.log(`✔ ${out} (${secs.toFixed(0)}s, ${mb(out)} MB) and ${small} (${mb(small)} MB)`);
  return { out, small, duration: secs };
}
