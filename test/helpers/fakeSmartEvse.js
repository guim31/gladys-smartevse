// -----------------------------------------------------------------------------
// A fake SmartEVSE v3: a real HTTP server that answers GET and POST /settings
// like the firmware does (dingo35/SmartEVSE-3.5, src/esp32.cpp handle_URI),
// from the anonymized bodies of test/fixtures/smartevse-settings.json.
//
// What it reproduces of the firmware, since the integration relies on it:
// - chunked JSON answers (Mongoose, Transfer-Encoding: chunked);
// - POST ?mode=: 0 OFF and 4 PAUSE set the access status, 1-3 the mode;
//   setMode() returns silently without a mains meter unless NORMAL, and the
//   answer still echoes the mode; other values answer "Value not allowed!";
//   SOLAR clears the override current;
// - POST ?override_current=: looked at only in NORMAL and SMART (internal
//   mode), 0 or between current_min and current_max x 10, not on a node;
// - a POST without body hangs, like Mongoose waiting for one.
// -----------------------------------------------------------------------------

import http from 'node:http';
import { readFileSync } from 'node:fs';

const fixtures = JSON.parse(
  readFileSync(new URL('../fixtures/smartevse-settings.json', import.meta.url), 'utf8'),
);

/** Deep merge; a null in the patch removes the key. */
function merge(base, patch) {
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === null) {
      delete out[key];
    } else if (value && typeof value === 'object' && !Array.isArray(value) && out[key]) {
      out[key] = merge(out[key], value);
    } else {
      out[key] = structuredClone(value);
    }
  }
  return out;
}

/** Every /settings body, by scenario name. */
export const SCENARIOS = {
  ...Object.fromEntries(
    Object.entries(fixtures.scenarios).map(([name, patch]) => [name, merge(fixtures.base, patch)]),
  ),
  old_firmware: structuredClone(fixtures.old_firmware),
};

// Internal mode (evse.mode) by mode_id, and back.
const INTERNAL = { 1: 0, 2: 2, 3: 1 };
const MODE_NAMES = ['OFF', 'NORMAL', 'SOLAR', 'SMART', 'PAUSE'];

/**
 * @param {object} settings a /settings body (copied)
 * @returns {Promise<{ host: string, port: number, settings: object, requests: string[], load: Function, set: Function, close: Function, behaviour: object }>}
 */
export async function startFakeSmartEvse(settings, { port = 0, host = '127.0.0.1' } = {}) {
  const state = {
    settings: structuredClone(settings),
    requests: [],
    // 'normal' | 'down' (HTTP 500) | 'garbage' (not JSON) | 'hang' (no answer)
    behaviour: 'normal',
    // A mode change the firmware takes but does not keep (read-back test).
    ignoreWrites: false,
  };

  function handlePost(url) {
    const s = state.settings;
    const answer = {};
    const params = url.searchParams;
    if (params.has('mode')) {
      const value = params.get('mode');
      const id = Number.parseInt(value, 10);
      if (![0, 1, 2, 3, 4].includes(id)) {
        answer.mode = 'Value not allowed!';
      } else {
        answer.mode = value;
        const hasMains = s.settings.mains_meter !== 'Disabled';
        if (state.ignoreWrites) {
          // accepted, not kept
        } else if (id === 0 || id === 4) {
          s.mode_id = id;
          s.mode = MODE_NAMES[id];
          s.evse.access = id === 0 ? 0 : 2;
        } else if (id === 1 || hasMains || (s.evse.loadbl ?? 0) >= 2) {
          s.evse.mode = INTERNAL[id];
          s.mode_id = id;
          s.mode = MODE_NAMES[id];
          s.evse.access = 1;
          if (id === 2) {
            s.settings.override_current = 0;
          }
        }
      }
    }
    if (params.has('override_current') && [0, 1].includes(s.evse.mode)) {
      const current = Number.parseInt(params.get('override_current'), 10) || 0;
      const { current_min: min, current_max: max } = s.settings;
      if (
        (s.evse.loadbl ?? 0) < 2 &&
        (current === 0 || (current >= min * 10 && current <= max * 10))
      ) {
        if (!state.ignoreWrites) {
          s.settings.override_current = current;
        }
        answer.override_current = current;
      } else {
        answer.override_current = 'Value not allowed!';
      }
    }
    return answer;
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://evse');
    state.requests.push(`${req.method} ${url.pathname}${url.search}`);
    if (state.behaviour === 'hang') {
      return; // never answers
    }
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      // Two chunks, like the firmware's MgChunkPrint.
      const half = Math.floor(body.length / 2);
      res.write(body.slice(0, half));
      res.end(body.slice(half));
    };
    if (state.behaviour === 'down') {
      send(500, '{"error":"busy"}');
      return;
    }
    if (url.pathname !== '/settings') {
      send(404, '{}');
      return;
    }
    if (req.method === 'GET') {
      send(
        200,
        state.behaviour === 'garbage' ? '<html>router</html>' : JSON.stringify(state.settings),
      );
      return;
    }
    if (req.method === 'POST') {
      const declared =
        req.headers['content-length'] !== undefined || req.headers['transfer-encoding'];
      if (!declared) {
        return; // Mongoose waits for the body until the client gives up
      }
      req.resume();
      req.on('end', () => send(200, JSON.stringify(handlePost(url))));
      return;
    }
    send(405, '{}');
  });

  await new Promise((resolve) => server.listen(port, host, resolve));
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  return {
    host,
    port: server.address().port,
    get settings() {
      return state.settings;
    },
    requests: state.requests,
    /** Load another scenario (the EVSE moves on). */
    load(next) {
      state.settings = structuredClone(next);
    },
    /** Patch the current body. */
    set(patch) {
      state.settings = merge(state.settings, patch);
    },
    behave(behaviour) {
      state.behaviour = behaviour;
    },
    ignoreWrites(value = true) {
      state.ignoreWrites = value;
    },
    async close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
