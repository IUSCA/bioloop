const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const helper = fs.readFileSync(path.join(__dirname, '../series-policy.js'), 'utf8');
const visible = vm.runInNewContext(`${helper.replaceAll('export function ', 'function ')}; isSeriesVisible`);

test('MR allowlist includes T2 variants and rejects unrelated or unnamed MR series', () => {
  for (const SeriesDescription of ['MPRAGE', 'anat_FLAIR_res_1mm', 'Axial PD-T2 TSE', 't2w', 'T2* GRE']) {
    assert.equal(visible({ Modality: ' mr ', SeriesDescription }), true);
  }
  for (const SeriesDescription of ['localizer', 'DTI', '', undefined]) {
    assert.equal(visible({ Modality: 'MR', SeriesDescription }), false);
  }
});

test('description exclusions override MR inclusion and also apply to PET study CT series', () => {
  for (const modality of ['MR', 'PT', 'CT']) {
    for (const seriesDescription of ['TOPogram', 'PET STAT results', 'Phoenix', 'MPRAGE statistics']) {
      assert.equal(visible({ modality, seriesDescription }), false);
    }
  }
  for (const Modality of ['CT', 'SEG', 'RTDOSE']) {
    assert.equal(visible({ Modality, SeriesDescription: 'diagnostic images' }), true);
  }
  for (const Modality of ['PT', ' pt ']) {
    assert.equal(visible({ Modality, SeriesDescription: 'diagnostic images' }), false);
  }
});

test('reports, presentation objects and known raw/PDF classes are hidden, sparse QIDO tags remain usable', () => {
  for (const Modality of ['SR', 'DOC', 'PR', 'KO']) assert.equal(visible({ Modality }), false);
  for (const SOPClassUID of ['1.2.840.10008.5.1.4.1.1.66', '1.2.840.10008.5.1.4.1.1.104.1']) {
    assert.equal(visible({ Modality: 'MR', SeriesDescription: 'MPRAGE', SOPClassUID }), false);
    assert.equal(visible({ SOPClassesInSeries: [SOPClassUID] }), false);
  }
  assert.equal(visible({ Modality: 'MR', SeriesDescription: 'MPRAGE' }), true);
  assert.equal(visible({ SOPClassesInSeries: ['1.2.840.10008.5.1.4.1.1.4', '1.2.840.10008.5.1.4.1.1.66'] }), true);
});

const source = process.env.CFNDAP_OHIF_SOURCE;
test('policy is wired before async loading, synchronous instance storage and sidebar mapping', { skip: !source }, () => {
  const read = file => fs.readFileSync(path.join(source, file), 'utf8');
  const loader = read('extensions/default/src/DicomWebDataSource/wado/retrieveMetadataLoaderAsync.js');
  assert.match(loader, /result.map\(naturalizeDataset\).filter\(isSeriesVisible\)/);
  const data = read('extensions/default/src/DicomWebDataSource/index.ts');
  assert.match(data, /data.map\(naturalizeDataset\).filter\(isSeriesVisible\)/);
  assert.match(data, /instances.map\(addRetrieveBulkData\).filter\(isSeriesVisible\)/);
  const panel = read('extensions/default/src/Panels/StudyBrowser/PanelStudyBrowser.tsx');
  assert.match(panel, /getCatalog\(\).filter\(isSeriesVisible\)/);
  assert.match(panel, /displaySets.filter\(isSeriesVisible\)/);
});

test('disabled diagnostics do not emit snapshots or performance marks', { skip: !source }, () => {
  const config = fs.readFileSync(path.join(source, 'platform/app/public/config/default.js'), 'utf8');
  const start = config.indexOf('  const snapshot =');
  const end = config.indexOf('  let heapTimer;', start);
  const calls = [];
  const { snapshot, mark } = vm.runInNewContext(`${config.slice(start, end)}; ({ snapshot, mark })`, {
    isEnabled: () => false, console: { log: (...args) => calls.push(args) },
    performance: { mark: (...args) => calls.push(args) },
  });
  snapshot('test'); mark('test');
  assert.equal(calls.length, 0);
});

test('cache tracking installs with eviction enabled while verbose diagnostics are off', { skip: !source }, () => {
  const file = fs.readFileSync(path.join(source,
    'extensions/cornerstone/src/utils/initCfndapSeriesCacheInstrumentation.ts'), 'utf8');
  const start = file.indexOf('  const debugApi =');
  const end = file.indexOf('  const appendEvent =', start);
  assert.ok(start > 0 && end > start);
  const init = file.slice(start, end).replace('(window as any)', 'window').replace('cache as any', 'cache')
    .replace('new Map<string, CacheEntry>()', 'new Map()')
    .replace('const events: CacheEvent[]', 'const events');
  for (const [debug, auto, installed] of [[false, true, true], [false, false, false], [true, false, true]]) {
    const result = vm.runInNewContext(`(() => { ${init}; return true; })()`, {
      window: { __CFNDAP_OHIF_DEBUG__: { enabled: () => debug },
        localStorage: { getItem: () => auto ? '1' : '0' }, location: { search: '' } },
      cache: {}, URLSearchParams, AUTO_EVICTION_FLAG: 'cfndap_ohif_auto_evict_inactive_series',
    });
    assert.equal(!!result, installed);
  }
});

test('async catalog excludes hidden series before retrieval and explains an empty selection', { skip: !source }, async () => {
  const loader = fs.readFileSync(path.join(source,
    'extensions/default/src/DicomWebDataSource/wado/retrieveMetadataLoaderAsync.js'), 'utf8');
  const begin = loader.indexOf('  async preLoad() {');
  const end = loader.indexOf('  async load(', begin);
  assert.ok(begin >= 0 && end > begin);
  let emptyNotices = 0;
  const preLoad = vm.runInNewContext(`(${loader.slice(begin, end).trim().replace('async preLoad()', 'async function preLoad()')})`, {
    dcmjs: { data: { DicomMetaDictionary: { naturalizeDataset: item => item } } },
    isSeriesVisible: visible, sortStudySeries: items => items,
    notifyNoMatchingSeries: () => emptyNotices++,
  });
  const entries = [
    { Modality: 'MR', SeriesDescription: 'Localizer' },
    { Modality: 'MR', SeriesDescription: 'MPRAGE', SeriesInstanceUID: 'one' },
    { Modality: 'MR', SeriesDescription: 'T2 TSE', SeriesInstanceUID: 'two' },
    { Modality: 'SR', SeriesDescription: 'Phoenix report' },
  ];
  const run = data => preLoad.call({getPreLoaders: () => [], runLoaders: async () => data});
  assert.deepEqual((await run(entries)).map(item => item.SeriesInstanceUID), ['one', 'two']);
  assert.equal(emptyNotices, 0);
  assert.equal((await run(entries.filter(item => item.Modality === 'SR'))).length, 0);
  assert.equal(emptyNotices, 1);
});
