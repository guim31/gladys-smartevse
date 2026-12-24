// -----------------------------------------------------------------------------
// Consistency checks between `gladys-assistant-integration.json` and the code.
// The manifest is validated by the store indexer, but nothing there can know
// which handlers the code actually registers — these tests keep both in sync.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ACTIONS } from '../src/app.js';
import { DEFAULT_CONFIG, LANGUAGES, POLL_INTERVALS } from '../src/config.js';
import { SCENE_TRIGGER_KEYS, WIDGET_KEY } from '../src/hub.js';
import { SCENE_ACTIONS } from '../src/scenes.js';
import { MODES, parseSettings } from '../src/smartevse/model.js';
import { WIDGET_SETTINGS_DEFAULTS, buildEvseContent } from '../src/widgets.js';
import { SCENARIOS } from './helpers/fakeSmartEvse.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

const keysOf = (list) => (list ?? []).map((entry) => entry.key);

const allFields = [
  ...(manifest.config_schema ?? []),
  ...[
    ...(manifest.actions ?? []),
    ...(manifest.scene_triggers ?? []),
    ...(manifest.scene_actions ?? []),
  ].flatMap((item) => item.fields ?? []),
  ...(manifest.widgets ?? []).flatMap((widget) => widget.settings ?? []),
];

function minGladysVersion() {
  const match = manifest.gladys_version.match(/>=\s*(\d+)\.(\d+)\.(\d+)/);
  assert.ok(match, 'gladys_version must declare a minimum version');
  return match.slice(1).map(Number);
}

function isAtLeast(version, required) {
  for (let i = 0; i < required.length; i += 1) {
    if (version[i] !== required[i]) {
      return version[i] > required[i];
    }
  }
  return true;
}

test('identity: name, image, energy category, local transport', () => {
  assert.equal(manifest.type, 'device');
  assert.equal(manifest.name, 'SmartEVSE');
  assert.deepEqual(manifest.categories, ['energy']);
  // The REST API on the local network, no cloud at all.
  assert.deepEqual(manifest.transports, ['local']);
  assert.equal(manifest.docker_image, `ghcr.io/guim31/gladys-smartevse:${manifest.version}`);
  assert.equal(
    manifest.cover_image,
    'https://raw.githubusercontent.com/guim31/gladys-smartevse/main/cover.png',
  );
});

test('Gladys 5.2.0 at least: charging-station features and the widget form button (#3168)', async () => {
  const gladys = createFakeGladys({});
  const content = buildEvseContent({
    gladys,
    evse: { online: true, shape: { hasMeter: true }, snapshot: parseSettings(SCENARIOS.charging) },
    serial: 'X',
    language: 'en',
  });
  assert.equal(content.components.filter((c) => c.action?.fields).length, 1);
  assert.ok(
    isAtLeast(minGladysVersion(), [5, 2, 0]),
    `gladys_version must be >=5.2.0, got "${manifest.gladys_version}"`,
  );
});

test('the manifest version is the package version, and the image is tagged with it', () => {
  assert.equal(manifest.version, pkg.version, 'manifest version must match package.json');
  assert.ok(manifest.docker_image.endsWith(`:${manifest.version}`));
});

test('every manifest action has a handler, and vice versa', () => {
  assert.deepEqual(keysOf(manifest.actions), ACTIONS);
  // An action applies no default and cannot fill a secret (Gladys#3154, #3155).
  for (const action of manifest.actions) {
    for (const field of action.fields ?? []) {
      assert.notEqual(field.type, 'secret');
    }
  }
});

test('scene actions, scene triggers and widgets match the code', () => {
  assert.deepEqual(keysOf(manifest.scene_actions).sort(), Object.keys(SCENE_ACTIONS).sort());
  assert.deepEqual(keysOf(manifest.scene_triggers), SCENE_TRIGGER_KEYS);
  assert.deepEqual(keysOf(manifest.widgets), [WIDGET_KEY]);

  const mode = manifest.scene_actions[0].fields.find((f) => f.key === 'mode');
  assert.deepEqual(
    mode.options.map((o) => o.value),
    MODES,
  );

  const settings = manifest.widgets[0].settings;
  assert.deepEqual(keysOf(settings), Object.keys(WIDGET_SETTINGS_DEFAULTS));
  for (const field of settings) {
    assert.equal(field.default, WIDGET_SETTINGS_DEFAULTS[field.key], field.key);
  }

  // The event data the hub sends: device (filter), charger (+ session energy).
  for (const trigger of manifest.scene_triggers) {
    assert.deepEqual(keysOf(trigger.fields), ['device']);
    assert.ok(keysOf(trigger.variables).includes('charger'));
  }
  for (const key of ['charge_finished', 'vehicle_unplugged']) {
    const trigger = manifest.scene_triggers.find((t) => t.key === key);
    assert.deepEqual(keysOf(trigger.variables), ['energy_kwh', 'charger']);
  }
});

test('config_schema defaults stay consistent with DEFAULT_CONFIG', () => {
  const stored = manifest.config_schema.filter((f) => f.type !== 'section');
  assert.deepEqual(stored.map((f) => f.key).sort(), Object.keys(DEFAULT_CONFIG).sort());
  for (const field of stored) {
    assert.equal(DEFAULT_CONFIG[field.key], field.default, field.key);
    if (field.type === 'number') {
      // Rendered without `step`: integer min and default only.
      assert.ok(Number.isInteger(field.min) && Number.isInteger(field.default), field.key);
    }
  }
  const language = manifest.config_schema.find((f) => f.key === 'language');
  assert.deepEqual(
    language.options.map((o) => o.value),
    LANGUAGES,
  );
  assert.equal(language.default, 'fr');
  const interval = manifest.config_schema.find((f) => f.key === 'poll_interval');
  assert.deepEqual(
    interval.options.map((o) => o.value),
    POLL_INTERVALS,
  );
});

test('section fields are purely presentational', () => {
  const sections = manifest.config_schema.filter((f) => f.type === 'section');
  assert.ok(sections.length > 0);
  for (const section of sections) {
    assert.equal(section.required, undefined);
    assert.equal(section.default, undefined);
    assert.ok(!(section.key in DEFAULT_CONFIG));
    for (const link of section.links ?? []) {
      assert.match(link.url, /^https:\/\//);
    }
  }
});

test('dynamic selects declare the devices source and no static options', () => {
  const dynamic = allFields.filter((f) => f.source !== undefined);
  assert.equal(dynamic.length, 3);
  for (const field of dynamic) {
    assert.equal(field.source, 'devices');
    assert.equal(field.options, undefined);
  }
});

test('the catalog description holds 10 to 100 characters per language', () => {
  for (const [lang, text] of Object.entries(manifest.description)) {
    assert.ok(text.length >= 10 && text.length <= 100, `description.${lang}: ${text.length}`);
  }
});

test('placeholders are multi-language objects, with documentation addresses only', () => {
  const withPlaceholder = allFields.filter((f) => f.placeholder !== undefined);
  assert.ok(withPlaceholder.length > 0);
  for (const field of withPlaceholder) {
    assert.equal(typeof field.placeholder, 'object');
    for (const text of Object.values(field.placeholder)) {
      // The repository is public: example addresses come from 192.0.2.0/24.
      for (const ip of text.match(/\d+\.\d+\.\d+\.\d+/g) ?? []) {
        assert.match(ip, /^192\.0\.2\./, `${field.key}: ${ip}`);
      }
    }
  }
});
