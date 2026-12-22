import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const paths = ['/', '/manifest.webmanifest', ...readdirSync('dist/assets').map((file) => '/assets/' + file)];
const template = readFileSync('worker.template', 'utf8');
const hash = createHash('sha256').update(template);
for (const path of paths)
  hash.update(path).update(readFileSync(path === '/' ? 'dist/index.html' : 'dist' + path));
writeFileSync(
  'dist/sw.js',
  template.replace('__VERSION__', hash.digest('hex')).replace('__FILES__', JSON.stringify(paths)),
);
