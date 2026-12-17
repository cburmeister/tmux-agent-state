// Cards: the intro, a title card before each scene, an info card, and the outro. Each is an HTML
// page with CSS animations, seeked frame by frame (see render.mjs). Sound cues go in a sidecar
// next to the clip, like the takes'.

import { writeFileSync } from 'node:fs';
import { H, MONO, W, backdropHtml, baseCss, esc, openPage, renderClip, seekCss } from './render.mjs';

const anim = (name, delay, dur = 0.6, curve = 'cubic-bezier(.2,.8,.2,1)') => `animation:${name} ${dur}s ${curve} ${delay}s both;`;

const KEYFRAMES = `
  @keyframes up { from { opacity: 0; transform: translateY(44px); } to { opacity: 1; transform: none; } }
  @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes pop { 0% { opacity: 0; transform: scale(.8); } 65% { opacity: 1; transform: scale(1.05); } 100% { opacity: 1; transform: none; } }
  @keyframes left { from { opacity: 0; transform: translateX(-90px); } to { opacity: 1; transform: none; } }
  @keyframes reveal { from { clip-path: inset(0 0 100% 0); transform: translateY(34px); } to { clip-path: inset(0 0 -10% 0); transform: none; } }
  @keyframes grow { from { transform: scaleX(0); } to { transform: scaleX(1); } }
  @keyframes blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
  @keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
  @keyframes glowpulse { 0%, 100% { box-shadow: 0 0 0 0 var(--c); } 50% { box-shadow: 0 0 60px 6px var(--c); } }
`;

async function card(browser, theme, { body, css = '', script = '', seconds, out, sounds = [], workDir, name }) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss(theme)}${KEYFRAMES}${css}</style></head>
<body>${backdropHtml}${body}<script>${script}</script></body></html>`;
  const page = await openPage(browser, html, workDir, name);
  try {
    await renderClip(page, seconds, async (t) => {
      await seekCss(page, t);
      await page.evaluate((x) => window.seek?.(x), t);
    }, out);
  } finally {
    await page.close();
  }
  writeFileSync(`${out}.events.json`, JSON.stringify(sounds));
  return out;
}

const chip = (theme, text, delay, size = 30) =>
  `<span style="${anim('pop', delay, 0.5)}display:inline-flex;align-items:center;padding:13px 26px;border-radius:999px;background:#ffffff0e;
    border:1px solid #ffffff22;font-size:${size}px;color:${theme.text};white-space:nowrap">${text}</span>`;

/** intro: { title, tagline, chips: [html], mark: html } */
export function introCard(browser, theme, { title, tagline, chips, mark }, out, { workDir, seconds = 4.4 }) {
  const letters = [...title].map((ch, i) => `<span style="display:inline-block;${anim('up', 0.2 + i * 0.03, 0.6)}">${esc(ch)}</span>`).join('');
  return card(browser, theme, {
    workDir, name: 'intro', out, seconds,
    sounds: [{ t: 0.05, type: 'pop' }, ...chips.map((_, i) => ({ t: 1.55 + i * 0.16, type: 'pop' }))],
    body: `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px">
      <div style="${anim('pop', 0, 0.65)}">${mark ?? ''}</div>
      <div style="font-size:136px;font-weight:800;letter-spacing:-.035em;line-height:1">${letters}</div>
      <div style="${anim('up', 0.95, 0.7)}font-size:44px;color:${theme.dim}">${esc(tagline)}</div>
      <div style="display:flex;gap:18px;margin-top:16px">${chips.map((c, i) => chip(theme, c, 1.55 + i * 0.16)).join('')}</div>
    </div>`,
  });
}

/** scene: { index, total, title, caption, visual: html } */
export function sceneCard(browser, theme, { index, total, title, caption, visual }, out, { workDir, seconds = 2.9 }) {
  const segs = Array.from({ length: total }, (_, i) => {
    const fill = i + 1 < index ? `<div style="position:absolute;inset:0;background:${theme.accent}"></div>`
      : i + 1 === index ? `<div style="position:absolute;inset:0;background:${theme.accent};transform-origin:left;${anim('grow', 0.35, 1.3, 'ease-out')}"></div>` : '';
    return `<div style="position:relative;width:110px;height:6px;border-radius:3px;background:#ffffff1c;overflow:hidden">${fill}</div>`;
  }).join('');
  return card(browser, theme, {
    workDir, name: `card-${index}`, out, seconds,
    sounds: visual ? [{ t: 0.55, type: 'pop' }] : [],
    body: `<div style="position:absolute;left:190px;right:170px;top:0;bottom:0;display:flex;align-items:center;gap:90px">
      <div style="flex:1;display:flex;flex-direction:column;gap:26px">
        <div style="${anim('fade', 0.05, 0.5)}font-family:${MONO};font-size:30px;letter-spacing:.08em;color:${theme.accent}">
          ${String(index).padStart(2, '0')} <span style="color:${theme.faint}">/ ${String(total).padStart(2, '0')}</span></div>
        <div style="${anim('reveal', 0.12, 0.7)}font-size:112px;font-weight:800;letter-spacing:-.03em;line-height:1.02">${esc(title)}</div>
        <div style="${anim('up', 0.38, 0.6)}font-size:40px;color:${theme.dim};line-height:1.35;max-width:1050px">${esc(caption)}</div>
      </div>
      ${visual ? `<div style="${anim('pop', 0.5, 0.6)}flex:none">${visual}</div>` : ''}
    </div>
    <div style="position:absolute;left:0;right:0;bottom:84px;display:flex;justify-content:center;gap:14px">${segs}</div>`,
  });
}

