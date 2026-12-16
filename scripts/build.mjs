// Gera dist/index.html: um só ficheiro, abre com duplo clique (file://), sem servidor.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url);
const p = rel => new URL(rel, root);

const out = await build({
  entryPoints: [fileURLToPath(p('src/ui/main.js'))],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  minify: process.argv.includes('--minify'),
  write: false,
  legalComments: 'none',
});

// Design system Valve Console (do PodcastStudio) + estilos próprios da app.
const [html, vc, vcjs, app, lame, pkg] = await Promise.all([
  readFile(p('src/index.html'), 'utf8'),
  readFile(p('vendor/valve-console.css'), 'utf8'),
  readFile(p('vendor/valve-console.js'), 'utf8'),
  readFile(p('src/styles.css'), 'utf8'),
  readFile(p('vendor/lame.min.js'), 'utf8'),
  readFile(p('package.json'), 'utf8').then(JSON.parse),
]);
const css = vc + '\n' + app;

// Funções de substituição: evitam que "$&" ou "$'" no código sejam interpretados.
const page = html
  .replace('/*__CSS__*/', () => css)
  .replace('/*__LAME__*/', () => lame)
  .replace('/*__VC__*/', () => vcjs.replace(/<\/script/gi, '<\\/script'))
  .replace('/*__APP__*/', () => out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))
  .replaceAll('__VERSION__', pkg.version);

await mkdir(p('dist/'), { recursive: true });
await writeFile(p('dist/index.html'), page);
await copyFile(p('src/privacy.html'), p('dist/privacy.html'));
console.log(`dist/index.html ${(page.length / 1024).toFixed(0)} KB · v${pkg.version}`);
