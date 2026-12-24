// -----------------------------------------------------------------------------
// From the JSON of GET /settings to a snapshot, and from a snapshot to the
// values Gladys shows. Pure functions.
//
// Field meanings come from the firmware (dingo35/SmartEVSE-3.5, src/esp32.cpp,
// handle_URI) rather than from its REST_API.md, which lags behind:
//
// - `mode_id`: 0 OFF, 1 NORMAL, 2 SOLAR, 3 SMART, 4 PAUSE (the access status
//   wins over the mode: OFF and PAUSE hide it). `evse.mode` is the internal
//   mode, another numbering (0 normal, 1 smart, 2 solar): never used here.
// - `evse.state_id`: the IEC 61851 state machine of the firmware (main_c.h):
//   0 A (no car), 1 B (car connected), 2 C (charging), 3 D, 4-8 the
//   load-balancing handshake between nodes and master, 9 B1 (connected, no
//   PWM: charging stopped by the EVSE), 10 C1 (stopping), 11-14 the ISO 15118
//   modem. When no current is available, the firmware appends
//   " - No Power Available" to `evse.state` and reports no error.
// - `evse.error_id`: the index of the highest error bit (0 none, 2 mains
//   meter communication, 3 temperature, 4 EV meter communication, 5 RCM
//   tripped, 6 RCM test, 7 circuit meter communication (CIRCUIT_NOCOMM, the
//   web label still says "Test IO"), 8 flash, 9 several).
// - `charged_wh`: reset when the car starts drawing current after a
//   plug-in (main.cpp, ResetKwh), not when it is plugged in.
// - currents in deci-amperes (`settings.charge_current`,
//   `settings.override_current`, `ev_meter.currents`); energies in Wh
//   (`total_wh`, `charged_wh`) since 3.6, in kWh before (`total_kwh`,
//   `charged_kwh`); `total_wh` is left out while the meter has not answered
//   since the boot.
// -----------------------------------------------------------------------------

/** Mode keys of the Gladys select, by `mode_id`. Keys are forever. */
export const MODES = ['off', 'normal', 'solar', 'smart', 'pause'];

/** Gladys CHARGING_STATION_CONNECTOR_STATUS (server/utils/constants.js, 5.2). */
export const CONNECTOR_STATUS = {
  AVAILABLE: 0,
  OCCUPIED: 1,
  RESERVED: 2,
  UNAVAILABLE: 3,
  FAULTED: 4,
};

/** Gladys CHARGING_STATION_CHARGING_STATE (server/utils/constants.js, 5.2). */
export const CHARGING_STATE = {
  CHARGING: 0,
  EV_CONNECTED: 1,
  PAUSED_BY_VEHICLE: 2,
  PAUSED_BY_CHARGER: 3,
  IDLE: 4,
};

/** The firmware's own bounds of the maximum current (MAX menu: 6-80 A). */
export const CURRENT_LIMITS = { min: 6, max: 80 };

const CHARGING_IDS = new Set([2, 3]);
const STOPPED_IDS = new Set([9, 10]);

// The firmware's error names (StrErrorNameWeb), by error id. With the "no
// power" bit set, it reports error_id 0 and appends the name of its highest
// error to the state instead: "Charging Stopped - RCM Tripped".
const ERROR_NAMES = [
  'None',
  'No Power Available',
  'Communication Error',
  'Temperature High',
  'EV Meter Comm Error',
  'RCM Tripped',
  'RCM Test',
  'Test IO',
  'Flash Error',
];
const NO_POWER = 'No Power Available';
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const deci = (value) => (finite(value) === null ? null : Math.round(value) / 10);

/** The platform id: the serial number, else the default MQTT prefix (older firmware). */
function serialOf(json) {
  if (finite(json.serialnr) !== null && json.serialnr > 0) {
    return String(Math.trunc(json.serialnr));
  }
  const match = String(json.mqtt?.topic_prefix ?? '').match(/^SmartEVSE\/(\d{1,10})$/);
  return match ? match[1] : null;
}

/** Wh, whatever the firmware generation (Wh since 3.6, kWh before). */
function energyWh(meter, whKey, kwhKey) {
  if (finite(meter[whKey]) !== null) {
    return meter[whKey];
  }
  if (finite(meter[kwhKey]) !== null) {
    return Math.round(meter[kwhKey] * 1000);
  }
  return null;
}

/**
 * Whether a JSON body is the /settings of a SmartEVSE.
 * @param {unknown} json
 */
export function looksLikeSettings(json) {
  return (
    isObject(json) &&
    isObject(json.evse) &&
    isObject(json.settings) &&
    finite(json.mode_id) !== null &&
    finite(json.evse.state_id) !== null
  );
}

/**
 * The snapshot of a GET /settings body (checked by looksLikeSettings).
 * Unknown values are null.
 */
