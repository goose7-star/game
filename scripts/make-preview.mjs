// Transformă dist/index.html (un singur fișier) într-o pagină pentru previzualizarea publicată (fără <html>/<head>/<body> proprii).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const src = readFileSync('dist/index.html', 'utf8');
const head = src.match(/<head>([\s\S]*?)<\/head>/i)[1]
  .replace(/<meta charset[^>]*>/i, '')
  .replace(/<meta name="viewport"[^>]*>/i, '');
const body = src.match(/<body>([\s\S]*?)<\/body>/i)[1];
const title = '<title>Clopotul de Fier</title>';
const out = title + '\n' + head.replace(/<title>[\s\S]*?<\/title>/i, '') + '\n' + body;
mkdirSync('preview', { recursive: true });
writeFileSync('preview/clopotul-de-fier.html', out);
console.log('preview/clopotul-de-fier.html', (out.length / 1024).toFixed(0) + ' KB');
