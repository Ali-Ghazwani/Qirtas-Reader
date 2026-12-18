/**
 * Trusted Types policy helpers (CSP require-trusted-types-for 'script').
 * Pure so Node unit tests can cover URL and sanitizer guards without Electron.
 */

const VENDOR_SCRIPT = /^\.\.\/\.\.\/resources\/vendor\/[A-Za-z0-9_./-]+\.js$/;

export function isAllowedVendorScriptUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.includes('\\') || trimmed.includes('\0')) return false;
  if (trimmed.includes('://')) return false;
  if (!VENDOR_SCRIPT.test(trimmed)) return false;
  return !trimmed.slice('../../resources/vendor/'.length).includes('..');
}

export function installTrustedTypes(trustedTypesApi, DOMPurify) {
  if (!trustedTypesApi || typeof trustedTypesApi.createPolicy !== 'function') return null;
  const sanitize = (html) => {
    if (!DOMPurify || typeof DOMPurify.sanitize !== 'function') return '';
    return DOMPurify.sanitize(String(html ?? ''), {
      USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
      ADD_ATTR: ['style', 'id', 'data-target', 'dir', 'lang'],
      // App UI strings need their ids and inline styles (dialogs, dropdowns, palette).
      // Tags that never appear in those templates are forbidden so this default policy
      // cannot become a weaker second pass for an unknown sink: the strict note sanitizer
      // already forbids them, and a form/style/meta/base/link element must never survive.
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'style', 'meta', 'base', 'link'],
      FORBID_ATTR: ['srcdoc', 'formaction'],
    });
  };
  return trustedTypesApi.createPolicy('default', {
    createHTML: (html) => sanitize(html),
    createScriptURL: (url) => {
      if (!isAllowedVendorScriptUrl(url)) throw new TypeError('blocked script URL');
      return url;
    },
  });
}
