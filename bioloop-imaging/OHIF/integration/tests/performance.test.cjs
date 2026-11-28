const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const prepareBuild = require('../prepare-build.cjs');

const bootstrapPath = path.resolve(__dirname, '../performance-bootstrap.js');
const bootstrap = fs.readFileSync(bootstrapPath, 'utf8');
const defaults = {
  virtualSidebar: '1', lazyMetadata: '1', autoEviction: '1', initialSeriesLimit: '1', debug: '0',
};
function browser(settings = defaults, values = new Map()) {
  const warnings = [];
  const window = {
    CFNDAP_OHIF_DEPLOYMENT_SETTINGS: settings,
    localStorage: { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) },
  };
  const context = vm.createContext({ window, console: { warn: message => warnings.push(message) } });
  return { window, context, values, warnings };
}

test('fresh viewer enables features without verbose diagnostics', () => {
  const instance = browser();
  vm.runInContext(bootstrap, instance.context);
  assert.equal(instance.values.get('cfndap_ohif_debug'), '0');
  for (const key of ['virtual_sidebar', 'lazy_series_metadata', 'auto_evict_inactive_series']) {
    assert.equal(instance.values.get(`cfndap_ohif_${key}`), '1');
  }
  assert.equal(instance.values.get('cfndap_ohif_lazy_series_initial_limit'), '1');
  assert.equal(instance.window.CFNDAP_OHIF_PERFORMANCE.applied, true);
});

test('deployment overrides previous flags, preserves authentication, and supports rollback', () => {
  const values = new Map([['token', 'synthetic-token'], ['unrelated', 'keep'], ['cfndap_ohif_virtual_sidebar', '0']]);
  const instance = browser(defaults, values);
  vm.runInContext(bootstrap, instance.context);
  assert.equal(values.get('cfndap_ohif_virtual_sidebar'), '1');
  instance.window.CFNDAP_OHIF_DEPLOYMENT_SETTINGS = {
    virtualSidebar: '0', lazyMetadata: '0', autoEviction: '0', initialSeriesLimit: '2', debug: '0',
  };
  vm.runInContext(bootstrap, instance.context);
  for (const key of ['virtual_sidebar', 'lazy_series_metadata', 'auto_evict_inactive_series', 'debug']) {
    assert.equal(values.get(`cfndap_ohif_${key}`), '0');
  }
  assert.equal(values.get('cfndap_ohif_lazy_series_initial_limit'), '2');
  assert.equal(values.get('token'), 'synthetic-token');
  assert.equal(values.get('unrelated'), 'keep');
});

test('diagnostics can be enabled independently of eviction', () => {
  const instance = browser({ ...defaults, autoEviction: '0', debug: '1' });
  vm.runInContext(bootstrap, instance.context);
  assert.equal(instance.values.get('cfndap_ohif_auto_evict_inactive_series'), '0');
  assert.equal(instance.values.get('cfndap_ohif_debug'), '1');
});

test('blocked or unwritable storage is reported without throwing from the bootstrap', () => {
  for (const inaccessible of [true, false]) {
    const instance = browser();
    if (inaccessible) {
      Object.defineProperty(instance.window, 'localStorage', { get() { throw new Error('blocked'); } });
    } else {
      instance.window.localStorage.setItem = () => { throw new Error('quota'); };
    }
    vm.runInContext(bootstrap, instance.context);
    assert.equal(instance.window.CFNDAP_OHIF_PERFORMANCE.applied, false);
    assert.equal(instance.window.CFNDAP_OHIF_PERFORMANCE.storageAvailable, false);
    assert.equal(instance.warnings.length, 1);
  }
});

