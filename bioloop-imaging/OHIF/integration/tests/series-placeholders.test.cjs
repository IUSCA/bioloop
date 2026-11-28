const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const sourceRoot = process.env.CFNDAP_OHIF_SOURCE;
let source;
if (sourceRoot) {
  source = fs.readFileSync(path.join(sourceRoot,
    'extensions/default/src/Panels/StudyBrowser/PanelStudyBrowser.tsx'), 'utf8');
}

function mapDisplaySets(displaySets) {
  const begin = source.indexOf('function _mapDisplaySets(');
  const end = source.indexOf('\nfunction _getComponentType(', begin);
  assert.ok(begin >= 0 && end > begin, 'Pinned OHIF mapping function must be present');
  const map = vm.runInNewContext(`(${source.slice(begin, end)})`, {
    formatDate: value => value, _getComponentType: () => 'thumbnail',
  });
  return map(displaySets, {}, {}, new Map());
}

function merge(mapped, catalog, enabled = true) {
  const begin = source.indexOf('    mappedDisplaySets => {');
  const end = source.indexOf('    [lazyCatalogDisplaySets, lazySeriesMetadataEnabled]', begin);
  assert.ok(begin >= 0 && end > begin, 'Pinned OHIF lazy merge callback must be present');
  const callback = source.slice(begin, end).trim().replace(/,$/, '');
  return vm.runInNewContext(`(${callback})`, {
    lazyCatalogDisplaySets: catalog, lazySeriesMetadataEnabled: enabled,
  })(mapped);
}

function loaded(uid, number = 2) {
  return { displaySetInstanceUID: `loaded:${uid}`, SeriesInstanceUID: uid,
    StudyInstanceUID: 'study', SeriesDescription: 'MPRAGE', SeriesNumber: number, Modality: 'MR' };
}
function placeholder(uid, number = 2) {
  return { displaySetInstanceUID: `cfndap-lazy:${uid}`, SeriesInstanceUID: uid,
    StudyInstanceUID: 'study', SeriesDescription: 'MPRAGE', SeriesNumber: number,
    isLazyMetadataPlaceholder: true };
}

// Run on actual pinned/patched OHIF in Docker; do not substitute a reimplementation.
test('initial loaded series replaces its lazy card while truly pending series remain', { skip: !sourceRoot }, () => {
  const cards = merge(mapDisplaySets([loaded('first')]), [placeholder('first'), placeholder('second')]);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].SeriesInstanceUID, 'first');
  assert.equal(cards[0].isLazyMetadataPlaceholder, undefined);
  assert.equal(cards[1].SeriesInstanceUID, 'second');
  assert.equal(cards[1].isLazyMetadataPlaceholder, true);
});

test('hydrating the next series removes its placeholder instead of growing the sidebar', { skip: !sourceRoot }, () => {
  const catalog = [placeholder('first'), placeholder('second', 3), placeholder('third', 6)];
  const cards = merge(mapDisplaySets([loaded('first'), loaded('second', 3)]), catalog);
  assert.equal(cards.length, 3);
  assert.equal(cards.filter(card => card.SeriesInstanceUID === 'second').length, 1);
  assert.equal(cards.find(card => card.SeriesInstanceUID === 'second').isLazyMetadataPlaceholder, undefined);
  assert.equal(cards.find(card => card.SeriesInstanceUID === 'third').isLazyMetadataPlaceholder, true);
});

test('series identity uses the UID, preserving different series with matching labels or numbers', { skip: !sourceRoot }, () => {
  const cards = merge(mapDisplaySets([loaded('one'), loaded('two')]), [placeholder('one'), placeholder('two')]);
  assert.equal(cards.length, 2);
  assert.equal(new Set(cards.map(card => card.SeriesInstanceUID)).size, 2);
  assert.ok(cards.every(card => !card.isLazyMetadataPlaceholder));
  assert.equal(merge(mapDisplaySets([loaded('one')]), [placeholder('two')], false).length, 1);
});
