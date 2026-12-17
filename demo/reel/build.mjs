// Builds a video from a take and a config: cold open, intro, a card and the take for each scene,
// optional info cards, outro, then the cut with its soundtrack.
//
//   build(config, { takeDir, outDir, only })
//
// config: {
//   name, theme, title (window bar), fontSize?, redactions?: [[from, to]],
//   hook: [{ scene, beat, after, label, row, word, color, scale, ty, spot }],
//   intro: { title, tagline, chips, mark },
//   scenes: [{ id, title, caption, callout, visual?, focus?, panesFocus?, note? }],
//   info: [{ heading, lines, takeaway, width, seconds }],
//   outro: { kicker, commands, url, chips },
// }
//
// `only` re-renders the clips whose names contain one of its words and reuses the others.

import { existsSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { infoCard, introCard, outroCard, sceneCard } from './cards.mjs';
import { cut } from './cut.mjs';
import { launch } from './render.mjs';
import { TakeRenderer } from './take.mjs';

export async function build(config, { takeDir, outDir, only = null }) {
  const clipsDir = join(outDir, 'clips');
  const workDir = join(outDir, 'work');
  mkdirSync(clipsDir, { recursive: true });
  const { theme } = config;
  const want = (file) => !only || only.some((w) => basename(file, '.mp4').includes(w)) || !existsSync(file);
  const clips = [];
  const clip = (name, transition) => {
    const file = join(clipsDir, `${name}.mp4`);
    clips.push({ file, transition, name });
    return file;
  };
  const browser = await launch();
  try {
    const take = await new TakeRenderer(browser, {
      castPath: join(takeDir, 'take.cast'), beatsPath: join(takeDir, 'take.beats.json'), theme, title: config.title,
      fontSize: config.fontSize ?? 24, workDir, redactions: config.redactions,
    }).open();
    let f;
    if (config.hook?.length) {
      f = clip('00-hook');
      if (want(f)) {
        console.log('● cold open');
        await take.renderHook(config.hook, f);
      }
    }
    f = clip('01-intro', clips.length ? 'fadewhite' : undefined);
    if (want(f)) {
      console.log('● intro');
      await introCard(browser, theme, config.intro, f, { workDir });
    }
    const total = config.scenes.length;
    for (const [i, s] of config.scenes.entries()) {
      const n = `${String(i + 1).padStart(2, '0')}/${String(total).padStart(2, '0')}`;
      f = clip(`${10 + i * 10}-card-${s.id}`, 'smoothleft');
      if (want(f)) {
        console.log(`● card ${s.id}`);
        await sceneCard(browser, theme, { index: i + 1, total, title: s.title, caption: s.caption, visual: s.visual }, f, { workDir });
      }
      f = clip(`${10 + i * 10}-take-${s.id}`, 'fade');
      if (want(f)) {
        console.log(`● take ${s.id}`);
        const { plan } = await take.renderScene({ tail: 0.2, ...s }, f, { n });
        console.log(`  ${plan.duration.toFixed(1)}s of video from ${(plan.to - plan.from).toFixed(1)}s of take${plan.fast.length ? `; waits at ${plan.fast.map((x) => `${x.speed}×`).join(', ')}` : ''}`);
      }
    }
    for (const [i, info] of (config.info ?? []).entries()) {
      f = clip(`${80 + i}-info`, 'smoothleft');
      if (want(f)) {
        console.log('● info card');
        await infoCard(browser, theme, info, f, { workDir, seconds: info.seconds ?? 6.5 });
      }
    }
    f = clip('99-outro', 'smoothup');
    if (want(f)) {
      console.log('● outro');
      await outroCard(browser, theme, config.outro, f, { workDir, seconds: config.outro.seconds ?? 6.5 });
    }
    await take.close();
  } finally {
    await browser.close();
  }
  return cut(clips, join(outDir, `${config.name}.mp4`), { workDir, drumsFrom: config.hook?.length ? 1 : 0 });
}

/** argv: <take-dir> <out-dir> [--only words] */
export function cli(argv = process.argv.slice(2)) {
  const i = argv.indexOf('--only');
  return { takeDir: argv[0], outDir: argv[1], only: i >= 0 ? argv[i + 1].split(',') : null };
}
