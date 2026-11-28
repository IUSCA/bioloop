const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const verifyPreview = require('../verify-preview.cjs');

const revision = '4d6c5b7d4842d1a90432a97d3446c3bf119092a5';
const bootstrap = fs.readFileSync(path.join(__dirname, '../performance-bootstrap.js'), 'utf8');
async function fixture(t, cacheControl = 'no-store') {
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.end(`<head><script src="/ohif/cfndap-performance.settings"></script><script src="/ohif/cfndap-app-config-${revision}-production-v1.js"></script></head>`);
    } else if (req.url === '/cfndap-performance.settings') {
      res.setHeader('Content-Type', 'application/javascript');
      res.setHeader('Cache-Control', cacheControl);
      res.end(`window.CFNDAP_OHIF_DEPLOYMENT_SETTINGS={virtualSidebar:'1',lazyMetadata:'1',autoEviction:'1',debug:'0',initialSeriesLimit:'1'};${bootstrap}`);
    } else if (req.url === '/cfndap-build.json') {
      res.end(JSON.stringify({ ohifRevision: revision, patches: ['series-thumbnail-identity', 'request-errors', 'series-policy-and-quiet-diagnostics'] }));
    } else if (req.url === `/cfndap-app-config-${revision}-production-v1.js`) {
      res.end("window.config={thumbnailRendering: 'rendered'};");
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('preview verification exercises the served startup code and provenance', async t => {
  const origin = await fixture(t);
  assert.deepEqual(await verifyPreview(origin, revision), { revision, settingsApplied: true });
});

test('preview verification fails if runtime settings are cacheable', async t => {
  const origin = await fixture(t, 'public, immutable');
  await assert.rejects(verifyPreview(origin, revision), /no-store/);
});

test('preview verification also executes when CI supplies it on stdin', () => {
  const source = fs.readFileSync(path.join(__dirname, '../verify-preview.cjs'), 'utf8');
  const result = spawnSync(process.execPath, ['-', 'invalid-revision'], { input: source, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AssertionError/);
});
