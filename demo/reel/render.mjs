// Rendering: every clip is an HTML page drawn frame by frame in Chromium and piped to ffmpeg.
// Nothing runs on a timer. For each frame the page is told the time (CSS animations are paused
// and seeked, terminal output is replayed up to that point), then screenshotted, so a slow
// machine draws the same frames as a fast one.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const W = Number(process.env.REEL_WIDTH || 1920);
export const H = Number(process.env.REEL_HEIGHT || 1080);
export const FPS = 30;

const here = dirname(fileURLToPath(import.meta.url));
export const nodeModules = join(here, '..', 'node_modules');
export const asset = (p) => pathToFileURL(join(nodeModules, p)).href;

export const SANS = `'Inter', -apple-system, 'Helvetica Neue', Arial, sans-serif`;
export const MONO = `'JetBrains Mono', Menlo, 'DejaVu Sans Mono', monospace`;

export async function launch() {
  const { chromium } = await import('playwright');
  return chromium.launch();
}

export function fontFaces() {
  const face = (family, pkg, file, weight) =>
    `@font-face{font-family:'${family}';font-weight:${weight};font-display:block;src:url(${asset(`${pkg}/files/${file}`)}) format('woff2');}`;
  return [
    ...[400, 700].map((w) => face('JetBrains Mono', '@fontsource/jetbrains-mono', `jetbrains-mono-latin-${w}-normal.woff2`, w)),
    ...[400, 500, 600, 700, 800].map((w) => face('Inter', '@fontsource/inter', `inter-latin-${w}-normal.woff2`, w)),
  ].join('\n');
}

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The shared look: dark ground, two slow colour glows, a faint dot grid. */
export function baseCss(theme) {
  return `${fontFaces()}
  * { box-sizing: border-box; }
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: ${theme.bg};
    color: ${theme.text}; font-family: ${SANS}; -webkit-font-smoothing: antialiased; }
  .backdrop { position: absolute; inset: 0; overflow: hidden; }
  .glow { position: absolute; border-radius: 50%; filter: blur(130px); opacity: .5; }
  .g1 { width: 1000px; height: 1000px; left: -260px; top: -380px; background: ${theme.glow1}; animation: drift1 12s ease-in-out infinite; }
  .g2 { width: 900px; height: 900px; right: -300px; bottom: -420px; background: ${theme.glow2}; animation: drift2 12s ease-in-out infinite; }
  .grid { position: absolute; inset: 0; opacity: .5;
    background-image: radial-gradient(${theme.grid ?? '#ffffff10'} 1.2px, transparent 1.3px); background-size: 34px 34px; }
  @keyframes drift1 { 0%,100% { transform: translate(0,0) scale(1); } 50% { transform: translate(280px,160px) scale(1.12); } }
  @keyframes drift2 { 0%,100% { transform: translate(0,0) scale(1.08); } 50% { transform: translate(-260px,-140px) scale(.94); } }
  `;
}

export const backdropHtml = `<div class="backdrop"><div class="glow g1"></div><div class="glow g2"></div><div class="grid"></div></div>`;

/** Load a page from a file so it can reach fonts and scripts on disk. */
export async function openPage(browser, html, workDir, name) {
  mkdirSync(workDir, { recursive: true });
  const file = join(workDir, `${name}.html`);
  writeFileSync(file, html);
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

/** Pause every CSS animation and put it at time t (seconds). */
export function seekCss(page, t) {
  return page.evaluate((ms) => {
    for (const a of document.getAnimations()) {
      a.pause();
      a.currentTime = ms;
    }
  }, t * 1000);
}

/** Draw `seconds` of a page: draw(t, frame) sets the page up for time t, then it is captured. */
export async function renderClip(page, seconds, draw, out) {
  mkdirSync(dirname(out), { recursive: true });
  const ff = spawn(
    'ffmpeg',
    ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-an', out],
    { stdio: ['pipe', 'ignore', 'inherit'] },
  );
  const done = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code} on ${out}`))));
  });
  const frames = Math.max(1, Math.round(seconds * FPS));
  for (let f = 0; f < frames; f++) {
    await draw(f / FPS, f);
    const png = await page.screenshot({ type: 'png' });
    if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await done;
  return out;
}

export const ease = {
  out: (x) => 1 - (1 - x) ** 3,
  inOut: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
};
export const clamp01 = (x) => Math.max(0, Math.min(1, x));
/** 0 before a, rising to 1 over d seconds. */
export const rise = (t, a, d) => ease.out(clamp01((t - a) / d));
