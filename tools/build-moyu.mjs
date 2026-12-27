import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const pin = '2077416d6c828ec926dee424cf1bbfe4c0f25a47';
if (!process.argv[2]) throw new Error('Supply the local pinned upstream checkout.');
const upstream = resolve(process.argv[2]);
const git = (...args) => execFileSync('git', ['-C', upstream, ...args], { encoding:'utf8' }).trim();
if (git('rev-parse','HEAD') !== pin || git('status','--porcelain','--untracked-files=no')) {
  throw new Error('Expected a clean smartcube-web-bluetooth checkout at ' + pin);
}
const moyu32 = {
  name:'pinned-moyu32',
  setup(b) {
    b.onResolve({ filter:/^smartcube-web-bluetooth$/ }, () => ({ path:'moyu32', namespace:'tagda' }));
    b.onLoad({ filter:/.*/, namespace:'tagda' }, () => ({
      resolveDir:upstream, loader:'ts',
      contents:"import './src/smartcube/protocols/moyu32.ts'; export {connectSmartCube} from './src/smartcube/connect.ts'; export {cubeTimestampLinearFit} from './src/utils.ts';"
    }));
  }
};
await mkdir('vendor/moyu', { recursive:true });
const result = await build({
  entryPoints:['js/moyu-protocol.js'], outfile:'vendor/moyu/moyu.js', bundle:true,
  format:'esm', platform:'browser', target:'es2022', minify:true, legalComments:'inline',
  plugins:[moyu32], metafile:true
});
const bundled = new Set(Object.keys(result.metafile.inputs).map(name => name.replaceAll('\\','/').match(/\/node_modules\/([^/]+)/)?.[1]).filter(Boolean));
if ([...bundled].some(name => !['rxjs','aes-js','lz-string','tslib'].includes(name))) throw new Error('Review additional licenses: ' + [...bundled].join(', '));
const licence = path => readFile(join(path,'LICENSE.txt'),'utf8').catch(() => readFile(join(path,'LICENSE'),'utf8'));
const notices = [
  'smartcube-web-bluetooth @ ' + pin + '\n' + await licence(upstream),
  ...await Promise.all([...bundled].sort().map(async name => {
    const path = join(upstream, 'node_modules', name);
    const notice = name === 'tslib' ? '\n' + await readFile(join(path, 'CopyrightNotice.txt'), 'utf8') : '';
    return name + '\n' + await licence(path) + notice;
  }))
];
await writeFile('vendor/moyu/THIRD-PARTY-LICENSES.txt', notices.join('\n\n').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trimEnd() + '\n');
console.log('Built the pinned MoYu32 bundle; dependencies:', [...bundled].sort().join(', '));
