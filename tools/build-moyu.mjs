import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
await mkdir('vendor/moyu', { recursive: true });
await build({ entryPoints: ['js/moyu-protocol.js'], outfile: 'vendor/moyu/moyu.js', bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, legalComments: 'inline' });
const licence = name => readFile(`node_modules/${name}/LICENSE.txt`, 'utf8').catch(() => readFile(`node_modules/${name}/LICENSE`, 'utf8'));
const names = ['smartcube-web-bluetooth', 'rxjs', 'aes-js', 'lz-string'];
const notices = await Promise.all(names.map(async name => `${name}\n${await licence(name)}`));
await writeFile('vendor/moyu/THIRD-PARTY-LICENSES.txt', notices.join('\n\n').replace(/[ \t]+$/gm, '').trimEnd() + '\n');
console.log('Built vendor/moyu/moyu.js');
