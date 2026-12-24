// -----------------------------------------------------------------------------
// The integration end to end: the fake SmartEVSE (HTTP), the SDK's fake
// Gladys and the wiring of index.js.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEATURE } from '../src/devices.js';
import { HEARTBEAT_MS } from '../src/hub.js';
import { CHARGING_STATE } from '../src/smartevse/model.js';
import { SERIAL, captureLogs, createWorld, lastState, waitFor } from './helpers/world.js';

const featureOf = (world, key) =>
  world.device.features.find((f) => f.external_id.endsWith(`:${key}`));

test('discovers the EVSE and publishes its states once added', async (t) => {
  const world = await createWorld({ scenario: 'charging', create: false });
  t.after(() => world.stop());
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  const device = world.device;
  assert.equal(device.external_id, world.gladys.externalIds('evse', SERIAL).device);
  assert.equal(device.should_poll, true);
  assert.equal(device.poll_frequency, 10000);
  assert.equal(world.fake.states.length, 0, 'nothing sent for a device Gladys does not have');

  await world.fake.deviceCreated(device);
  assert.equal(lastState(world, FEATURE.MODE), 'smart');
  assert.equal(lastState(world, FEATURE.CHARGING_STATE), CHARGING_STATE.CHARGING);
  assert.equal(lastState(world, FEATURE.PLUGGED), 1);
  assert.equal(lastState(world, FEATURE.POWER), 7350);
  assert.equal(lastState(world, FEATURE.SESSION_ENERGY), 3.25);
  assert.equal(lastState(world, FEATURE.ENERGY_INDEX), 1237.82);
  assert.equal(lastState(world, FEATURE.CHARGE_CURRENT), 16);
  assert.equal(lastState(world, FEATURE.STATE), 'En charge');
  assert.equal(lastState(world, FEATURE.ERROR), 'Aucune');
  assert.equal(lastState(world, FEATURE.ONLINE), 1);
  assert.ok(world.fake.widgetRefreshes.length > 0);
});

test('without EV meter, no meter feature; English names', async (t) => {
  const world = await createWorld({ scenario: 'no_meter', config: { language: 'en' } });
  t.after(() => world.stop());
  const keys = world.device.features.map((f) => f.external_id.split(':').at(-1));
  assert.ok(!keys.includes(FEATURE.POWER) && !keys.includes(FEATURE.ENERGY_INDEX));
  assert.equal(featureOf(world, FEATURE.OVERRIDE_CURRENT).max, 32);
  assert.equal(featureOf(world, FEATURE.MODE).name, 'Mode');
  assert.equal(lastState(world, FEATURE.STATE), 'Charging');
});

test('the hub reads on its own timer, without the core calling onPoll', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const world = await createWorld({ scenario: 'charging', timers: true });
  t.after(() => world.stop());
  assert.equal(world.fake.wsMessages.filter((m) => m.type === 'poll').length, 0);

  world.evse.set({ ev_meter: { import_active_power: 7400 } });
  t.mock.timers.tick(10000);
  await waitFor(() => lastState(world, FEATURE.POWER) === 7400, 'the new power');

  world.evse.set({ ev_meter: { import_active_power: 0 } });
  t.mock.timers.tick(10000);
  await waitFor(() => lastState(world, FEATURE.POWER) === 0, 'the next period');
});

test('onPoll is a fallback: skipped right after a read', async (t) => {
  const world = await createWorld({ scenario: 'idle' });
  t.after(() => world.stop());
  const gets = () => world.evse.requests.filter((r) => r.startsWith('GET')).length;
  const before = gets();
  assert.deepEqual(await world.fake.poll(world.device), { success: true });
  assert.equal(gets(), before);
});

test('only changes are sent, everything again after the heartbeat', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T08:00:00Z') });
  const world = await createWorld({ scenario: 'idle' });
  t.after(() => world.stop());
  const count = () => world.fake.states.length;
  const afterCreate = count();
  await world.hub.cycle({ force: true });
  assert.equal(count(), afterCreate);
  t.mock.timers.tick(HEARTBEAT_MS + 1000);
  await world.hub.cycle({ force: true });
  assert.ok(count() > afterCreate + 10);
});

