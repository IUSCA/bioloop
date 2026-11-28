// CFNDAP selection is a viewing policy, not an authorization boundary.
// Keep derived image objects (SEG/RT*) available; hide reports, presentation objects and PET (PT).
const excludedModalities = new Set(['SR', 'DOC', 'PR', 'KO', 'PT']);
const excludedDescriptions = ['topogram', 'stat', 'phoenix'];
const mrDescriptions = ['mprage', 'flair', 't2'];
const nonImageClasses = ['1.2.840.10008.5.1.4.1.1.66', '1.2.840.10008.5.1.4.1.1.104.1'];

export function isSeriesVisible(series) {
  const modality = String(series.Modality ?? series.modality ?? '').trim().toUpperCase();
  const description = String(series.SeriesDescription ?? series.seriesDescription ?? '').toLowerCase();
  if (excludedModalities.has(modality)) return false;
  if (excludedDescriptions.some(word => description.includes(word))) return false;
  const classes = series.SOPClassesInSeries ?? series.SOPClassUID ?? [];
  const sopClasses = Array.isArray(classes) ? classes : [classes];
  if (sopClasses.length && sopClasses.every(uid => nonImageClasses.includes(String(uid)))) return false;
  return modality !== 'MR' || mrDescriptions.some(word => description.includes(word));
}

export function notifyNoMatchingSeries() {
  if (typeof window === 'undefined') return;
  window.services?.uiNotificationService?.show({
    title: 'No matching series',
    message: 'This study has no series matching the configured imaging filters.',
    type: 'info', duration: 8000, id: 'cfndap-no-matching-series', deduplicationInterval: 30000,
  });
}
