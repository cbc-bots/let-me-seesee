import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';

const offlineOnly = process.argv.includes('--offline');
const server = createServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

try {
  // 1. Health & Homepage
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.ok, true, 'health endpoint should be ok');

  const html = await fetch(`${base}/`);
  assert.equal(html.status, 200);
  const htmlText = await html.text();
  assert.ok(htmlText.includes('value="tokendance"'), 'HTML should include TokenDance provider');

  // 2. Local Catalog JSON
  const posesRes = await fetch(`${base}/assets/poses.2383bf449f.json`);
  assert.equal(posesRes.status, 200);
  const poses = await posesRes.json();
  assert.ok(Array.isArray(poses) && poses.length > 50, 'poses catalog should load');

  // 3. Upstream PoseWear Image Proxy (portrait + costume)
  const [portraitRes, costumeRes] = await Promise.all([
    fetch(`${base}/r/m/f71f980dde3.webp`),
    fetch(`${base}/c/i/SPR-0001.webp`),
  ]);
  assert.equal(portraitRes.status, 200, 'portrait image proxy should return 200');
  assert.equal(costumeRes.status, 200, 'costume image proxy should return 200');
  const portraitBuf = Buffer.from(await portraitRes.arrayBuffer());
  const costumeBuf = Buffer.from(await costumeRes.arrayBuffer());
  assert.ok(portraitBuf.length > 5000 && costumeBuf.length > 5000, 'proxied images should be non-empty');

  // 4. SSRF guard on /api/proxy
  const ssrf = await fetch(`${base}/api/proxy`, {
    headers: { 'x-target-url': 'http://127.0.0.1:8787/api/health' },
  });
  assert.equal(ssrf.status, 403, '/api/proxy must block loopback SSRF');

  const hasLiveKey = health.hasApiKey && process.env.TOKENDANCE_API_KEY !== 'sk-your-api-key-here';
  if (offlineOnly || !hasLiveKey) {
    console.log('OFFLINE CHECKS PASSED (live API checks skipped):', {
      offlineOnly,
      hasLiveKey,
      portraitBytes: portraitBuf.length,
      costumeBytes: costumeBuf.length,
    });
  } else {
    // 5. TokenDance /models via server-env key injection
    const modelsRes = await fetch(`${base}/api/tokendance/v1/models`, {
      headers: { Authorization: 'Bearer server-env' },
    });
    assert.equal(modelsRes.status, 200, 'TokenDance /models should return 200');
    const modelsJson = await modelsRes.json();
    const ids = (modelsJson.data || []).map(m => m.id);
    assert.ok(ids.includes('seedream-5.5'), 'model list should include seedream-5.5');

    // 6. End-to-end virtual try-on generation (real portrait + real costume -> seedream-5.5)
    const genRes = await fetch(`${base}/api/tokendance/v1/images/generations`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer server-env',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'seedream-5.5',
        prompt: 'Virtual try-on fashion studio photo. Keep the woman from Reference 1 (same face, hair, identity) wearing the complete outfit from Reference 2 (coat, ivory frill knit denim mini skirt, socks, white sneakers). Natural studio lighting, clean light-grey backdrop, photorealistic.',
        image: [
          `data:image/webp;base64,${portraitBuf.toString('base64')}`,
          `data:image/webp;base64,${costumeBuf.toString('base64')}`,
        ],
        size: '1728x2304',
        n: 1,
        response_format: 'b64_json',
        watermark: false,
      }),
    });
    const genJson = await genRes.json();
    assert.equal(genRes.status, 200, `seedream-5.5 try-on failed: ${JSON.stringify(genJson).slice(0, 300)}`);
    const img = genJson?.data?.[0];
    assert.ok(img?.b64_json && img.b64_json.length > 50000, 'try-on should return valid b64_json image');

    console.log('ALL CHECKS PASSED:', {
      modelsCount: ids.length,
      portraitBytes: portraitBuf.length,
      costumeBytes: costumeBuf.length,
      generatedB64Chars: img.b64_json.length,
      generatedSize: img.size,
    });
  }
} finally {
  server.close();
}
