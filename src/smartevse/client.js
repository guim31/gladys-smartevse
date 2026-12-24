// -----------------------------------------------------------------------------
// HTTP client of the SmartEVSE REST API (firmware 3.x, no authentication).
//
// GET  /settings                      everything the EVSE knows
// POST /settings?mode=<0-4>           OFF, NORMAL, SOLAR, SMART, PAUSE
// POST /settings?override_current=<dA> NORMAL and SMART modes only; 0 = none
//
// Since 3.6 the web server (Mongoose) follows the HTTP standard: a POST
// carries a body, even an empty one, or the EVSE waits for it until it times
// out. The answer of a POST only echoes what was accepted ("Value not
// allowed!" otherwise), and some refusals are silent (Smart and Solar need a
// mains meter: setMode returns without a word), so every command is read
// back with a GET.
// -----------------------------------------------------------------------------

import { MODES, looksLikeSettings, parseSettings } from './model.js';

/** A failure talking to the EVSE. `kind` selects the message (src/i18n.js). */
export class SmartEvseError extends Error {
  /**
   * @param {'unreachable'|'timeout'|'http'|'invalid'|'no_serial'|'refused'|'not_applied'|'needs_mains_meter'|'override_mode'|'node'} kind
   * @param {string} message
   */
  constructor(kind, message) {
    super(message);
    this.name = 'SmartEvseError';
    this.kind = kind;
  }
}

const NOT_ALLOWED = 'Value not allowed!';
const MAX_BODY = 64 * 1024;

export class SmartEvseClient {
  /**
   * @param {object} options
   * @param {string} options.host host name or IP address
   * @param {number} [options.port]
   * @param {number} [options.timeoutMs]
   * @param {typeof fetch} [options.fetch] test seam
   */
  constructor({ host, port = 80, timeoutMs = 5000, fetch: fetchImpl = globalThis.fetch }) {
    this.host = host;
    this.port = port;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
    const bracketed = host.includes(':') ? `[${host}]` : host;
    this.base = `http://${bracketed}${port === 80 ? '' : `:${port}`}`;
    this.label = port === 80 ? host : `${host}:${port}`;
  }

  async request(method, query = '') {
    let response;
    try {
      response = await this.fetch(`${this.base}/settings${query}`, {
        method,
        // An empty body: Mongoose waits for one on a POST (REST_API.md).
        body: method === 'POST' ? '' : undefined,
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'error',
      });
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new SmartEvseError('timeout', `no answer within ${this.timeoutMs} ms`);
      }
      const code = err?.cause?.code ?? err?.code ?? err?.message;
      throw new SmartEvseError('unreachable', `connection failed (${code})`);
    }
    let text;
    try {
      text = await response.text();
    } catch (err) {
      throw new SmartEvseError(
        'unreachable',
        `connection lost (${err?.cause?.code ?? err?.message})`,
      );
    }
    if (!response.ok) {
      throw new SmartEvseError('http', `HTTP ${response.status}`);
    }
    if (text.length > MAX_BODY) {
      throw new SmartEvseError('invalid', 'answer too large');
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new SmartEvseError('invalid', 'the answer is not JSON');
    }
  }

  /** GET /settings, parsed. */
  async read() {
    const json = await this.request('GET');
    if (!looksLikeSettings(json)) {
      throw new SmartEvseError('invalid', 'the answer is not the /settings of a SmartEVSE');
    }
    const snapshot = parseSettings(json);
    if (!snapshot.serial) {
      throw new SmartEvseError('no_serial', 'the answer gives no serial number');
    }
    return snapshot;
  }

  /**
   * Switch the mode, then read it back.
   * @param {'off'|'normal'|'solar'|'smart'|'pause'} mode
   * @returns {Promise<object>} the snapshot read back
   */
  async setMode(mode) {
    const id = MODES.indexOf(mode);
    if (id < 0) {
      throw new SmartEvseError('refused', `unknown mode ${mode}`);
    }
    const answer = await this.request('POST', `?mode=${id}`);
    if (answer?.mode === NOT_ALLOWED) {
      throw new SmartEvseError('refused', `mode ${mode} refused`);
    }
    const snapshot = await this.read();
    if (snapshot.mode !== mode) {
      // setMode() returns silently without a mains meter, except for NORMAL.
      throw new SmartEvseError(
        ['smart', 'solar'].includes(mode) && !snapshot.hasMainsMeter
          ? 'needs_mains_meter'
          : 'not_applied',
        `mode ${mode} not applied (still ${snapshot.mode})`,
      );
    }
    return snapshot;
  }

  /**
   * Set the override current (0 = none), then read it back.
   * @param {number} amps one decimal at most
   */
  async setOverrideCurrent(amps) {
    const deciAmps = Math.round(amps * 10);
    const answer = await this.request('POST', `?override_current=${deciAmps}`);
    if (!answer || !('override_current' in answer)) {
      // The firmware only looks at the parameter in NORMAL and SMART modes.
      throw new SmartEvseError('override_mode', 'override current ignored in this mode');
    }
    if (answer.override_current === NOT_ALLOWED) {
      throw new SmartEvseError('refused', `override current ${amps} A refused`);
    }
    const snapshot = await this.read();
    if (Math.round((snapshot.overrideCurrent ?? -1) * 10) !== deciAmps) {
      throw new SmartEvseError('not_applied', `override current ${amps} A not applied`);
    }
    return snapshot;
  }
}
