import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assistantOptionsFromEnv, createAssistantMiddleware } from './assistant.js';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
for (const name of ['.env.local', '.env']) {
  try { process.loadEnvFile(resolve(projectRoot, name)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const root = resolve(projectRoot, 'dist');
try { await stat(resolve(root, 'index.html')); }
catch { console.error('Primero ejecuta npm run build.'); process.exit(1); }
const assistant = createAssistantMiddleware(assistantOptionsFromEnv(process.env));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.wav': 'audio/wav' };
const server = createServer((req, res) => assistant(req, res, async () => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + sep) || pathname.split('/').some((part) => part.startsWith('.'))) { res.writeHead(403).end(); return; }
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
    res.end(content);
  } catch { res.writeHead(404).end('No encontrado'); }
}));
const port = Number(process.env.PORT || 5173);
server.listen(port, '127.0.0.1', () => console.log(`Vozzz: http://127.0.0.1:${port}`));
server.on('error', (error) => { console.error(error.code === 'EADDRINUSE' ? `El puerto ${port} está ocupado. Cambia PORT o cierra el otro servidor.` : error.message); process.exitCode = 1; });