export function parseSettings(json) {
  const evse = json.evse;
  const settings = json.settings;
  const meter = isObject(json.ev_meter) ? json.ev_meter : {};
  const hasMeter =
    typeof meter.description === 'string' &&
    meter.description !== '' &&
    meter.description !== 'Disabled';
  const currents = isObject(meter.currents) ? meter.currents : {};
  const stateText = typeof evse.state === 'string' ? evse.state : '';
  const suffix = stateText.includes(' - ') ? stateText.slice(stateText.lastIndexOf(' - ') + 3) : '';
  let errorId = Number.isInteger(evse.error_id) ? evse.error_id : 0;
  if (errorId === 0 && suffix && suffix !== NO_POWER) {
    const index = ERROR_NAMES.indexOf(suffix);
    errorId = index >= 2 ? index : 9;
  }
  let plugged =
    typeof json.car_connected === 'boolean'
      ? json.car_connected
      : typeof evse.connected === 'boolean'
        ? evse.connected
        : null;
  // B1 and C1: the firmware disconnects the pilot for 5 s, and says itself
  // that the reading "could be anything" meanwhile. Not a word on the cable.
  if (plugged === false && STOPPED_IDS.has(evse.state_id)) {
    plugged = null;
  }
  const modeId = Number.isInteger(json.mode_id) ? json.mode_id : null;
  const minCurrent = finite(settings.current_min);
  const maxCurrent = finite(settings.current_max);
  return {
    serial: serialOf(json),
    firmware: typeof json.version === 'string' ? json.version : '',
    mode: modeId !== null && MODES[modeId] ? MODES[modeId] : null,
    plugged,
    stateId: evse.state_id,
    noPower: suffix === NO_POWER,
    errorId,
    temperature: finite(evse.temp),
    loadBalancing: finite(evse.loadbl) ?? 0,
    chargeCurrent: deci(settings.charge_current),
    overrideCurrent: deci(settings.override_current),
    minCurrent:
      minCurrent !== null && minCurrent >= CURRENT_LIMITS.min ? minCurrent : CURRENT_LIMITS.min,
    maxCurrent:
      maxCurrent !== null && maxCurrent >= CURRENT_LIMITS.min && maxCurrent <= CURRENT_LIMITS.max
        ? maxCurrent
        : CURRENT_LIMITS.max,
    hasMainsMeter: typeof settings.mains_meter === 'string' && settings.mains_meter !== 'Disabled',
    hasMeter,
    power: hasMeter ? finite(meter.import_active_power) : null,
    currents: hasMeter
      ? ['L1', 'L2', 'L3'].map((phase) => deci(currents[phase]))
      : [null, null, null],
    sessionWh: hasMeter ? energyWh(meter, 'charged_wh', 'charged_kwh') : null,
    totalWh: hasMeter ? energyWh(meter, 'total_wh', 'total_kwh') : null,
  };
}

/** The car draws current (state C or D). */
export function isCharging(snapshot) {
  return CHARGING_IDS.has(snapshot.stateId);
}

/** The EVSE lets a car charge: a mode other than OFF and PAUSE. */
export function isEnabled(snapshot) {
  return ['normal', 'smart', 'solar'].includes(snapshot.mode);
}

/** A real error (the "no power available" flag is not one: see noPower). */
export function hasError(snapshot) {
  return snapshot.errorId > 0;
}

/**
 * Gladys charging state (OCPP-aligned).
 * @param {object} snapshot
 * @param {boolean} [chargedThisSession] the car drew current since it was plugged in
 */
export function chargingState(snapshot, chargedThisSession = false) {
  if (!snapshot.plugged) {
    return CHARGING_STATE.IDLE;
  }
  if (isCharging(snapshot)) {
    return CHARGING_STATE.CHARGING;
  }
  if (STOPPED_IDS.has(snapshot.stateId) || !isEnabled(snapshot) || snapshot.noPower) {
    return CHARGING_STATE.PAUSED_BY_CHARGER;
  }
  if (snapshot.stateId === 1) {
    // Current offered, the car does not take it: full, or its own schedule.
    // Not decided from charged_wh: the firmware keeps the previous session's
    // energy until the car starts drawing current again.
    return chargedThisSession ? CHARGING_STATE.PAUSED_BY_VEHICLE : CHARGING_STATE.EV_CONNECTED;
  }
  return CHARGING_STATE.EV_CONNECTED;
}

/** Gladys connector status (OCPP-aligned). */
export function connectorStatus(snapshot) {
  if (hasError(snapshot)) {
    return CONNECTOR_STATUS.FAULTED;
  }
  if (snapshot.plugged) {
    return CONNECTOR_STATUS.OCCUPIED;
  }
  return isEnabled(snapshot) ? CONNECTOR_STATUS.AVAILABLE : CONNECTOR_STATUS.UNAVAILABLE;
}

/**
 * The key of the state label (src/i18n.js STATE_LABELS).
 * @param {object} snapshot
 */
export function stateKey(snapshot) {
  const id = snapshot.stateId;
  if (snapshot.noPower && snapshot.plugged) {
    return 'no_power';
  }
  if (id === 0) {
    return 'ready';
  }
  if (id === 1) {
    return 'connected';
  }
  if (CHARGING_IDS.has(id)) {
    return 'charging';
  }
  if (id >= 4 && id <= 8) {
    return 'negotiating';
  }
  if (STOPPED_IDS.has(id)) {
    return 'stopped';
  }
  if (id >= 11 && id <= 14) {
    return 'modem';
  }
  return 'unknown';
}

/** The key of the error label (src/i18n.js ERROR_LABELS). */
export function errorKey(snapshot) {
  const keys = [
    'none',
    'no_power',
    'mains_meter',
    'temperature',
    'ev_meter',
    'rcm_tripped',
    'rcm_test',
    'circuit_meter',
    'flash',
  ];
  return keys[snapshot.errorId] ?? 'multiple';
}