test('scene triggers: plugged, finished once, unplugged — never on the first read', async (t) => {
  const world = await createWorld({ scenario: 'charging' });
  t.after(() => world.stop());
  assert.equal(world.fake.sceneEvents.length, 0, 'a charge found at startup is no event');

  await world.moveTo('finished');
  await world.moveTo('charging');
  await world.moveTo('finished');
  await world.moveTo('idle');
  await world.moveTo('plugged');
  const device = world.gladys.externalIds('evse', SERIAL).device;
  assert.deepEqual(
    world.fake.sceneEvents.map((e) => [e.key, e.data]),
    [
      ['charge_finished', { device, charger: 'SmartEVSE', energy_kwh: 12.5 }],
      ['vehicle_unplugged', { device, charger: 'SmartEVSE', energy_kwh: 12.5 }],
      ['vehicle_plugged', { device, charger: 'SmartEVSE' }],
    ],
  );
  assert.equal(lastState(world, FEATURE.CHARGING_STATE), CHARGING_STATE.EV_CONNECTED);
});

test('plugged and unplugged without charging: no energy from the previous session', async (t) => {
  const world = await createWorld({ scenario: 'idle' });
  t.after(() => world.stop());
  await world.moveTo('plugged');
  await world.moveTo('idle');
  assert.deepEqual(
    world.fake.sceneEvents.map((e) => [e.key, e.data.energy_kwh]),
    [
      ['vehicle_plugged', undefined],
      ['vehicle_unplugged', 0],
    ],
  );
});

test('a session found at startup: unplugged without a guessed energy', async (t) => {
  const world = await createWorld({ scenario: 'plugged' });
  t.after(() => world.stop());
  await world.moveTo('idle');
  assert.deepEqual(
    world.fake.sceneEvents.map((e) => [e.key, 'energy_kwh' in e.data]),
    [['vehicle_unplugged', false]],
  );
});

test('a floating pilot at startup counts as plugged', async (t) => {
  const world = await createWorld({ scenario: 'pilot_floating' });
  t.after(() => world.stop());
  assert.equal(lastState(world, FEATURE.PLUGGED), 1);
});

test('a floating pilot during B1 is no unplug', async (t) => {
  const world = await createWorld({ scenario: 'charging' });
  t.after(() => world.stop());
  await world.moveTo('pilot_floating');
  assert.equal(lastState(world, FEATURE.PLUGGED), 1);
  await world.moveTo('charging');
  assert.deepEqual(world.fake.sceneEvents, []);
});

test('a read older than the last accepted one is skipped', async (t) => {
  const world = await createWorld({ scenario: 'charging' });
  t.after(() => world.stop());
  const older = { ...world.hub.evse.snapshot, sequence: 0, power: 1 };
  await world.hub.accept(older);
  assert.equal(world.hub.evse.snapshot.power, 7350);
});

test('a charge the EVSE stops (solar, Off) is not a finished charge', async (t) => {
  const world = await createWorld({ scenario: 'charging' });
  t.after(() => world.stop());
  await world.moveTo('solar_waiting');
  await world.moveTo('charging');
  await world.moveTo('plugged', { mode: 'OFF', mode_id: 0 });
  assert.deepEqual(world.fake.sceneEvents, []);
});

test('an unreachable EVSE: offline once, a status object, back online', async (t) => {
  const logs = captureLogs(t, 'info');
  const world = await createWorld({ scenario: 'charging' });
  t.after(() => world.stop());
  world.evse.behave('hang');
  await world.hub.cycle({ force: true });
  await world.hub.cycle({ force: true });
  assert.equal(world.fake.connectionStatus.connected, false);
  assert.match(world.fake.connectionStatus.message.fr, /pas de réponse à temps/);
  assert.equal(typeof world.fake.connectionStatus.message.de, 'string');
  assert.equal(lastState(world, FEATURE.ONLINE), 0);
  assert.equal(lastState(world, FEATURE.CHARGING_STATE), CHARGING_STATE.IDLE);
  assert.equal(lastState(world, FEATURE.STATE), 'Ne répond pas');
  assert.equal(logs.filter((l) => l.includes('no answer within')).length, 1, 'one warning');

  world.evse.behave('normal');
  await world.hub.cycle({ force: true });
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  assert.equal(lastState(world, FEATURE.ONLINE), 1);
  assert.equal(logs.filter((l) => l.includes('answers again')).length, 1);
});

