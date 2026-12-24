// -----------------------------------------------------------------------------
// Dashboard widget "evse" (Gladys 5.2+): the SmartEVSE at a glance, and the
// buttons a driver uses — the charging mode and the forced current.
//
// Budget of the core: 8 components and 4 buttons, laid out as 2 live tiles
// (bound to the device features, they follow the states with no refresh), 1
// status list, a button per other mode (3 at most, the status row says the
// current one: a `primary` style would not show in dark mode, Gladys#3153)
// and the current button in Normal and Smart. Each group of buttons has a
// setting to hide it.
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { FEATURE, evseIds } from './devices.js';
import { ActionFailure } from './errors.js';
import { ERROR_LABELS, MESSAGES, MODE_LABELS, STATE_LABELS, WIDGET_TEXT } from './i18n.js';
import { WIDGET_KEY } from './hub.js';
import { errorKey, hasError, stateKey } from './smartevse/model.js';

export { WIDGET_KEY };

/** Button action keys (forever once published: dashboards keep them). */
export const WIDGET_ACTION = {
  NORMAL: 'mode_normal',
  SMART: 'mode_smart',
  SOLAR: 'mode_solar',
  OFF: 'mode_off',
  SET_CURRENT: 'set_current',
};

const BUTTON_MODES = [
  ['normal', WIDGET_ACTION.NORMAL],
  ['smart', WIDGET_ACTION.SMART],
  ['solar', WIDGET_ACTION.SOLAR],
  ['off', WIDGET_ACTION.OFF],
];

/** Widget settings (manifest `widgets[].settings`) and their defaults. */
export const WIDGET_SETTINGS_DEFAULTS = {
  show_modes: true,
  show_current: true,
};

const STATE_COLORS = {
  ready: WIDGET_COLORS.NEUTRAL,
  connected: WIDGET_COLORS.INFO,
  charging: WIDGET_COLORS.SUCCESS,
  negotiating: WIDGET_COLORS.INFO,
  stopped: WIDGET_COLORS.WARNING,
  modem: WIDGET_COLORS.INFO,
  no_power: WIDGET_COLORS.WARNING,
  unknown: WIDGET_COLORS.NEUTRAL,
};

const pick = (table, language) => table[language] ?? table.en;

const setting = (settings, key) =>
  typeof settings?.[key] === 'boolean' ? settings[key] : WIDGET_SETTINGS_DEFAULTS[key];

/** A multi-language object from a key of WIDGET_TEXT (form labels). */
const allLanguages = (key) =>
  Object.fromEntries(Object.entries(WIDGET_TEXT).map(([lang, t]) => [lang, t[key]]));

/**
 * The content of the widget.
 * @param {object} options
 * @param {object} options.gladys
 * @param {object|null} options.evse the hub's EVSE
 * @param {string} options.serial
 * @param {string} options.language
 * @param {object} [options.settings]
 */
