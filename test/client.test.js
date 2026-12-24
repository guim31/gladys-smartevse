// -----------------------------------------------------------------------------
// The HTTP client against the fake SmartEVSE: reads, commands read back, and
// every way the EVSE can fail.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { SmartEvseClient, SmartEvseError } from '../src/smartevse/client.js';
import { SCENARIOS, startFakeSmartEvse } from './helpers/fakeSmartEvse.js';

async function withEvse(t, scenario) {
  const evse = await startFakeSmartEvse(SCENARIOS[scenario]);
  t.after(() => evse.close());
  const client = new SmartEvseClient({ host: evse.host, port: evse.port, timeoutMs: 300 });
  return { evse, client };
}

const rejectsWith = (promise, kind) =>
  assert.rejects(promise, (err) => err instanceof SmartEvseError && err.kind === kind);

test('reads /settings (chunked answer)', async (t) => {
  const { client } = await withEvse(t, 'charging');
  const snapshot = await client.read();
  assert.equal(snapshot.serial, '10017');
  assert.equal(snapshot.power, 7350);
});

test('switches the mode with an empty POST body, and reads it back', async (t) => {
  const { evse, client } = await withEvse(t, 'charging');
  const snapshot = await client.setMode('solar');
  assert.equal(snapshot.mode, 'solar');
  assert.deepEqual(evse.requests.slice(-2), ['POST /settings?mode=2', 'GET /settings']);
  assert.equal((await client.setMode('pause')).mode, 'pause');
  assert.equal((await client.setMode('off')).mode, 'off');
  assert.equal((await client.setMode('normal')).mode, 'normal');
});

test('Smart and Solar without mains meter: silently ignored by the firmware, caught', async (t) => {
  const { client } = await withEvse(t, 'no_meter');
  await rejectsWith(client.setMode('smart'), 'needs_mains_meter');
  await rejectsWith(client.setMode('solar'), 'needs_mains_meter');
  assert.equal((await client.setMode('off')).mode, 'off');
});

test('a command accepted but not kept is a failure', async (t) => {
  const { evse, client } = await withEvse(t, 'charging');
  evse.ignoreWrites();
  await rejectsWith(client.setMode('normal'), 'not_applied');
  await rejectsWith(client.setOverrideCurrent(10), 'not_applied');
});

test('override current: set, cleared, refused out of range or in Solar mode', async (t) => {
  const { client } = await withEvse(t, 'charging');
  assert.equal((await client.setOverrideCurrent(8.5)).overrideCurrent, 8.5);
  assert.equal((await client.setOverrideCurrent(0)).overrideCurrent, 0);
  await rejectsWith(client.setOverrideCurrent(20), 'refused');
  await client.setMode('solar');
  await rejectsWith(client.setOverrideCurrent(10), 'override_mode');
});

test('an unreachable EVSE, a timeout, an HTTP error, another web server', async (t) => {
  const { evse, client } = await withEvse(t, 'idle');
  evse.behave('hang');
  await rejectsWith(client.read(), 'timeout');
  evse.behave('down');
  await rejectsWith(client.read(), 'http');
  evse.behave('garbage');
  await rejectsWith(client.read(), 'invalid');

  // A port nobody listens on.
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  const closed = new SmartEvseClient({ host: '127.0.0.1', port, timeoutMs: 300 });
  await rejectsWith(closed.read(), 'unreachable');
});

test('an answer without serial number is refused (no id for the device)', async (t) => {
  const { evse, client } = await withEvse(t, 'old_firmware');
  evse.set({ mqtt: { topic_prefix: 'garage/evse' } });
  await rejectsWith(client.read(), 'no_serial');
});

test('the address shows the port only when it is not 80', () => {
  assert.equal(new SmartEvseClient({ host: '192.0.2.30' }).base, 'http://192.0.2.30');
  assert.equal(new SmartEvseClient({ host: '192.0.2.30', port: 8080 }).label, '192.0.2.30:8080');
});
