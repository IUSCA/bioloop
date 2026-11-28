const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const integration = __dirname;
const dockerfile = fs.readFileSync(path.join(integration, '../Dockerfile'), 'utf8');
const repository = dockerfile.match(/^ARG OHIF_REPO=(.+)$/m)?.[1].trim();
const revision = dockerfile.match(/^ARG OHIF_COMMIT=([a-f0-9]{40})$/m)?.[1];
if (!repository || !revision) throw new Error('OHIF repository or revision is missing from Dockerfile');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bioloop-ohif-test-'));
const source = path.join(temp, 'viewers');
function git(...args) {
  execFileSync('git', args, { stdio: 'inherit' });
}
try {
  git('init', source);
  git('-C', source, 'remote', 'add', 'origin', repository);
  git('-C', source, 'fetch', '--depth', '1', 'origin', revision);
  git('-C', source, 'checkout', '--detach', 'FETCH_HEAD');
  const actual = execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (actual !== revision) throw new Error(`Expected ${revision}, got ${actual}`);
  for (const patch of ['series-thumbnail-identity.patch', 'request-errors.patch', 'series-policy-and-quiet-diagnostics.patch']) {
    const patchPath = path.join(integration, 'fixes', patch);
    git('-C', source, 'apply', '--check', patchPath);
    git('-C', source, 'apply', patchPath);
  }
  const tests = fs.readdirSync(path.join(integration, 'tests'))
    .filter(name => name.endsWith('.test.cjs'))
    .sort().map(name => path.join(integration, 'tests', name));
  if (!tests.length) throw new Error('No integration tests found');
  execFileSync(process.execPath, ['--test', ...tests], {
    stdio: 'inherit', env: { ...process.env, CFNDAP_OHIF_SOURCE: source },
  });
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
