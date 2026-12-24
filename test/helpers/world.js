// -----------------------------------------------------------------------------
// A test world: a fake SmartEVSE (a real HTTP server), the SDK's fake Gladys,
// and the very same wiring as index.js (src/app.js). The integration's own
// logs are silent unless LOG_LEVEL is set (LOG_LEVEL=debug npm test shows
// them).
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../../src/app.js';
import { SCENARIOS, startFakeSmartEvse } from './fakeSmartEvse.js';

process.env.LOG_LEVEL ??= 'silent';

export const SERIAL = '10017';

/**
 * @param {object} [options]
 * @param {string} [options.scenario] key of SCENARIOS
 * @param {object} [options.config] extra config values
 * @param {boolean} [options.create] add the discovered device to Gladys
 * @param {boolean} [options.timers]
 * @param {object[]} [options.devices] devices already created in Gladys
 */
export async function createWorld({
  scenario = 'charging',
  config = {},
  create = true,
  timers = false,
  devices = [],
} = {}) {
  const evse = await startFakeSmartEvse(SCENARIOS[scenario]);
  const gladys = createFakeGladys({
    config: { host: `${evse.host}:${evse.port}`, ...config },
    devices,
  });
  const hub = registerHandlers(gladys, { timers, timeoutMs: 400 });
  await gladys.connect();
  if (create) {
    for (const device of gladys.fake.discoveredDevices) {
      await gladys.fake.deviceCreated(device);
    }
  }
  return {
    gladys,
    hub,
    evse,
    fake: gladys.fake,
    get device() {
      return gladys.fake.discoveredDevices.at(-1);
    },
    /** The EVSE moves to another scenario, read at once. */
    async moveTo(next, patch) {
      evse.load(SCENARIOS[next]);
      if (patch) {
        evse.set(patch);
      }
      await hub.cycle({ force: true });
    },
    async stop() {
      hub.stop();
      await gladys.disconnect();
      await evse.close();
    },
  };
}

/** The last state Gladys received for a feature key of the EVSE. */
export function lastState(world, key, serial = SERIAL) {
  return world.fake.lastState(world.gladys.externalIds('evse', serial).feature(key));
}

/** Capture the log lines (console, as the SDK logger writes) at a level. */
export function captureLogs(t, level = 'info') {
  const previous = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = level;
  const lines = [];
  const record = (...args) => lines.push(args.map(String).join(' '));
  for (const method of ['log', 'error', 'warn', 'info', 'debug']) {
    t.mock.method(console, method, record);
  }
  t.after(() => {
    process.env.LOG_LEVEL = previous;
  });
  return lines;
}

/** Wait for a condition, without timers (tests may mock them). */
export async function waitFor(condition, what = 'condition', tries = 2000) {
  for (let i = 0; i < tries; i += 1) {
    if (await condition()) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`timed out waiting for ${what}`);
}