test('a normal cycle writes nothing at info level, and never a secret', async (t) => {
  const world = await createWorld({ scenario: 'charging' });
  t.after(() => world.stop());
  const info = captureLogs(t, 'info');
  await world.moveTo('override');
  await world.hub.cycle({ force: true });
  assert.deepEqual(info, []);
  const debug = captureLogs(t, 'debug');
  await world.hub.cycle({ force: true });
  assert.ok(debug.length > 0);
  assert.ok(!debug.join('\n').includes('example-secret-key'));
});

test('onSetValue: mode and override current, read back and published', async (t) => {
  const world = await createWorld({ scenario: 'charging' });
  t.after(() => world.stop());
  const mode = featureOf(world, FEATURE.MODE);
  assert.deepEqual(await world.fake.setValue(world.device, mode, 'normal'), { success: true });
  await waitFor(() => lastState(world, FEATURE.MODE) === 'normal', 'the mode');

  const override = featureOf(world, FEATURE.OVERRIDE_CURRENT);
  assert.equal(override.max, 16);
  assert.deepEqual(await world.fake.setValue(world.device, override, 10), { success: true });
  await waitFor(() => lastState(world, FEATURE.OVERRIDE_CURRENT) === 10, 'the override');
  assert.equal(world.evse.settings.settings.override_current, 100);

  const refused = await world.fake.setValue(world.device, override, 3);
  assert.equal(refused.success, false);
  const readOnly = await world.fake.setValue(world.device, featureOf(world, FEATURE.POWER), 1);
  assert.equal(readOnly.success, false);
});

test('action test_connection: green with the serial, red when unreachable', async (t) => {
  const world = await createWorld({ scenario: 'idle' });
  t.after(() => world.stop());
  const ok = await world.fake.action('test_connection');
  assert.equal(ok.success, true);
  assert.match(ok.data.message.fr, /SmartEVSE 10017 \(micrologiciel v3\.11\.4\) : connectée/);
  world.evse.behave('garbage');
  const ko = await world.fake.action('test_connection');
  assert.equal(ko.success, false);
  assert.match(ko.error.fr, /pas comme une SmartEVSE v3/);
});

test('action test_connection without address: red', async (t) => {
  const world = await createWorld({ scenario: 'idle', config: { host: '' } });
  t.after(() => world.stop());
  assert.equal(world.fake.discoveredDevices.length, 0);
  assert.equal(world.fake.connectionStatus.connected, false);
  const ack = await world.fake.action('test_connection');
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /Saisissez l’adresse IP/);
});

test('scene action set_mode: green, red without mains meter', async (t) => {
  const world = await createWorld({ scenario: 'charging' });
  t.after(() => world.stop());
  const ok = await world.fake.sceneAction('set_mode', { mode: 'solar' });
  assert.equal(ok.success, true);
  assert.equal(lastState(world, FEATURE.MODE), 'solar');
  const unknown = await world.fake.sceneAction('set_mode', { mode: 'turbo' });
  assert.equal(unknown.success, false);
  assert.match(unknown.error.fr, /Mode inconnu/);

  const bare = await createWorld({ scenario: 'no_meter' });
  t.after(() => bare.stop());
  const ko = await bare.fake.sceneAction('set_mode', { mode: 'smart' });
  assert.equal(ko.success, false);
  assert.match(ko.error.fr, /demandent un compteur réseau/);
  assert.equal(lastState(bare, FEATURE.MODE), 'normal');
});

test('a load-balancing node cannot force the current', async (t) => {
  const world = await createWorld({ scenario: 'override' });
  t.after(() => world.stop());
  await world.moveTo('override', { evse: { loadbl: 2 } });
  const ack = await world.fake.widgetAction('evse', 'set_current', {}, { values: { amps: 8 } });
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /nœud du partage de puissance/);
});

test('Gladys reconnects: same configuration, everything sent again', async (t) => {
  const world = await createWorld({ scenario: 'idle' });
  t.after(() => world.stop());
  const devices = world.fake.discoveredDevices.length;
  await world.gladys.disconnect();
  await world.gladys.connect();
  assert.ok(world.fake.discoveredDevices.length >= devices);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});
