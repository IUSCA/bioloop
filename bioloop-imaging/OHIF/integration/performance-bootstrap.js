(function applyCfndapPerformanceSettings() {
  'use strict';

  var settings = window.CFNDAP_OHIF_DEPLOYMENT_SETTINGS;
  var flags = {
    cfndap_ohif_virtual_sidebar: settings.virtualSidebar,
    cfndap_ohif_lazy_series_metadata: settings.lazyMetadata,
    cfndap_ohif_lazy_series_initial_limit: settings.initialSeriesLimit,
    cfndap_ohif_auto_evict_inactive_series: settings.autoEviction,
    // Cache eviction runs independently of verbose performance diagnostics.
    cfndap_ohif_debug: settings.debug,
  };
  var status = { settings: flags, applied: false, storageAvailable: true };
  try {
    var storage = window.localStorage;
    Object.keys(flags).forEach(function (key) {
      // Deployment choices override previous experimental browser settings, including 0.
      if (storage.getItem(key) !== flags[key]) storage.setItem(key, flags[key]);
    });
    status.applied = true;
  } catch (error) {
    status.storageAvailable = false;
    console.warn('[CFNDAP OHIF] Unable to apply performance settings: browser storage is unavailable.');
  }
  window.CFNDAP_OHIF_PERFORMANCE = status;
})();
