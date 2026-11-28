const fs = require('node:fs');
const path = require('node:path');

// Package CFNDAP configuration around the pinned OHIF source and reviewed build fixes.
function prepareBuild(source, revision) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Expected a full OHIF commit SHA');
  const publicDir = path.join(source, 'platform/app/public');
  const templatePath = path.join(publicDir, 'html-templates/index.html');
  const html = fs.readFileSync(templatePath, 'utf8');
  const configSource = '<%= PUBLIC_URL %>app-config.js';
  if ((html.match(/<head>/g) || []).length !== 1 || !html.includes(configSource)) {
    throw new Error('OHIF HTML loading order changed; review CFNDAP integration');
  }
  const configName = `cfndap-app-config-${revision}-production-v1.js`;
  // New URL avoids the old immutable app-config.js in existing browser profiles.
  const integrated = html.replace('<head>', `<head>
    <script src="<%= PUBLIC_URL %>cfndap-performance.settings"></script>`)
    .replace(configSource, `<%= PUBLIC_URL %>${configName}`);
  fs.copyFileSync(path.join(publicDir, 'config/default.js'), path.join(publicDir, configName));
  const requestErrorsPath = path.join(source, 'extensions/default/src/utils/cfndapRequestErrors.js');
  fs.mkdirSync(path.dirname(requestErrorsPath), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'request-errors.js'), requestErrorsPath);
  fs.copyFileSync(path.join(__dirname, 'series-policy.js'),
    path.join(source, 'extensions/default/src/utils/cfndapSeriesPolicy.js'));
  fs.writeFileSync(templatePath, integrated);
  fs.writeFileSync(path.join(publicDir, 'cfndap-build.json'), `${JSON.stringify({
    ohifRepository: 'IUSCA/iusca-ohif', ohifRevision: revision, integration: 'production-performance-v1',
    patches: ['series-thumbnail-identity', 'request-errors', 'series-policy-and-quiet-diagnostics'],
  }, null, 2)}\n`);
}

module.exports = prepareBuild;
if (require.main === module) prepareBuild(process.argv[2], process.argv[3]);
