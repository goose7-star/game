// Serverul Node al „Clopotului de Fier” (Nexus): servește dist/ și găzduiește partidele prin WebSocket (/ws)
// pe același port. Pornire: npm run build && npm run server   (port din env PORT, implicit 8787)
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { GameServer } from '../src/net/GameServer';
import { FileProfileStore } from './profileStore';

const PORT = Number(process.env.PORT) || 8787;
const DIST = resolve(process.env.DIST_DIR || join(process.cwd(), 'dist'));
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

// Profilele: server/data/profiles/<charId>.json (sau CDF_DATA_DIR/profiles).
const DATA = resolve(process.env.CDF_DATA_DIR || join(process.cwd(), 'server', 'data'));
const profiles = new FileProfileStore(join(DATA, 'profiles'));
const game = new GameServer({ log, allowDebug: process.env.CDF_DEBUG !== '0', profiles });
game.start();

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

const http = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://x');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, matches: game.matches.size }));
      return;
    }
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (!p || p.endsWith('/')) p += 'index.html';
    const file = resolve(DIST, p);
    if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
    const st = await stat(file).catch(() => null);
    if (!st || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Negăsit. Ai rulat „npm run build”?'); return; }
    let body: Buffer | string = await readFile(file);
    const type = TYPES[extname(file)] || 'application/octet-stream';
    if (extname(file) === '.html') {
      // Pagina află că e servită de serverul Node → folosește WebSocket pentru partidele cu prieteni.
      body = body.toString('utf8').replace(/<head>/i, '<head><meta name="cdf-ws" content="/ws">');
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(500); res.end();
  }
});

const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', (ws: WebSocket) => {
  let alive = true;
  const handle = game.connect({
    snapEvery: 2, reliable: true,
    send: msg => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); },
    close: () => { try { ws.close(); } catch { /* ignorat */ } },
  });
  ws.on('message', data => {
    let msg: unknown;
    try { msg = JSON.parse(String(data)); } catch { return; }
    handle.receive(msg);
  });
  ws.on('pong', () => { alive = true; });
  ws.on('close', () => handle.close());
  ws.on('error', () => handle.close());
  const hb = setInterval(() => {
    if (!alive) { ws.terminate(); clearInterval(hb); return; }
    alive = false;
    try { ws.ping(); } catch { /* ignorat */ }
  }, 5000);
  ws.on('close', () => clearInterval(hb));
});

http.listen(PORT, () => log(`Clopotul de Fier: http://localhost:${PORT}  (WebSocket /ws, fișiere din ${DIST}, profile în ${profiles.dir})`));
