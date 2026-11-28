// Installed once per page. Observe only CFNDAP DICOM traffic; keep native request
// results/rejections intact and never retry uploads, frames, or metadata silently.
export function describeRequestFailure(status, preview = false, timeout = false) {
  if (preview && [400, 406, 415, 422].includes(status)) return null;
  if (status === 401) return { key: 'auth', message: 'Your session has expired. Sign in to CFNDAP again, then reload the viewer.' };
  if (status === 403) return { key: 'access', message: 'You do not have permission to access this imaging data.' };
  if (status === 404) return { key: 'missing', message: 'Imaging data is unavailable. Return to the dataset page and check its viewing status.' };
  if (timeout || status === 504) return { key: 'timeout', message: 'The imaging request timed out. Try selecting the series again, or reload the viewer.' };
  if (status === 0) return { key: 'network', message: 'Unable to reach CFNDAP. Check your network or VPN connection, then try again.' };
  if (status === 429) return { key: 'busy', message: 'The imaging service is busy. Wait a moment before trying again.' };
  if (status >= 500) return { key: 'service', message: 'The imaging service is temporarily unavailable. Please try again later.' };
  if (status >= 400) return { key: 'rejected', message: 'The imaging request was rejected. Return to the dataset page to check its status.' };
  return null;
}

export function isNonImageObject(instance) {
  // Raw Data Storage and Encapsulated PDF cannot be decoded as image previews.
  // Do not classify by Modality (physiological logs can be labelled MR), or by
  // missing Rows alone: optional QIDO fields may be absent for valid images.
  const sopClass = instance?.SOPClassUID ?? instance?.['00080016']?.Value?.[0];
  return ['1.2.840.10008.5.1.4.1.1.66', '1.2.840.10008.5.1.4.1.1.104.1'].includes(sopClass);
}

export function installRequestErrors(servicesManager, target = window) {
  if (target.__CFNDAP_OHIF_ERRORS__) return;
  const recent = new Map();
  const events = [];
  const report = ({ status = 0, preview = false, timeout = false, canceled = false, message, key }) => {
    if (canceled) return;
    const failure = message ? { key: key || 'series', message } : describeRequestFailure(status, preview, timeout);
    if (!failure) return;
    const now = Date.now();
    if (recent.has(failure.key) && now - recent.get(failure.key) < 30000) return;
    recent.set(failure.key, now);
    events.push({ at: now, status, key: failure.key });
    if (events.length > 50) events.shift();
    try {
      servicesManager.services.uiNotificationService?.show({
        title: 'Imaging request failed', message: failure.message, type: 'error',
        duration: 8000, id: `cfndap-request-${failure.key}`, deduplicationInterval: 30000,
      });
    } catch {
      // A notification failure must never turn a successful request into a failure.
    }
  };
  target.__CFNDAP_OHIF_ERRORS__ = { report, events };
  const isDicom = input => {
    try {
      const url = new URL(String(input), target.location.href);
      return url.origin === target.location.origin && /^\/api\/dicom(?:-web)?(?:\/|$)/.test(url.pathname);
    } catch { return false; }
  };
  const isPreview = input => /\/rendered(?:\?|$)/.test(String(input));

  if (target.fetch) {
    const original = target.fetch;
    target.fetch = async function(input, options) {
      const url = input?.url ?? input;
      if (!isDicom(url)) return original.call(this, input, options);
      try {
        const response = await original.call(this, input, options);
        if (!response.ok) report({ status: response.status, preview: isPreview(url) });
        return response;
      } catch (error) {
        const signal = options?.signal ?? input?.signal;
        const timeout = error?.name === 'TimeoutError' || signal?.reason?.name === 'TimeoutError';
        report({ canceled: !timeout && (error?.name === 'AbortError' || signal?.aborted), timeout });
        throw error;
      }
    };
  }
  if (target.XMLHttpRequest) {
    const prototype = target.XMLHttpRequest.prototype;
    const originalOpen = prototype.open;
    prototype.open = function(method, url, ...rest) {
      const result = originalOpen.call(this, method, url, ...rest);
      if (isDicom(url)) {
        let canceled = false;
        let timeout = false;
        const onAbort = () => { canceled = true; };
        const onTimeout = () => { timeout = true; };
        this.addEventListener('abort', onAbort, { once: true });
        this.addEventListener('timeout', onTimeout, { once: true });
        this.addEventListener('loadend', () => {
          this.removeEventListener('abort', onAbort);
          this.removeEventListener('timeout', onTimeout);
          if (this.status === 0 || this.status >= 400) {
            report({ status: this.status, preview: isPreview(url), canceled, timeout });
          }
        }, { once: true });
      }
      return result;
    };
  }
}
