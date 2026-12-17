'use strict';
// Minimal static file server for local use: `npm start` then open http://localhost:8080
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT) || 8080;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8'
};

http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.resolve(root, '.' + (urlPath === '/' ? '/index.html' : urlPath));
  // Only serve the app itself, never anything outside the project or the dev-only folders.
  const rel = path.relative(root, file);
  const allowed = !rel.startsWith('..') && !path.isAbsolute(rel) && /^(index\.html|css[\\/]|js[\\/])/.test(rel);
  if (!allowed) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(port, '127.0.0.1', () => console.log(`Easy Route running at http://localhost:${port}`));