/** info: { heading, lines: [[ [text, colour], ... ], ...], takeaway } */
export function infoCard(browser, theme, { heading, lines, takeaway, width = 1400 }, out, { workDir, seconds = 6.5 }) {
  const step = Math.min(0.2, 2.4 / Math.max(1, lines.length));
  const row = (l, i) => `<div style="white-space:pre;${anim('left', 0.7 + i * step, 0.45)}">${l
    .map(([text, color]) => `<span style="color:${color ?? theme.text}">${esc(text)}</span>`).join('')}</div>`;
  const takeAt = 0.9 + lines.length * step;
  return card(browser, theme, {
    workDir, name: 'info', out, seconds,
    sounds: [...lines.map((_, i) => ({ t: 0.7 + i * step, type: 'tick' })), ...(takeaway ? [{ t: takeAt, type: 'chime' }] : [])],
    body: `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:44px">
      <div style="${anim('up', 0, 0.6)}width:${width}px;background:${theme.term.background}f0;border:1px solid #ffffff1c;border-radius:18px;
        box-shadow:0 40px 120px #000c;overflow:hidden;font-family:${MONO}">
        <div style="display:flex;gap:9px;padding:16px 20px;background:#ffffff07;border-bottom:1px solid #ffffff10">
          <span style="width:14px;height:14px;border-radius:50%;background:#ff5f57"></span>
          <span style="width:14px;height:14px;border-radius:50%;background:#febc2e"></span>
          <span style="width:14px;height:14px;border-radius:50%;background:#28c840"></span></div>
        <div style="padding:34px 50px 40px">
          <div style="${anim('fade', 0.3, 0.4)}font-size:26px;color:${theme.accent};margin-bottom:24px">${esc(heading)}</div>
          <div style="font-size:31px;line-height:1.7">${lines.map(row).join('')}</div>
        </div>
      </div>
      ${takeaway ? `<div style="${anim('pop', takeAt, 0.5)}font-size:33px;padding:15px 30px;border-radius:999px;background:${theme.okBg ?? '#0f2418f2'};
        border:1px solid ${theme.ok}66;color:${theme.text}"><span style="color:${theme.ok};font-weight:800">✓</span>&nbsp; ${esc(takeaway)}</div>` : ''}
    </div>`,
  });
}

/** outro: { kicker, commands: [string], url, chips: [html] } */
export function outroCard(browser, theme, { kicker = 'Install', commands, url, chips = [] }, out, { workDir, seconds = 6.5 }) {
  const per = 1.5 / commands.length;
  const typeStart = 0.6;
  const typeEnd = typeStart + commands.length * per + 0.2 * (commands.length - 1);
  const after = typeEnd + 0.3;
  return card(browser, theme, {
    workDir, name: 'outro', out, seconds,
    sounds: [{ t: typeStart, type: 'typing', until: typeEnd }, { t: after, type: 'pop' }, ...chips.map((_, i) => ({ t: after + 0.35 + i * 0.12, type: 'pop' }))],
    body: `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:40px">
      <div style="${anim('up', 0, 0.6)}font-size:30px;letter-spacing:.18em;text-transform:uppercase;color:${theme.accent}">${esc(kicker)}</div>
      <div style="${anim('pop', 0.15, 0.5)}font-family:${MONO};font-size:38px;line-height:1.6;padding:34px 48px;border-radius:18px;
        background:${theme.term.background}f0;border:1px solid #ffffff22;box-shadow:0 40px 120px #000c;min-width:1460px">
        ${commands.map((_, i) => `<div style="white-space:pre"><span style="color:${theme.ok}">$ </span><span id="c${i}"></span><span id="k${i}" style="color:${theme.accent};opacity:0">▍</span></div>`).join('')}
      </div>
      <div style="${anim('up', after, 0.6)}font-size:48px;font-weight:700">${esc(url)}</div>
      <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:14px;max-width:${W - 200}px">${chips.map((c, i) => chip(theme, c, after + 0.35 + i * 0.12, 26)).join('')}</div>
    </div>`,
    script: `const cmds = ${JSON.stringify(commands)};
      window.seek = (t) => cmds.forEach((c, i) => {
        const a = ${typeStart} + i * (${per} + 0.2), k = Math.max(0, Math.min(1, (t - a) / ${per}));
        document.getElementById('c' + i).textContent = c.slice(0, Math.round(k * c.length));
        const active = (t >= a && (k < 1 || i === cmds.length - 1));
        document.getElementById('k' + i).style.opacity = active && Math.floor(t * 2) % 2 === 0 ? 1 : (active && k < 1 ? 1 : 0);
      });`,
  });
}

export { H, W };
