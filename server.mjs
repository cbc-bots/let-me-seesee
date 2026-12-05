import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const UPSTREAM_SITE = 'https://posewear.pages.dev';
const UPSTREAM_CDN = 'https://pwimg.0vo.pro';
const ASSET_PREFIXES = /^\/(?:p|c|d|a|r|e|h|y|s|l|t|f|o)\//;

function loadEnv(envPath) {
  if (!existsSync(envPath)) return;
  const text = readFileSync(envPath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadEnv(path.join(__dirname, '.env'));

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const TOKENDANCE_BASE_URL = (process.env.TOKENDANCE_BASE_URL || 'https://tokendance.space/gateway/v1').replace(/\/+$/, '');
const TOKENDANCE_API_KEY = process.env.TOKENDANCE_API_KEY || '';
const TOKENDANCE_MODEL = process.env.TOKENDANCE_MODEL || 'seedream-5.5';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m = h.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const err = new Error('Payload too large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

function sendJson(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Access-Control-Allow-Origin': '*',
  });
  res.end(buf);
}

async function forwardFetch(res, targetUrl, method, headers, body) {
  const upstream = await fetch(targetUrl, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : body,
    redirect: 'follow',
  });
  const outHeaders = { 'Access-Control-Allow-Origin': '*' };
  const ct = upstream.headers.get('content-type');
  if (ct) outHeaders['Content-Type'] = ct;
  const rid = upstream.headers.get('x-request-id');
  if (rid) outHeaders['x-request-id'] = rid;
  const cc = upstream.headers.get('cache-control');
  if (cc && method === 'GET') outHeaders['Cache-Control'] = cc;
  const buf = Buffer.from(await upstream.arrayBuffer());
  outHeaders['Content-Length'] = buf.length;
  res.writeHead(upstream.status, outHeaders);
  res.end(buf);
}

async function handleTokenDance(req, res, urlObj) {
  const subPath = urlObj.pathname.slice('/api/tokendance/v1'.length) + urlObj.search;
  const targetUrl = TOKENDANCE_BASE_URL + subPath;
  const headers = new Headers();
  const incomingAuth = req.headers['authorization'];
  const useServerKey = !incomingAuth || incomingAuth.trim() === 'Bearer server-env';
  if (useServerKey) {
    if (!TOKENDANCE_API_KEY) {
      return sendJson(res, 401, { error: { message: 'TOKENDANCE_API_KEY is not set in .env' } });
    }
    headers.set('Authorization', `Bearer ${TOKENDANCE_API_KEY}`);
  } else {
    headers.set('Authorization', incomingAuth);
  }
  if (req.headers['content-type']) headers.set('Content-Type', req.headers['content-type']);
  if (req.headers['accept']) headers.set('Accept', req.headers['accept']);
  const body = await readBody(req);
  await forwardFetch(res, targetUrl, req.method, headers, body);
}

async function handleProxy(req, res) {
  const rawTarget = req.headers['x-target-url'];
  if (!rawTarget || typeof rawTarget !== 'string') {
    return sendJson(res, 400, { error: { message: 'Missing x-target-url header' } });
  }
  let parsed;
  try {
    parsed = new URL(rawTarget);
  } catch {
    return sendJson(res, 400, { error: { message: 'Invalid x-target-url' } });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return sendJson(res, 400, { error: { message: 'Unsupported protocol' } });
  }
  if (isPrivateHost(parsed.hostname)) {
    return sendJson(res, 403, { error: { message: 'Blocked private/loopback target host' } });
  }
  const headers = new Headers();
  for (const name of ['authorization', 'x-goog-api-key', 'content-type', 'accept']) {
    if (req.headers[name]) headers.set(name, req.headers[name]);
  }
  const body = await readBody(req);
  await forwardFetch(res, parsed.toString(), req.method, headers, body);
}

async function handleStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/') reqPath = '/index.html';
  const resolved = path.resolve(PUBLIC_DIR, '.' + reqPath);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(resolved);
    if (stat.isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      const data = await fs.readFile(resolved);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': data.length,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      });
      res.end(data);
      return;
    }
  } catch {
    // Fall through to upstream PoseWear image proxy
  }

  // Transparently proxy PoseWear catalog reference images (poses, costumes, portraits, etc.)
  if ((req.method === 'GET' || req.method === 'HEAD') && ASSET_PREFIXES.test(urlObj.pathname)) {
    const upstreamPath = urlObj.pathname + urlObj.search;
    let upstream = await fetch(UPSTREAM_SITE + upstreamPath, { method: req.method });
    if (upstream.status === 404) {
      upstream = await fetch(UPSTREAM_CDN + upstreamPath, { method: req.method });
    }
    const buf = req.method === 'HEAD' ? Buffer.alloc(0) : Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': 'public, max-age=86400',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(buf);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': '*',
        });
        res.end();
        return;
      }

      const urlObj = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);

      if (urlObj.pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          provider: 'tokendance',
          baseUrl: TOKENDANCE_BASE_URL,
          defaultModel: TOKENDANCE_MODEL,
          hasApiKey: Boolean(TOKENDANCE_API_KEY),
        });
      }
      if (urlObj.pathname === '/api/tokendance/v1' || urlObj.pathname.startsWith('/api/tokendance/v1/')) {
        return await handleTokenDance(req, res, urlObj);
      }
      if (urlObj.pathname === '/api/proxy') {
        return await handleProxy(req, res);
      }
      return await handleStatic(req, res, urlObj);
    } catch (err) {
      const status = err?.status || 502;
      if (!res.headersSent) {
        sendJson(res, status, { error: { message: err?.message || 'Internal server error' } });
      }
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    const keyHint = TOKENDANCE_API_KEY ? `configured (${TOKENDANCE_API_KEY.slice(0, 6)}...${TOKENDANCE_API_KEY.slice(-4)})` : 'MISSING';
    console.log(`PoseWear Studio running at http://${HOST}:${PORT}/#studio`);
    console.log(`TokenDance gateway: ${TOKENDANCE_BASE_URL} | default model: ${TOKENDANCE_MODEL} | API key: ${keyHint}`);
  });
}
