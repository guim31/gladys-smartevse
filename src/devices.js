// -----------------------------------------------------------------------------
// One Gladys device for the SmartEVSE, and the states of its features.
//
// The device external id is built from the serial number the EVSE gives
// (`serialnr`, or the default MQTT prefix `SmartEVSE/<serial>` of older
// firmware): it does not change with the IP address. The feature keys below
// are FOREVER (Gladys keys the history, the scenes and the dashboards on
// them): add new ones, never rename one.
//
// The meter features (power, phase currents, session energy, energy index)
// exist only when the EVSE has an EV meter: without one, the firmware reports
// zeros that would be lies. A feature seen once stays (the shape is merged
// with the previous one), so a meter that stops answering for a while does
// not change the structure.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as CAT,
  DEVICE_FEATURE_TYPES as TYPES,
  DEVICE_FEATURE_UNITS as UNITS,
} from '@gladysassistant/integration-sdk';
import { ERROR_LABELS, MODE_LABELS, NAMES, STATE_LABELS } from './i18n.js';
import {
  CHARGING_STATE,
  CURRENT_LIMITS,
  MODES,
  chargingState,
  connectorStatus,
  errorKey,
  stateKey,
} from './smartevse/model.js';

export const DEVICE_TYPE = 'evse';

/** Feature keys (the suffix of the feature external ids). */
export const FEATURE = {
  MODE: 'mode',
  CHARGING_STATE: 'charging_state',
  CONNECTOR_STATUS: 'connector_status',
  PLUGGED: 'plugged',
  CHARGE_CURRENT: 'charge_current',
  OVERRIDE_CURRENT: 'override_current',
  POWER: 'power',
  CURRENT_L1: 'current_l1',
  CURRENT_L2: 'current_l2',
  CURRENT_L3: 'current_l3',
  SESSION_ENERGY: 'session_energy',
  ENERGY_INDEX: 'energy_index',
  TEMPERATURE: 'temperature',
  STATE: 'state',
  ERROR: 'error',
  ONLINE: 'online',
};

const PHASES = ['l1', 'l2', 'l3'];
// Display bounds: 3 x 80 A x 230 V, the most the firmware allows.
const MAX_POWER_W = 60000;
const MAX_INDEX_KWH = 10000000;

const sensor = (extra) => ({
  read_only: true,
  has_feedback: false,
  keep_history: true,
  ...extra,
});

/** The ids of the EVSE device. */
export function evseIds(gladys, serial) {
  return gladys.externalIds(DEVICE_TYPE, serial);
}

/**
 * The shape of the device: which optional features it has. Merged with the
 * previous shape, so a feature seen once stays.
 */
export function shapeOf(snapshot, previous = null) {
  return {
    hasMeter: Boolean(snapshot.hasMeter || previous?.hasMeter),
    hasIndex: Boolean(snapshot.totalWh !== null || previous?.hasIndex),
    maxCurrent: snapshot.maxCurrent,
  };
}

export function modeOptions(language) {
  const labels = MODE_LABELS[language] ?? MODE_LABELS.fr;
  return MODES.map((value, index) => ({ value, label: labels[value], sort_order: index }));
}

/**
 * The device of the EVSE.
 * @param {object} gladys
 * @param {{ serial: string, firmware: string, host: string, shape: object }} evse
 * @param {{ language: string, poll_interval: string }} config
 */
