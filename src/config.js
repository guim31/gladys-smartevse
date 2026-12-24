// -----------------------------------------------------------------------------
// Integration configuration.
//
// Filled in by the user in Gladys, from the `config_schema` of
// `gladys-assistant-integration.json`. The defaults MUST match the manifest
// `default` values (test/manifest.test.js checks it).
// -----------------------------------------------------------------------------

export const LANGUAGES = ['en', 'fr', 'de', 'es'];

/** Refresh intervals offered by the form, in seconds (manifest select values). */
export const POLL_INTERVALS = ['10', '15', '30', '60'];

export const DEFAULT_CONFIG = {
  host: '',
  poll_interval: '10',
  language: 'fr',
};

// An IPv4 address or a host name. No scheme, no path, no credentials.
const HOST_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

/**
 * Merge the user config with the defaults and derive what the code uses.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const merged = { ...DEFAULT_CONFIG, ...(raw ?? {}) };
  // Forgive a pasted "http://", a trailing "/settings" or "/", and ":8080".
  let host = String(merged.host ?? '')
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/\/.*$/, '');
  let port = 80;
  const withPort = host.match(/^(.*):(\d{1,5})$/);
  if (withPort) {
    host = withPort[1];
    const number = Number(withPort[2]);
    port = number >= 1 && number <= 65535 ? number : 80;
  }
  const valid = host === '' || HOST_PATTERN.test(host);
  return {
    host: valid ? host.toLowerCase() : '',
    invalidHost: valid ? null : host.includes('@') ? '***' : host.slice(0, 60),
    port,
    poll_interval: POLL_INTERVALS.includes(String(merged.poll_interval))
      ? String(merged.poll_interval)
      : DEFAULT_CONFIG.poll_interval,
    language: LANGUAGES.includes(merged.language) ? merged.language : DEFAULT_CONFIG.language,
  };
}

/** The refresh interval, in milliseconds. */
export function pollIntervalMs(config) {
  return Number(config.poll_interval) * 1000;
}

export function isConfigured(config) {
  return config.host !== '';
}
