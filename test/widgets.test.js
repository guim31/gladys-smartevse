// -----------------------------------------------------------------------------
// The "evse" dashboard widget: within the core budget, bound to features
// that exist, and its buttons.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { buildDevice, shapeOf } from '../src/devices.js';
import { parseSettings } from '../src/smartevse/model.js';
import { WIDGET_ACTION, buildEvseContent } from '../src/widgets.js';
import { SCENARIOS } from './helpers/fakeSmartEvse.js';
import { createWorld, lastState } from './helpers/world.js';

const LANGS = ['en', 'fr', 'de', 'es'];

test('every scenario, language and setting: valid content, bound to real features', () => {
  const gladys = createFakeGladys({});
  for (const [name, body] of Object.entries(SCENARIOS)) {
    const snapshot = parseSettings(body);
    const evse = {
      serial: snapshot.serial,
      firmware: snapshot.firmware,
      host: '192.0.2.30',
      shape: shapeOf(snapshot),
      snapshot,
      online: true,
    };
    const device = buildDevice(gladys, evse, { language: 'en', poll_interval: '10' });
    const features = new Set(device.features.map((f) => f.external_id));
    for (const language of LANGS) {
      for (const settings of [{}, { show_modes: false, show_current: false }]) {
        for (const online of [true, false]) {
          const content = buildEvseContent({
            gladys,
            evse: { ...evse, online },
            serial: evse.serial,
            language,
            settings,
          });
          const at = `${name}/${language}/${JSON.stringify(settings)}/${online}`;
          assert.deepEqual(validateWidgetContent(content), [], at);
          assert.ok(content.components.length <= 8, at);
          assert.ok(content.components.filter((c) => c.type === 'text').length <= 2, at);
          for (const component of content.components) {
            if (component.device_feature) {
              assert.ok(
                features.has(component.device_feature),
                `${at}: ${component.device_feature}`,
              );
            }
          }
          const keys = content.components.filter((c) => c.action).map((c) => c.action.key);
          assert.equal(new Set(keys).size, keys.length, `${at}: duplicate action key`);
          if (settings.show_modes === false) {
            assert.equal(keys.length, 0, at);
          }
        }
      }
    }
  }
});

test('a button per other mode, Smart and Solar hidden without mains meter', () => {
  const gladys = createFakeGladys({});
  const snapshot = parseSettings(SCENARIOS.no_meter);
  const content = buildEvseContent({
    gladys,
    evse: { online: true, shape: shapeOf(snapshot), snapshot },
    serial: '10017',
    language: 'fr',
  });
  const buttons = content.components.filter((c) => c.type === 'button');
  assert.deepEqual(
    buttons.map((b) => b.action.key),
    [WIDGET_ACTION.OFF, WIDGET_ACTION.SET_CURRENT],
  );
  assert.equal(buttons[0].action.confirm, true);
  assert.ok(buttons.every((b) => b.style === 'secondary'));

  const smart = parseSettings(SCENARIOS.charging);
  const keys = buildEvseContent({
    gladys,
    evse: { online: true, shape: shapeOf(smart), snapshot: smart },
    serial: '10017',
    language: 'en',
  })
    .components.filter((c) => c.type === 'button')
    .map((b) => b.action.key);
  assert.deepEqual(keys, [
    WIDGET_ACTION.NORMAL,
    WIDGET_ACTION.SOLAR,
    WIDGET_ACTION.OFF,
    WIDGET_ACTION.SET_CURRENT,
  ]);
});

test('widget actions: mode and current, green on success and red on failure', async (t) => {
  const world = await createWorld({ scenario: 'charging' });
  t.after(() => world.stop());
  const got = await world.fake.widgetGet('evse', { language: 'fr', settings: {} });
  assert.equal(got.success, true);

  const mode = await world.fake.widgetAction('evse', WIDGET_ACTION.NORMAL, {}, {});
  assert.equal(mode.success, true);
  assert.equal(mode.data.message.fr, 'Mode réglé sur Normal.');
  assert.equal(lastState(world, 'mode'), 'normal');

  const set = await world.fake.widgetAction(
    'evse',
    WIDGET_ACTION.SET_CURRENT,
    {},
    { values: { amps: 12 } },
  );
  assert.equal(set.success, true);
  assert.equal(set.data.message.fr, 'Courant de charge forcé à 12 A.');

  const auto = await world.fake.widgetAction(
    'evse',
    WIDGET_ACTION.SET_CURRENT,
    {},
    { values: { amps: 0 } },
  );
  assert.equal(auto.data.message.en, 'Charging current back to automatic.');

  const tooHigh = await world.fake.widgetAction(
    'evse',
    WIDGET_ACTION.SET_CURRENT,
    {},
    { values: { amps: 40 } },
  );
  assert.equal(tooHigh.success, false);
  assert.match(tooHigh.error.fr, /entre 6 et 16 A/);

  const noValue = await world.fake.widgetAction('evse', WIDGET_ACTION.SET_CURRENT, {}, {});
  assert.equal(noValue.success, false);

  await world.fake.widgetAction('evse', WIDGET_ACTION.SOLAR, {}, {});
  const solar = await world.fake.widgetAction(
    'evse',
    WIDGET_ACTION.SET_CURRENT,
    {},
    { values: { amps: 10 } },
  );
  assert.equal(solar.success, false);
  assert.match(solar.error.fr, /mode Normal ou Intelligent/);
});

test('the tiles follow the device as added: a meter found later needs "Update"', async (t) => {
  const world = await createWorld({ scenario: 'no_meter' });
  t.after(() => world.stop());
  await world.moveTo('charging');
  const got = await world.fake.widgetGet('evse', { language: 'en', settings: {} });
  assert.match(got.data.content.components[0].device_feature, /:charge_current$/);
});

test('before the device is added, the widget says so', async (t) => {
  const world = await createWorld({ scenario: 'idle', create: false });
  t.after(() => world.stop());
  const got = await world.fake.widgetGet('evse', { language: 'fr', settings: {} });
  assert.match(got.data.content.components[0].text, /onglet Découverte/);
});
