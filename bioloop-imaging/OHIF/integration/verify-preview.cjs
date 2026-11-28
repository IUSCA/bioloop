const assert = require('node:assert/strict');
const http = require('node:http');
const vm = require('node:vm');

async function verifyPreview(origin, revision) {
  assert.match(revision, /^[a-f0-9]{40}$/);
  function get(url) {
    return new Promise((resolve, reject) => {
      const req = http.get(new URL(url, origin), response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
        response.on('error', reject);
      });
      req.setTimeout(15000, () => req.destroy(new Error('OHIF verification timed out')));
      req.on('error', reject);
    });
  }
  const [index, settings, metadata, config, missing] = await Promise.all([
    get('/'), get('/cfndap-performance.settings'), get('/cfndap-build.json'),
    get(`/cfndap-app-config-${revision}-production-v1.js`), get('/cfndap-missing.js'),
  ]);
  for (const response of [index, settings, metadata, config]) assert.equal(response.status, 200);
  assert.equal(missing.status, 404, 'Missing scripts must not return the SPA HTML');
  assert.match(settings.headers['content-type'], /javascript/);
  assert.match(settings.headers['cache-control'], /no-store/);
  const build = JSON.parse(metadata.body);
  assert.equal(build.ohifRevision, revision);
  assert.ok(build.patches?.includes('series-thumbnail-identity'), 'Expected the series placeholder fix');
  assert.ok(build.patches?.includes('request-errors'), 'Expected request error handling');
  const settingsIndex = index.body.indexOf('/ohif/cfndap-performance.settings');
  assert.ok(settingsIndex >= 0);
  assert.ok(settingsIndex < index.body.indexOf(`/ohif/cfndap-app-config-${revision}-production-v1.js`));
  const values = new Map();
  const window = { localStorage: {
    getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value),
  } };
  vm.runInNewContext(settings.body, { window, console }, { timeout: 1000 });
  assert.equal(window.CFNDAP_OHIF_PERFORMANCE.applied, true);
  // The standard preview deployment enables these without browser configuration.
  for (const key of ['virtual_sidebar', 'lazy_series_metadata', 'auto_evict_inactive_series']) {
    assert.equal(values.get(`cfndap_ohif_${key}`), '1', `${key} must be enabled in this preview`);
  }
  assert.equal(values.get('cfndap_ohif_debug'), '0', 'Routine diagnostics must default to off');
  assert.ok(build.patches?.includes('series-policy-and-quiet-diagnostics'), 'Expected series filtering and quiet diagnostics');
  assert.match(config.body, /thumbnailRendering:\s*['"]rendered['"]/);
  return { revision, settingsApplied: true };
}

module.exports = verifyPreview;
if (require.main === module || process.argv[1] === '-') {
  verifyPreview('http://ohif:80', process.argv[2]).then(result => {
    console.log(JSON.stringify(result));
  }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
