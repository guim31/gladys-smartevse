import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, isConfigured, normalizeConfig, pollIntervalMs } from '../src/config.js';

test('defaults: nothing configured, 10 s, French names', () => {
  const config = normalizeConfig({});
  assert.equal(isConfigured(config), false);
  assert.equal(pollIntervalMs(config), 10000);
  assert.equal(config.language, 'fr');
  assert.deepEqual(normalizeConfig(null).poll_interval, DEFAULT_CONFIG.poll_interval);
});

test('a pasted URL is forgiven: scheme, path and port', () => {
  assert.deepEqual(
    (({ host, port }) => ({ host, port }))(
      normalizeConfig({ host: ' http://192.0.2.30/settings ' }),
    ),
    { host: '192.0.2.30', port: 80 },
  );
  const withPort = normalizeConfig({ host: 'SmartEVSE-10017.local:8080' });
  assert.equal(withPort.host, 'smartevse-10017.local');
  assert.equal(withPort.port, 8080);
});

test('an invalid address is reported, credentials hidden', () => {
  assert.equal(normalizeConfig({ host: 'evse box' }).invalidHost, 'evse box');
  assert.equal(normalizeConfig({ host: 'user:pass@evse' }).invalidHost, '***');
  assert.equal(normalizeConfig({ host: 'user:pass@evse' }).host, '');
});

test('unknown interval or language fall back to the defaults', () => {
  const config = normalizeConfig({ poll_interval: '5', language: 'it' });
  assert.equal(config.poll_interval, '10');
  assert.equal(config.language, 'fr');
  assert.equal(normalizeConfig({ poll_interval: '60' }).poll_interval, '60');
});
