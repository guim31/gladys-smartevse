// -----------------------------------------------------------------------------
// From the /settings bodies of the firmware to the values Gladys shows.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHARGING_STATE,
  CONNECTOR_STATUS,
  chargingState,
  connectorStatus,
  errorKey,
  looksLikeSettings,
  parseSettings,
  stateKey,
} from '../src/smartevse/model.js';
import { SCENARIOS } from './helpers/fakeSmartEvse.js';

const snap = (name) => parseSettings(SCENARIOS[name]);

test('every scenario is a SmartEVSE /settings body', () => {
  for (const [name, body] of Object.entries(SCENARIOS)) {
    assert.ok(looksLikeSettings(body), name);
  }
  assert.equal(looksLikeSettings({ evse: {}, settings: {} }), false);
  assert.equal(looksLikeSettings([]), false);
  assert.equal(looksLikeSettings('<html>'), false);
});

test('a charge in progress: deci-amperes, watts, Wh to kWh', () => {
  const s = snap('charging');
  assert.equal(s.serial, '10017');
  assert.equal(s.firmware, 'v3.11.4');
  assert.equal(s.mode, 'smart');
  assert.equal(s.plugged, true);
  assert.equal(s.chargeCurrent, 16);
  assert.equal(s.overrideCurrent, 0);
  assert.deepEqual(s.currents, [10.7, 10.6, 10.6]);
  assert.equal(s.power, 7350);
  assert.equal(s.sessionWh, 3250);
  assert.equal(s.totalWh, 1237817);
  assert.equal(s.minCurrent, 6);
  assert.equal(s.maxCurrent, 16);
  assert.equal(chargingState(s), CHARGING_STATE.CHARGING);
  assert.equal(connectorStatus(s), CONNECTOR_STATUS.OCCUPIED);
  assert.equal(stateKey(s), 'charging');
  assert.equal(errorKey(s), 'none');
});

test('older firmware: serial from the default MQTT prefix, energies in kWh', () => {
  const s = snap('old_firmware');
  assert.equal(s.serial, '10042');
  assert.equal(s.mode, 'off');
  assert.equal(s.totalWh, 5670100);
  assert.equal(s.sessionWh, 0);
  assert.equal(connectorStatus(s), CONNECTOR_STATUS.UNAVAILABLE);
  // A custom prefix and no serialnr: no id to build the device on.
  const custom = structuredClone(SCENARIOS.old_firmware);
  custom.mqtt.topic_prefix = 'garage/evse';
  assert.equal(parseSettings(custom).serial, null);
});

test('without EV meter, no power and no energy (the firmware reports zeros)', () => {
  const s = snap('no_meter');
  assert.equal(s.hasMeter, false);
  assert.equal(s.power, null);
  assert.equal(s.sessionWh, null);
  assert.equal(s.totalWh, null);
  assert.deepEqual(s.currents, [null, null, null]);
  assert.equal(s.hasMainsMeter, false);
  assert.equal(s.maxCurrent, 32);
});

test('charging states, aligned on OCPP', () => {
  assert.equal(chargingState(snap('idle')), CHARGING_STATE.IDLE);
  // charged_wh still holds the previous session: it says nothing here.
  assert.equal(snap('plugged').sessionWh, 12500);
  assert.equal(chargingState(snap('plugged')), CHARGING_STATE.EV_CONNECTED);
  // B after a charge: the car stopped by itself.
  assert.equal(chargingState(snap('finished'), true), CHARGING_STATE.PAUSED_BY_VEHICLE);
  // B1 with no solar power: the EVSE holds the charge.
  assert.equal(chargingState(snap('solar_waiting')), CHARGING_STATE.PAUSED_BY_CHARGER);
  assert.equal(stateKey(snap('solar_waiting')), 'no_power');
  const off = parseSettings({ ...SCENARIOS.plugged, mode: 'OFF', mode_id: 0 });
  assert.equal(chargingState(off), CHARGING_STATE.PAUSED_BY_CHARGER);
});

test('an error hidden behind "No Power Available" is read from the state text', () => {
  const s = snap('rcm_no_power');
  assert.equal(s.errorId, 5);
  assert.equal(s.noPower, false);
  assert.equal(errorKey(s), 'rcm_tripped');
  assert.equal(connectorStatus(s), CONNECTOR_STATUS.FAULTED);
  assert.equal(snap('solar_waiting').errorId, 0);
  const unknown = structuredClone(SCENARIOS.rcm_no_power);
  unknown.evse.state = 'Charging Stopped - Multiple Errors';
  assert.equal(errorKey(parseSettings(unknown)), 'multiple');
});

test('a floating pilot (B1, C1) says nothing about the cable', () => {
  assert.equal(snap('pilot_floating').plugged, null);
  assert.equal(snap('idle').plugged, false);
});

test('connector status: fault first, then plugged, then the mode', () => {
  assert.equal(connectorStatus(snap('idle')), CONNECTOR_STATUS.AVAILABLE);
  assert.equal(connectorStatus(snap('off')), CONNECTOR_STATUS.UNAVAILABLE);
  assert.equal(connectorStatus(snap('error')), CONNECTOR_STATUS.FAULTED);
  assert.equal(errorKey(snap('error')), 'temperature');
  assert.equal(errorKey({ errorId: 12 }), 'multiple');
});

test('state keys of every firmware state', () => {
  const keys = Array.from({ length: 16 }, (_, stateId) =>
    stateKey({ stateId, plugged: true, noPower: false }),
  );
  assert.deepEqual(keys, [
    'ready',
    'connected',
    'charging',
    'charging',
    'negotiating',
    'negotiating',
    'negotiating',
    'negotiating',
    'negotiating',
    'stopped',
    'stopped',
    'modem',
    'modem',
    'modem',
    'modem',
    'unknown',
  ]);
});