export function buildDevice(gladys, evse, config) {
  const ids = evseIds(gladys, evse.serial);
  const names = NAMES[config.language] ?? NAMES.fr;
  const feature = (key, definition) => ({
    name: names[key],
    external_id: ids.feature(key),
    ...definition,
  });
  const { shape } = evse;

  const features = [
    feature(FEATURE.MODE, {
      category: CAT.TEXT,
      type: TYPES.TEXT.SELECT,
      min: 0,
      max: 0,
      read_only: false,
      has_feedback: true,
      keep_history: true,
      supported_options: modeOptions(config.language),
    }),
    feature(
      FEATURE.CHARGING_STATE,
      sensor({
        category: CAT.CHARGING_STATION,
        type: TYPES.CHARGING_STATION.CHARGING_STATE,
        min: 0,
        max: 5,
      }),
    ),
    feature(
      FEATURE.CONNECTOR_STATUS,
      sensor({
        category: CAT.CHARGING_STATION,
        type: TYPES.CHARGING_STATION.CONNECTOR_STATUS,
        min: 0,
        max: 4,
      }),
    ),
    feature(
      FEATURE.PLUGGED,
      sensor({
        category: CAT.ELECTRICAL_VEHICLE_CHARGE,
        type: TYPES.ELECTRICAL_VEHICLE_CHARGE.PLUGGED,
        min: 0,
        max: 1,
      }),
    ),
    // The current the EVSE offers the car (its PWM), whatever sets it.
    feature(
      FEATURE.CHARGE_CURRENT,
      sensor({
        category: CAT.ELECTRICAL_VEHICLE_CHARGE,
        type: TYPES.ELECTRICAL_VEHICLE_CHARGE.CHARGE_CURRENT,
        unit: UNITS.AMPERE,
        min: 0,
        max: CURRENT_LIMITS.max,
      }),
    ),
    // The firmware's override current: 0 = none (the mode decides).
    feature(FEATURE.OVERRIDE_CURRENT, {
      category: CAT.ELECTRICAL_VEHICLE_CHARGE,
      type: TYPES.ELECTRICAL_VEHICLE_CHARGE.TARGET_CURRENT,
      unit: UNITS.AMPERE,
      min: 0,
      max: shape.maxCurrent,
      read_only: false,
      has_feedback: true,
      keep_history: true,
    }),
  ];

  if (shape.hasMeter) {
    features.push(
      feature(
        FEATURE.POWER,
        sensor({
          category: CAT.ENERGY_SENSOR,
          type: TYPES.ENERGY_SENSOR.POWER,
          unit: UNITS.WATT,
          min: 0,
          max: MAX_POWER_W,
        }),
      ),
      ...PHASES.map((phase) =>
        feature(
          `current_${phase}`,
          sensor({
            category: CAT.ENERGY_SENSOR,
            type: TYPES.ENERGY_SENSOR.CURRENT,
            unit: UNITS.AMPERE,
            min: 0,
            max: CURRENT_LIMITS.max,
          }),
        ),
      ),
      // Not an energy-sensor: Gladys' energy monitoring turns every
      // energy-sensor feature into a meter, and this one restarts at 0 with
      // every plug-in.
      feature(
        FEATURE.SESSION_ENERGY,
        sensor({
          category: CAT.ELECTRICAL_VEHICLE_CHARGE,
          type: TYPES.ELECTRICAL_VEHICLE_CHARGE.LAST_CHARGE_ENERGY_ADDED,
          unit: UNITS.KILOWATT_HOUR,
          min: 0,
          max: 1000,
        }),
      ),
    );
  }
  if (shape.hasMeter && shape.hasIndex) {
    // The EV meter's own index: Gladys 5.2 derives the consumption from it.
    features.push(
      feature(
        FEATURE.ENERGY_INDEX,
        sensor({
          category: CAT.ENERGY_SENSOR,
          type: TYPES.ENERGY_SENSOR.INDEX,
          unit: UNITS.KILOWATT_HOUR,
          min: 0,
          max: MAX_INDEX_KWH,
        }),
      ),
    );
  }

  features.push(
    // The EVSE board, not the room: a temperature-sensor would join the
    // room's average temperature.
    feature(
      FEATURE.TEMPERATURE,
      sensor({
        category: CAT.DEVICE_TEMPERATURE_SENSOR,
        type: TYPES.SENSOR.DECIMAL,
        unit: UNITS.CELSIUS,
        min: -40,
        max: 125,
      }),
    ),
    feature(FEATURE.STATE, sensor({ category: CAT.TEXT, type: TYPES.TEXT.TEXT, min: 0, max: 0 })),
    feature(FEATURE.ERROR, sensor({ category: CAT.TEXT, type: TYPES.TEXT.TEXT, min: 0, max: 0 })),
    feature(
      FEATURE.ONLINE,
      sensor({ category: CAT.INPUT, type: TYPES.INPUT.BINARY, min: 0, max: 1 }),
    ),
  );

  return {
    name: 'SmartEVSE',
    external_id: ids.device,
    model: 'SmartEVSE v3',
    should_poll: true,
    poll_frequency: Number(config.poll_interval) * 1000,
    params: [
      { name: 'HOST', value: evse.host },
      { name: 'SERIAL', value: evse.serial },
      { name: 'FIRMWARE', value: evse.firmware || '?' },
    ],
    features,
  };
}

