// -----------------------------------------------------------------------------
// Registers every SDK handler on a GladysIntegration (or the SDK's fake
// Gladys) and returns the hub, so index.js stays a few lines and the tests
// drive the very same wiring.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import { ActionFailure } from './errors.js';
import { EvseHub, WIDGET_KEY } from './hub.js';
import { MESSAGES } from './i18n.js';
import { SCENE_ACTIONS } from './scenes.js';
import { createWidget } from './widgets.js';

const logger = createLogger({ name: 'app' });

/** Manifest `actions` keys: forever once published. */
export const ACTIONS = ['test_connection'];

/**
 * @param {object} gladys GladysIntegration instance
 * @param {object} [options] test seams: createClient, timers, now, timeoutMs
 */
export function registerHandlers(gladys, options = {}) {
  const hub = new EvseHub({ gladys, ...options });
  const widget = createWidget(hub);

  // Resolved once the hub has started; the handlers wait for it, so a command
  // arriving during the first read is not lost.
  let resolveReady;
  let ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  const whenReady =
    (fn) =>
    async (...args) => {
      await ready;
      return fn(...args);
    };

  async function start(rawConfig) {
    // This start's own resolver: a configuration saved meanwhile replaces
    // `ready`, and must not be resolved by the previous start.
    const done = resolveReady;
    try {
      await hub.start(normalizeConfig(rawConfig));
    } catch (err) {
      logger.error(`Initialization failed: ${err.message}`);
      await gladys.setConnectionStatus(false, MESSAGES.initFailed).catch(() => {});
    } finally {
      done();
    }
  }

  gladys.on('connected', async () => {
    try {
      const raw = await gladys.getConfig();
      // The SDK says "connected" again after every reconnection to Gladys.
      // Same configuration: keep what the hub knows (the session, the last
      // states) and only send everything again.
      if (hub.client && JSON.stringify(normalizeConfig(raw)) === JSON.stringify(hub.config)) {
        await hub.resync();
        return;
      }
      await start(raw);
    } catch (err) {
      // An unhandled rejection would stop the process.
      logger.error(`Startup after the connection to Gladys failed: ${err.message}`);
    }
  });

  gladys.onConfigUpdated(async (newConfig) => {
    logger.info('Configuration updated');
    ready = new Promise((resolve) => {
      resolveReady = resolve;
    });
    await start(newConfig);
  });

  gladys.onScanRequest(
    whenReady(async () => {
      await hub.cycle({ force: true });
      await hub.publishDevice();
    }),
  );

  gladys.onSetValue(
    whenReady(async (device, feature, value) => {
      // The hub writes the one info line of the action, once it succeeded.
      logger.debug(`Command ${feature.external_id} = ${value}`);
      try {
        await hub.setValue(device, feature, value);
      } catch (err) {
        throw err instanceof ActionFailure ? new Error(err.text.en) : err;
      }
    }),
  );

  // Fallback of the hub's own timer (see src/hub.js).
  gladys.onPoll(whenReady((device) => hub.pollFromCore(device)));
  gladys.onDeviceCreated(whenReady((device) => hub.deviceCreated(device)));
  gladys.onDeviceUpdated(whenReady((device) => hub.deviceCreated(device)));
  gladys.onDeviceDeleted(
    whenReady(async () => {
      gladys.requestWidgetRefresh(WIDGET_KEY);
    }),
  );

  gladys.onAction(
    'test_connection',
    whenReady(() => hub.testConnection()),
  );

  for (const [key, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(
      key,
      whenReady((fields) => handler(hub, fields)),
    );
  }

  gladys.onWidgetGet(
    WIDGET_KEY,
    whenReady((request) => widget.get(request)),
  );
  gladys.onWidgetAction(
    WIDGET_KEY,
    whenReady(async (actionKey, params, context) => {
      logger.debug(`Widget action ${actionKey}`);
      return widget.action(actionKey, params, context);
    }),
  );

  gladys.on('disconnected', () => {
    logger.debug('Gladys disconnected: refresh paused');
  });

  return hub;
}