test('build integration runs settings before config and viewer, and changes the config URL', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cfndap-ohif-build-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const publicDir = path.join(root, 'platform/app/public');
  fs.mkdirSync(path.join(publicDir, 'html-templates'), { recursive: true });
  fs.mkdirSync(path.join(publicDir, 'config'));
  const template = path.join(publicDir, 'html-templates/index.html');
  fs.writeFileSync(template, '<html><head><script src="<%= PUBLIC_URL %>app-config.js"></script><script src="viewer.js"></script></head></html>');
  fs.writeFileSync(path.join(publicDir, 'config/default.js'), 'window.config = {};');
  const sha = '4d6c5b7d4842d1a90432a97d3446c3bf119092a5';
  prepareBuild(root, sha);
  const html = fs.readFileSync(template, 'utf8');
  assert.ok(html.indexOf('cfndap-performance.settings') < html.indexOf('cfndap-app-config-'));
  assert.ok(html.indexOf('cfndap-app-config-') < html.indexOf('viewer.js'));
  assert.ok(!html.includes('src="<%= PUBLIC_URL %>app-config.js"'));
  assert.equal(fs.readFileSync(path.join(publicDir, `cfndap-app-config-${sha}-production-v1.js`), 'utf8'), 'window.config = {};');
  assert.equal(JSON.parse(fs.readFileSync(path.join(publicDir, 'cfndap-build.json'))).ohifRevision, sha);
  assert.throws(() => prepareBuild(root, 'shortsha'), /full OHIF commit/);
  assert.throws(() => prepareBuild(root, sha), /loading order changed/);
});

// The same tests run in the Linux builder, exercising the real Nginx startup script.
const sh = process.env.CFNDAP_TEST_SH || (process.platform === 'win32' ? null : '/bin/sh');
test('startup generates valid settings and rejects malformed operator input', { skip: !sh }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cfndap-ohif-startup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const script = path.resolve(__dirname, '../40-cfndap-performance.sh').replaceAll('\\', '/');
  const env = {
    ...process.env,
    CFNDAP_OHIF_HTML_DIR: root.replaceAll('\\', '/'),
    CFNDAP_OHIF_BOOTSTRAP_FILE: bootstrapPath.replaceAll('\\', '/'),
    CFNDAP_OHIF_VIRTUAL_SIDEBAR: '1', CFNDAP_OHIF_LAZY_METADATA: '1',
    CFNDAP_OHIF_AUTO_EVICTION: '1', CFNDAP_OHIF_DEBUG: '0', CFNDAP_OHIF_INITIAL_SERIES_LIMIT: '1',
  };
  execFileSync(sh, [script], { env });
  const instance = browser();
  vm.runInContext(fs.readFileSync(path.join(root, 'cfndap-performance.settings'), 'utf8'), instance.context);
  assert.equal(instance.window.CFNDAP_OHIF_PERFORMANCE.applied, true);
  assert.equal(instance.values.get('cfndap_ohif_debug'), '0');
  execFileSync(sh, [script], { env: { ...env, CFNDAP_OHIF_AUTO_EVICTION: '0', CFNDAP_OHIF_VIRTUAL_SIDEBAR: '0' } });
  vm.runInContext(fs.readFileSync(path.join(root, 'cfndap-performance.settings'), 'utf8'), instance.context);
  assert.equal(instance.values.get('cfndap_ohif_auto_evict_inactive_series'), '0');
  assert.equal(instance.values.get('cfndap_ohif_virtual_sidebar'), '0');
  assert.equal(instance.values.get('cfndap_ohif_debug'), '0');
  for (const [key, value] of [
    ['CFNDAP_OHIF_AUTO_EVICTION', 'true'], ['CFNDAP_OHIF_DEBUG', '";alert(1)'],
    ['CFNDAP_OHIF_INITIAL_SERIES_LIMIT', '0'], ['CFNDAP_OHIF_INITIAL_SERIES_LIMIT', '01'],
    ['CFNDAP_OHIF_INITIAL_SERIES_LIMIT', '65'], ['CFNDAP_OHIF_INITIAL_SERIES_LIMIT', '999999999999999999'],
  ]) {
    const result = spawnSync(sh, [script], { env: { ...env, [key]: value } });
    assert.notEqual(result.status, 0, `${key}=${value} must fail`);
  }
});
