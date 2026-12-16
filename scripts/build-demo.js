import { build } from 'esbuild';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';

const read = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const result = await build({
  entryPoints: ['src/demo-browser.js'], write: false, bundle: true, minify: true,
  platform: 'browser', format: 'iife', target: 'es2022', metafile: true
});

// Solo se empaquetan la vista, el simulador y las reglas puras.
const allowed = new Set(['src/demo-browser.js', 'src/simulation.js', 'vote-rules.mjs', 'public/panel.js', 'public/activity.js']);
for (const name of Object.keys(result.metafile.inputs)) {
  if (!allowed.has(name)) throw new Error('Dependencia inesperada en la demo.');
}
const mark = 'data:image/svg+xml;base64,' + Buffer.from(read('mark.svg')).toString('base64');
const glyphs = read('icons.svg').replaceAll('<symbol id="', '<symbol id="glyph-')
  .replace('<svg ', '<svg id="glyphs" hidden aria-hidden="true" ');
const actions = `<button id="resetDemo" class="square" title="Restablecer demo" aria-label="Restablecer demo"><i data-icon="refresh"></i><span>Restablecer</span></button>
        <a class="exit" href="/" title="Volver al acceso privado" aria-label="Volver al acceso privado"><i data-icon="logout"></i><span>Salir</span></a>`;
const html = read('index.html')
  .replace(/<!-- private -->[\s\S]*?<!-- \/private -->/g, '')
  .replace('<!-- demo-tools -->', actions)
  .replaceAll('/mark.svg', mark)
  .replace('<link rel="stylesheet" href="/style.css">', () => '<style>' + read('style.css') + '</style>')
  .replace('<script src="/app.js" type="module"></script>', '')
  .replace('<body>', () => '<body>' + glyphs)
  .replace('Conectando al panel…', 'Preparando la demostración…')
  .replace('</body>', () => '<script>' + result.outputFiles[0].text + '</script></body>');
if (/<script\s+src=|\/api\/|type="password"|type="tel"|\bfetch\(|localStorage|sessionStorage/i.test(html)) {
  throw new Error('La demo debe ser autónoma.');
}
mkdirSync('dist', { recursive: true });
writeFileSync('dist/demo.html', html);