export function buildEvseContent({ gladys, evse, serial, language, settings = {} }) {
  const text = pick(WIDGET_TEXT, language);
  const ids = evseIds(gladys, serial);
  const hasMeter = Boolean(evse?.shape?.hasMeter);

  const components = hasMeter
    ? [
        { type: 'value', label: text.power, device_feature: ids.feature(FEATURE.POWER) },
        {
          type: 'value',
          label: text.session,
          device_feature: ids.feature(FEATURE.SESSION_ENERGY),
        },
      ]
    : [
        {
          type: 'value',
          label: text.current,
          device_feature: ids.feature(FEATURE.CHARGE_CURRENT),
        },
      ];

  if (!evse || !evse.online) {
    components.push({
      type: 'status',
      items: [
        {
          label: text.state,
          value: pick(STATE_LABELS, language).offline,
          color: WIDGET_COLORS.WARNING,
        },
      ],
    });
    return { ttl_seconds: 60, components };
  }

  const s = evse.snapshot;
  const modes = pick(MODE_LABELS, language);
  const state = stateKey(s);
  const items = [
    {
      label: text.state,
      value: pick(STATE_LABELS, language)[state],
      color: STATE_COLORS[state] ?? WIDGET_COLORS.NEUTRAL,
    },
  ];
  if (s.plugged !== null) {
    items.push({
      label: text.car,
      value: s.plugged ? text.plugged : text.unplugged,
      color: s.plugged ? WIDGET_COLORS.INFO : WIDGET_COLORS.NEUTRAL,
    });
  }
  if (s.mode) {
    items.push({
      label: text.mode,
      value: modes[s.mode],
      color: ['off', 'pause'].includes(s.mode) ? WIDGET_COLORS.WARNING : WIDGET_COLORS.NEUTRAL,
    });
  }
  if ((s.overrideCurrent ?? 0) > 0) {
    items.push({
      label: text.override,
      value: `${s.overrideCurrent} A`,
      color: WIDGET_COLORS.INFO,
    });
  }
  if (hasError(s)) {
    items.push({
      label: text.error,
      value: pick(ERROR_LABELS, language)[errorKey(s)],
      color: WIDGET_COLORS.DANGER,
    });
  }
  components.push({ type: 'status', items });

  if (setting(settings, 'show_modes')) {
    // The other modes only: the core keeps 4 buttons, and the status row
    // already says which mode is on.
    for (const [mode, key] of BUTTON_MODES) {
      // Smart and Solar need a mains meter: the firmware ignores them otherwise.
      if (s.mode === mode || (['smart', 'solar'].includes(mode) && !s.hasMainsMeter)) {
        continue;
      }
      components.push({
        type: 'button',
        label: modes[mode],
        icon: mode === 'off' ? 'power' : mode === 'solar' ? 'sun' : 'play-circle',
        style: 'secondary',
        // Off stops a charge in progress.
        action: mode === 'off' ? { key, confirm: true } : { key },
      });
    }
  }
  if (setting(settings, 'show_current') && ['normal', 'smart'].includes(s.mode)) {
    components.push({
      type: 'button',
      label: text.setCurrent,
      icon: 'sliders',
      style: 'secondary',
      action: {
        key: WIDGET_ACTION.SET_CURRENT,
        fields: [
          {
            key: 'amps',
            type: 'number',
            // Form labels must be multi-language objects (core validation).
            label: allLanguages('currentField'),
            required: true,
            min: 0,
            max: s.maxCurrent,
            default: Math.round(s.overrideCurrent ?? 0),
          },
        ],
      },
    });
  }
  return { ttl_seconds: 60, components };
}

/** The content when the widget has no EVSE to show. */
export function messageContent(message) {
  return { components: [{ type: 'text', variant: 'body', text: message }] };
}

/**
 * The widget handlers, bound to the hub.
 * @param {import('./hub.js').EvseHub} hub
 */
export function createWidget(hub) {
  return {
    async get({ settings = {}, language = 'en' }) {
      const serial = hub.currentSerial();
      if (!serial) {
        const message = hub.config && hub.config.host ? MESSAGES.notReady : MESSAGES.notConfigured;
        return messageContent(pick(message, language));
      }
      if (!hub.isCreated(serial)) {
        // The tiles would stay empty: the features do not exist in Gladys yet.
        return messageContent(pick(MESSAGES.addDevice, language));
      }
      // The tiles bind to features of the device as added in Gladys: a meter
      // found later has no feature there until the user clicks "Update".
      const created = (hub.gladys.devices ?? []).find(
        (d) => d.external_id === evseIds(hub.gladys, serial).device,
      );
      const power = evseIds(hub.gladys, serial).feature(FEATURE.POWER);
      const evse =
        hub.evse && Array.isArray(created?.features)
          ? {
              ...hub.evse,
              shape: {
                ...hub.evse.shape,
                hasMeter: created.features.some((f) => f.external_id === power),
              },
            }
          : hub.evse;
      return buildEvseContent({ gladys: hub.gladys, evse, serial, language, settings });
    },

    async action(actionKey, _params, { values } = {}) {
      const mode = BUTTON_MODES.find(([, key]) => key === actionKey)?.[0];
      if (mode) {
        return hub.setMode(undefined, mode);
      }
      if (actionKey === WIDGET_ACTION.SET_CURRENT) {
        // A core older than 5.2.0 drops the form and sends no values.
        if (values?.amps === undefined) {
          const snapshot = hub.evse?.snapshot;
          throw new ActionFailure(
            MESSAGES.currentOutOfRange(snapshot?.minCurrent ?? 6, snapshot?.maxCurrent ?? 16),
          );
        }
        return hub.setOverrideCurrent(undefined, values.amps);
      }
      throw new Error(`Unknown widget action ${actionKey}`);
    },
  };
}
