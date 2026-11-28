const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const helper = fs.readFileSync(path.join(__dirname, '../request-errors.js'), 'utf8');
const { describeRequestFailure, isNonImageObject, installRequestErrors } = vm.runInNewContext(
  `${helper.replaceAll('export function ', 'function ')}\n({ describeRequestFailure, isNonImageObject, installRequestErrors })`,
  { URL, Date }
);

test('known non-image SOP classes skip previews, without rejecting MR images with sparse QIDO tags', () => {
  assert.equal(isNonImageObject({ SOPClassUID: '1.2.840.10008.5.1.4.1.1.66' }), true);
  assert.equal(isNonImageObject({ '00080016': { Value: ['1.2.840.10008.5.1.4.1.1.66'] } }), true);
  assert.equal(isNonImageObject({ Modality: 'MR' }), false);
  assert.equal(isNonImageObject({ SOPClassUID: '1.2.840.10008.5.1.4.1.1.4' }), false);
});

test('expected preview rejections are quiet; auth, timeout, missing data, and server errors remain visible', () => {
  assert.equal(describeRequestFailure(422, true), null);
  for (const status of [401, 403, 404, 429, 500, 502, 504, 0]) {
    assert.ok(describeRequestFailure(status, true)?.message);
  }
});

function browser(fetch) {
  const notifications = [];
  const target = { fetch, location: { href: 'https://preview/ohif/dev', origin: 'https://preview' } };
  installRequestErrors({ services: { uiNotificationService: { show: value => notifications.push(value) } } }, target);
  return { target, notifications };
}

test('fetch failures retain their response, deduplicate notifications, and ignore unrelated traffic', async () => {
  const response = { ok: false, status: 503 };
  const { target, notifications } = browser(async () => response);
  for (let i = 0; i < 100; i++) assert.equal(await target.fetch('/api/dicom-web/studies'), response);
  await target.fetch('https://other/api/dicom-web/studies');
  await target.fetch('/api/projects');
  assert.equal(notifications.length, 1);
  assert.equal(target.__CFNDAP_OHIF_ERRORS__.events.length, 1);
  assert.ok(!JSON.stringify(target.__CFNDAP_OHIF_ERRORS__.events).includes('studies'));
});

test('request cancellation is silent and network errors remain rejected', async () => {
  const canceled = Object.assign(new Error('aborted'), { name: 'AbortError' });
  const { target, notifications } = browser(async () => { throw canceled; });
  await assert.rejects(target.fetch('/api/dicom-web/studies'), error => error === canceled);
  assert.equal(notifications.length, 0);
  const failed = browser(async () => { throw new TypeError('network'); });
  await assert.rejects(failed.target.fetch('/api/dicom-web/studies'));
  assert.equal(failed.notifications.length, 1);
});

test('fetch timeouts remain visible even when their AbortSignal is aborted', async () => {
  const error = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
  const { target, notifications } = browser(async () => { throw error; });
  await assert.rejects(target.fetch('/api/dicom-web/studies', { signal: { aborted: true, reason: error } }));
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].message, /timed out/);
});

test('XHR observes failures, ignores cancellation, and does not duplicate installation', () => {
  class XHR {
    constructor() { this.listeners = new Map(); this.status = 0; }
    open() {}
    addEventListener(type, handler, options) {
      this.listeners.set(type, [...(this.listeners.get(type) || []), { handler, once: options?.once }]);
    }
    removeEventListener(type, handler) {
      this.listeners.set(type, (this.listeners.get(type) || []).filter(item => item.handler !== handler));
    }
    emit(type) {
      for (const item of [...(this.listeners.get(type) || [])]) {
        item.handler();
        if (item.once) this.removeEventListener(type, item.handler);
      }
    }
  }
  const notifications = [];
  const services = { services: { uiNotificationService: { show: value => notifications.push(value) } } };
  const target = { XMLHttpRequest: XHR, location: { href: 'https://preview/ohif/dev', origin: 'https://preview' } };
  installRequestErrors(services, target);
  const wrappedOpen = XHR.prototype.open;
  installRequestErrors(services, target);
  assert.equal(XHR.prototype.open, wrappedOpen);
  const xhr = new XHR();
  xhr.open('GET', '/api/dicom-web/studies');
  xhr.emit('abort'); xhr.emit('loadend');
  assert.equal(notifications.length, 0);
  xhr.open('GET', '/api/dicom-web/studies');
  xhr.status = 403; xhr.emit('loadend');
  assert.equal(notifications.length, 1);
});

