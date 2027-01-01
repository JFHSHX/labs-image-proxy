import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

// Only the interface and its artwork are public. Keep the API's stricter policy
// and authentication on every other route.
const assets = new Set([
  'index.html', 'studio.css', 'icons.svg', 'logo.svg', 'app.js',
  'gallery.js', 'voices.js', 'audio.js', 'history.js', 'api.js',
  'heading.woff2', 'NotoSerifSC-OFL.txt',
]);
const pagePolicy = [
  "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
  "form-action 'self'", "script-src 'self'", "style-src 'self'",
  "img-src 'self' blob:", "media-src 'self' blob:", "connect-src 'self'", "font-src 'self'",
].join('; ');

export async function serveStudio(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (pathname !== '/' && !pathname.startsWith('/studio/')) return false;
  const file = pathname === '/' ? 'index.html' : pathname.slice('/studio/'.length);
  if (!assets.has(file) && !/^art\/[a-z-]+\.webp$/.test(file)) return false;

  let body;
  try {
    body = await readFile(new URL('../studio/' + file, import.meta.url));
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  if (file === 'index.html') res.setHeader('Content-Security-Policy', pagePolicy);
  if (file.startsWith('art/')) res.setHeader('Cache-Control', 'public, max-age=86400');
  res.writeHead(200, {
    'Content-Type': contentTypes[extname(file)],
    'Content-Length': body.length,
  });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}