const round = (value, digits) =>
  value === null || value === undefined ? null : Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * The states of an EVSE that answered.
 * @param {object} gladys
 * @param {{ serial: string, snapshot: object, shape: object, charged: boolean }} evse
 * @param {string} language
 * @returns {{ device_feature_external_id: string, state?: number, text?: string }[]}
 */
export function statesFor(gladys, evse, language) {
  const ids = evseIds(gladys, evse.serial);
  const s = evse.snapshot;
  const states = [];
  const number = (key, value) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      states.push({ device_feature_external_id: ids.feature(key), state: value });
    }
  };
  const text = (key, value) => {
    if (typeof value === 'string' && value !== '') {
      states.push({ device_feature_external_id: ids.feature(key), text: value });
    }
  };
  const lang = STATE_LABELS[language] ? language : 'fr';

  text(FEATURE.MODE, s.mode ?? undefined);
  number(FEATURE.CHARGING_STATE, chargingState(s, evse.charged));
  number(FEATURE.CONNECTOR_STATUS, connectorStatus(s));
  if (s.plugged !== null) {
    number(FEATURE.PLUGGED, s.plugged ? 1 : 0);
  }
  number(FEATURE.CHARGE_CURRENT, s.chargeCurrent);
  number(FEATURE.OVERRIDE_CURRENT, s.overrideCurrent);
  if (evse.shape.hasMeter && s.hasMeter) {
    // Powers to 10 W: every state Gladys receives is stored.
    number(FEATURE.POWER, s.power === null ? null : Math.max(0, Math.round(s.power / 10) * 10));
    PHASES.forEach((phase, index) => number(`current_${phase}`, s.currents[index]));
    number(FEATURE.SESSION_ENERGY, s.sessionWh === null ? null : round(s.sessionWh / 1000, 2));
    if (evse.shape.hasIndex) {
      number(FEATURE.ENERGY_INDEX, s.totalWh === null ? null : round(s.totalWh / 1000, 2));
    }
  }
  number(FEATURE.TEMPERATURE, s.temperature);
  text(FEATURE.STATE, STATE_LABELS[lang][stateKey(s)]);
  text(FEATURE.ERROR, ERROR_LABELS[lang][errorKey(s)]);
  number(FEATURE.ONLINE, 1);
  return states;
}

/**
 * The states of an EVSE that stopped answering. The other values keep their
 * last reading (the date tells how old it is).
 */
export function offlineStates(gladys, serial, language, shape) {
  const ids = evseIds(gladys, serial);
  const lang = STATE_LABELS[language] ? language : 'fr';
  const states = [
    { device_feature_external_id: ids.feature(FEATURE.ONLINE), state: 0 },
    { device_feature_external_id: ids.feature(FEATURE.CONNECTOR_STATUS), state: 3 },
    // A scene on "charging" must not stay true on an EVSE that vanished.
    {
      device_feature_external_id: ids.feature(FEATURE.CHARGING_STATE),
      state: CHARGING_STATE.IDLE,
    },
    {
      device_feature_external_id: ids.feature(FEATURE.STATE),
      text: STATE_LABELS[lang].offline,
    },
  ];
  if (shape?.hasMeter) {
    states.push({ device_feature_external_id: ids.feature(FEATURE.POWER), state: 0 });
  }
  return states;
}