const sourceRoot = process.env.CFNDAP_OHIF_SOURCE;
test('actual patched deferred loader retries rejected requests and stores metadata before hydration completes', { skip: !sourceRoot }, async () => {
  const source = fs.readFileSync(path.join(sourceRoot,
    'extensions/default/src/DicomWebDataSource/wado/retrieveMetadataLoaderAsync.js'), 'utf8');
  const begin = source.indexOf('export class DeferredPromise {');
  const end = source.indexOf('/**', begin);
  const DeferredPromise = vm.runInNewContext(`(${source.slice(begin, end).replace('export ', '')})`);
  const loader = new DeferredPromise();
  let attempts = 0;
  let stored = false;
  loader.setProcessFunction(async () => {
    attempts++;
    if (attempts === 1) throw new Error('temporary outage');
    return ['metadata'];
  });
  loader.then(async () => { await Promise.resolve(); stored = true; });
  const first = loader.start();
  assert.equal(loader.start(), first);
  await assert.rejects(first, /temporary outage/);
  assert.equal(stored, false);
  await loader.start();
  assert.equal(attempts, 2);
  assert.equal(stored, true);
});

test('actual patched series thumbnail does not request rendered pixels for raw data', { skip: !sourceRoot }, async () => {
  const source = fs.readFileSync(path.join(sourceRoot, 'extensions/default/src/DicomWebDataSource/index.ts'), 'utf8');
  const begin = source.indexOf('thumbnail: async ({ StudyInstanceUID, SeriesInstanceUID, instanceCount = 1 }');
  const end = source.indexOf('\n        },', begin);
  const callback = source.slice(begin + 'thumbnail: '.length, end) + '\n}';
  let rendered = 0;
  const thumbnail = vm.runInNewContext(`(${callback})`, {
    isNonImageObject, getAuthorizationHeader: () => ({}), dicomWebConfig: { wadoRoot: '/api/dicom-web' },
    qidoDicomWebClient: {
      searchForInstances: async () => [{ '00080016': { Value: ['1.2.840.10008.5.1.4.1.1.66'] }, '00080018': { Value: ['instance'] } }],
      retrieveBulkData: async () => { rendered++; },
    },
  });
  assert.equal(await thumbnail({ StudyInstanceUID: 'study', SeriesInstanceUID: 'series' }), null);
  assert.equal(rendered, 0);
});

test('actual lazy registry clears failed in-flight state and permits a later selection to retry', { skip: !sourceRoot }, async () => {
  const source = fs.readFileSync(path.join(sourceRoot, 'platform/app/src/routes/Mode/defaultRouteInit.ts'), 'utf8');
  const begin = source.indexOf('function installLazySeriesMetadataRegistry()');
  const end = source.indexOf('function installCfndapRuntimeInstrumentation', begin);
  const events = [];
  const target = { dispatchEvent: event => events.push(event.type) };
  const install = vm.runInNewContext(`(${source.slice(begin, end).replaceAll('(window as any)', 'window')})`, {
    window: target, isLazySeriesMetadataEnabled: () => true,
    CustomEvent: class { constructor(type) { this.type = type; } },
  });
  let attempts = 0;
  const registry = install();
  registry.register('study', [{ metadata: { SeriesInstanceUID: 'series' }, start: async () => {
    if (++attempts === 1) throw new Error('unavailable');
    return ['metadata'];
  } }]);
  await assert.rejects(registry.hydrateSeries('series'));
  assert.equal(target.__CFNDAP_OHIF_LAZY_SERIES_METADATA__.getCatalog()[0].hydrating, false);
  await registry.hydrateSeries('series');
  assert.equal(attempts, 2);
  assert.equal(target.__CFNDAP_OHIF_LAZY_SERIES_METADATA__.getCatalog()[0].hydrated, true);
  assert.ok(events.includes('cfndap:series-metadata-hydration-failed'));
});

test('actual image-load handler reports decoding failures, tolerates absent default handler and ignores cancellation', { skip: !sourceRoot }, () => {
  const source = fs.readFileSync(path.join(sourceRoot, 'extensions/cornerstone/src/init.tsx'), 'utf8').replaceAll('\r\n', '\n');
  const begin = source.indexOf('  const imageLoadFailedHandler = ');
  const end = source.indexOf('\n\n  eventTarget.addEventListener', begin);
  const reports = [];
  const handler = vm.runInNewContext(`${source.slice(begin, end).replaceAll('(window as any)', 'window')}\nimageLoadFailedHandler`, {
    window: { __CFNDAP_OHIF_ERRORS__: { report: entry => reports.push(entry) } },
    errorHandler: { getHTTPErrorHandler: () => null },
  });
  handler({ detail: { error: new Error('decode failed') } });
  assert.equal(reports[0].key, 'image-data');
  handler({ detail: { error: { status: 403 } } });
  assert.equal(reports[1].status, 403);
  handler({ detail: { error: { name: 'AbortError' } } });
  assert.equal(reports.length, 2);
});
