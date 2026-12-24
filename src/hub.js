// -----------------------------------------------------------------------------
// The SmartEVSE: where it is, what it last said, the refresh loop, the scene
// triggers and the commands.
//
// Refresh. The device is published with `should_poll: true` and a valid
// `poll_frequency`, but the core cannot be trusted to call onPoll: Gladys
// 5.2.0/5.2.1 skip a device created without `should_poll`, and a device keeps
// the polling fields it was created with (GladysAssistant/Gladys#3198). So the
// hub reads the EVSE on its own timer, and the core's onPoll is a fallback:
// it reads only when the timer has not done it for 90 % of a period.
//
// States. Only the changes are sent (publishChangedStates), with a heartbeat
// every 6 hours so a stable value never shows "no recent value" in Gladys.
// Only an EVSE the user added to Gladys gets states: the core drops the
// states of a device it does not know.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { isConfigured, pollIntervalMs } from './config.js';
import {
  DEVICE_TYPE,
  FEATURE,
  buildDevice,
  evseIds,
  offlineStates,
  shapeOf,
  statesFor,
} from './devices.js';
import { ActionFailure } from './errors.js';
import { MESSAGES, joinMessages } from './i18n.js';
import { createIssueLog } from './issues.js';
import { SmartEvseClient, SmartEvseError } from './smartevse/client.js';
import { MODES, errorKey, hasError, isCharging, isEnabled, stateKey } from './smartevse/model.js';

const logger = createLogger({ name: 'smartevse' });

export const HEARTBEAT_MS = 6 * 60 * 60 * 1000;

const BACKGROUND = { background: true };

// A device command (onSetValue) must ack within the core's 5 s: its POST and
// its read-back get 2 s each.
const DEVICE_COMMAND_TIMEOUT_MS = 2000;

/** Scene trigger keys (manifest `scene_triggers`): forever once published. */
export const SCENE_TRIGGER = {
  VEHICLE_PLUGGED: 'vehicle_plugged',
  VEHICLE_UNPLUGGED: 'vehicle_unplugged',
  CHARGE_FINISHED: 'charge_finished',
};
export const SCENE_TRIGGER_KEYS = Object.values(SCENE_TRIGGER);

/** Widget key (manifest `widgets`): forever once published. */
export const WIDGET_KEY = 'evse';

/** What the widget shows as text: a change asks it to refresh. */
function widgetFields(evse) {
  const s = evse.snapshot;
  return JSON.stringify([
    evse.online,
    s.mode,
    stateKey(s),
    errorKey(s),
    s.plugged,
    s.overrideCurrent,
    s.minCurrent,
    s.maxCurrent,
    evse.shape.hasMeter,
  ]);
}

const kwh = (wh) => (typeof wh === 'number' ? Math.round(wh / 10) / 100 : undefined);

export class EvseHub {
  /**
   * @param {object} options
   * @param {object} options.gladys GladysIntegration (or the SDK's fake Gladys)
   * @param {(options: object) => SmartEvseClient} [options.createClient] test seam
   * @param {boolean} [options.timers] run the refresh timer (tests may turn it off)
   * @param {() => number} [options.now]
   * @param {number} [options.timeoutMs] per HTTP request
   */
  constructor({
    gladys,
    createClient = (options) => new SmartEvseClient(options),
    timers = true,
    now = () => Date.now(),
    timeoutMs = 5000,
  }) {
    this.gladys = gladys;
    this.createClient = createClient;
    this.timers = timers;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.config = null;
    this.client = null;
    /** @type {{ serial: string, firmware: string, host: string, shape: object, snapshot: object, online: boolean, charged: boolean }|null} */
    this.evse = null;
    this.failure = null;
    this.inFlight = null;
    this.polledAt = undefined;
    this.issues = createIssueLog(logger);
    this.announced = false;
    this.lastConnectionStatus = null;
    this.publishedShape = null;
    this.timer = null;
    this.stopped = false;
    this.session = { charged: false, finished: false };
  }

  // --- Configuration ---------------------------------------------------------

  /**
   * (Re)start with a configuration: read the EVSE, publish its device,
   * report the connection status, and start the timer over.
   */
  async start(config) {
    this.stop();
    this.stopped = false;
    this.config = config;
    this.evse = null;
    this.failure = null;
    this.polledAt = undefined;
    this.announced = false;
    this.lastConnectionStatus = null;
    this.publishedShape = null;
    this.session = { charged: false, finished: false };
    if (!isConfigured(config)) {
      logger.info('Not configured yet: waiting for the address of the SmartEVSE');
      await this.reportConnection();
      return;
    }
    this.client = this.createClient({
      host: config.host,
      port: config.port,
      timeoutMs: this.timeoutMs,
    });
    await this.cycle({ force: true });
    this.schedule();
  }

  /** The EVSE device the user added to Gladys, if any (to report it offline). */
  createdDevice() {
    const prefix = this.gladys.externalIds(DEVICE_TYPE, '').device;
    return (this.gladys.devices ?? []).find((device) => device.external_id.startsWith(prefix));
  }

  /** The serial of the EVSE: the one that answered, else the one added to Gladys. */
  currentSerial() {
    if (this.evse) {
      return this.evse.serial;
    }
    const device = this.createdDevice();
    const prefix = this.gladys.externalIds(DEVICE_TYPE, '').device;
    return device ? device.external_id.slice(prefix.length) : null;
  }

  isCreated(serial) {
    const external = evseIds(this.gladys, serial).device;
    return (this.gladys.devices ?? []).some((device) => device.external_id === external);
  }

  /** The name the user gave the EVSE in Gladys. */
  nameInGladys(serial) {
    const external = evseIds(this.gladys, serial).device;
    return (this.gladys.devices ?? []).find((d) => d.external_id === external)?.name ?? 'SmartEVSE';
  }

  async publishDevice() {
    if (!this.evse) {
      return;
    }
    await this.gladys.publishDiscoveredDevices([buildDevice(this.gladys, this.evse, this.config)]);
    this.publishedShape = JSON.stringify(this.evse.shape);
  }

  // --- Refresh ----------------------------------------------------------------

  schedule() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.timers || this.stopped || !this.client) {
      return;
    }
    this.timer = setTimeout(async () => {
      this.timer = null;
      try {
        await this.cycle();
      } catch (err) {
        logger.error(`Refresh cycle failed (${err.message})`);
      } finally {
        this.schedule();
      }
    }, pollIntervalMs(this.config));
    this.timer.unref?.();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = null;
    this.client = null;
  }

  /**
   * One refresh. Errors are logged, never thrown.
   * @param {object} [options]
   * @param {boolean} [options.force] read even if read less than half a period ago
   * @param {number} [options.minGap] fraction of a period under which a read is skipped
   */
  async cycle({ force = false, minGap = 0.5 } = {}) {
    if (!this.client) {
      return;
    }
    while (this.inFlight && force) {
      await this.inFlight;
    }
    if (this.inFlight) {
      await this.inFlight;
      return;
    }
    if (
      !force &&
      this.polledAt !== undefined &&
      this.now() - this.polledAt < pollIntervalMs(this.config) * minGap
    ) {
      logger.debug(`Read ${this.now() - this.polledAt} ms ago, skipped`);
      return;
    }
    this.polledAt = this.now();
    this.inFlight = this.read().finally(() => {
      this.inFlight = null;
    });
    await this.inFlight;
    await this.reportConnection();
  }

  async read() {
    const client = this.client;
    const where = client.label;
    let snapshot;
    try {
      snapshot = await client.read();
    } catch (err) {
      if (!(err instanceof SmartEvseError)) {
        throw err;
      }
      if (client !== this.client) {
        return; // the configuration changed meanwhile
      }
      this.failure = err;
      this.issues.fail('read', `${where}: ${err.message}`);
      await this.markOffline();
      return;
    }
    if (client !== this.client) {
      return;
    }
    await this.accept(snapshot);
  }

  /** A snapshot read from the EVSE (refresh or command read-back). */
  async accept(read) {
    const where = this.client?.label ?? this.config.host;
    const previous = this.evse;
    const sameEvse = previous?.serial === read.serial;
    if (sameEvse && (read.sequence ?? 0) < (previous.snapshot.sequence ?? 0)) {
      logger.debug('Older read skipped');
      return;
    }
    this.failure = null;
    // A reading that says nothing of the cable (B1, C1: car states) keeps the
    // last one, and counts as plugged on the first read.
    const snapshot =
      read.plugged === null
        ? { ...read, plugged: sameEvse ? previous.snapshot.plugged : true }
        : read;
    const evse = {
      serial: snapshot.serial,
      firmware: snapshot.firmware,
      host: this.config.host,
      shape: shapeOf(snapshot, sameEvse ? previous.shape : null),
      snapshot,
      online: true,
      charged: false,
    };
    if (!this.announced || !sameEvse) {
      this.announced = true;
      logger.info(
        `SmartEVSE ${snapshot.serial} (firmware ${snapshot.firmware}) answers at ${where}`,
      );
    }
    this.issues.ok('read', `${where}: the SmartEVSE answers again`);
    logger.debug(
      `${where}: mode=${snapshot.mode} state=${snapshot.stateId} error=${snapshot.errorId} ` +
        `offered=${snapshot.chargeCurrent} A power=${snapshot.power}`,
    );

    const events = this.detectEvents(sameEvse ? previous : null, snapshot);
    evse.charged = this.session.charged;
    this.evse = evse;

    if (JSON.stringify(evse.shape) !== this.publishedShape) {
      await this.publishDevice().catch((err) =>
        logger.error(`Publishing the device failed: ${err.message}`),
      );
    }
    await this.publishStates(evse);
    await this.publishEvents(evse, events);
    if (!previous || widgetFields(previous) !== widgetFields(evse)) {
      // The widget's status rows are texts, not live tiles: nudge it.
      this.gladys.requestWidgetRefresh(WIDGET_KEY);
    }
  }

  async publishStates(evse) {
    if (!this.isCreated(evse.serial)) {
      return;
    }
    const states = statesFor(this.gladys, evse, this.config.language);
    try {
      await this.gladys.publishChangedStates(states, { heartbeat: HEARTBEAT_MS });
    } catch (err) {
      // Sent again by the next read (the SDK remembers only what Gladys took).
      this.issues.fail('publish', `Publishing the states failed: ${err.message}`);
      return;
    }
    this.issues.ok('publish', 'Publishing the states works again');
  }

  async markOffline() {
    if (this.evse?.online) {
      this.evse.online = false;
      this.gladys.requestWidgetRefresh(WIDGET_KEY);
    }
    const serial = this.currentSerial();
    if (!serial || !this.isCreated(serial)) {
      return;
    }
    await this.gladys
      .publishChangedStates(
        offlineStates(this.gladys, serial, this.config.language, this.evse?.shape),
        { heartbeat: HEARTBEAT_MS },
      )
      .catch((err) => logger.debug(`Publishing the offline state failed: ${err.message}`));
  }

  // --- Scene triggers -----------------------------------------------------------

  /**
   * Car plugged in, unplugged, charge finished: transitions between two reads
   * of the same EVSE, never fired by the first read after a start or after
   * the EVSE was offline (that is no event).
   * @returns {[string, object][]} the events to publish
   */
  detectEvents(previous, now) {
    const chargedBefore = this.session.charged;
    // A session already running at startup: its energy is unknown.
    const unknownBefore = Boolean(this.session.unknown);
    if (now.plugged === false) {
      this.session = { charged: false, finished: false };
    }
    const before = previous?.online ? previous.snapshot : null;
    if (before && before.plugged === false && now.plugged === true) {
      this.session = { charged: false, finished: false };
    }
    if (isCharging(now)) {
      this.session.charged = true;
    }
    if (!before) {
      if (now.plugged === true && !this.session.charged) {
        this.session.unknown = true;
      }
      return [];
    }

    const events = [];
    if (before.plugged === false && now.plugged === true) {
      events.push([SCENE_TRIGGER.VEHICLE_PLUGGED, {}]);
    }
    // The car stopped drawing current by itself (full, or its own limit):
    // C -> B with current still offered. An EVSE that stops the charge (Off,
    // Pause, no solar power, error) goes to B1 or says "No Power Available".
    if (
      isCharging(before) &&
      now.plugged === true &&
      now.stateId === 1 &&
      isEnabled(now) &&
      !now.noPower &&
      !hasError(now) &&
      !this.session.finished
    ) {
      this.session.finished = true;
      events.push([SCENE_TRIGGER.CHARGE_FINISHED, { energy_kwh: kwh(now.sessionWh) }]);
    }
    if (before.plugged === true && now.plugged === false) {
      // charged_wh keeps the last session until the car draws current again:
      // it is this session's energy only if the car charged since plugged in.
      events.push([
        SCENE_TRIGGER.VEHICLE_UNPLUGGED,
        {
          energy_kwh: chargedBefore
            ? kwh(before.sessionWh ?? now.sessionWh)
            : unknownBefore || before.sessionWh === null
              ? undefined
              : 0,
        },
      ]);
    }
    return events;
  }

  async publishEvents(evse, events) {
    if (events.length === 0 || !this.isCreated(evse.serial)) {
      return;
    }
    const device = evseIds(this.gladys, evse.serial).device;
    const charger = this.nameInGladys(evse.serial);
    for (const [trigger, data] of events) {
      logger.info(`${charger}: ${trigger}`);
      const variables = Object.fromEntries(
        Object.entries(data).filter(([, value]) => value !== undefined),
      );
      await this.gladys
        .publishSceneEvent(trigger, { device, charger, ...variables })
        .catch((err) => logger.error(`Scene event ${trigger} refused: ${err.message}`));
    }
  }

  // --- Connection status ------------------------------------------------------

  /** The connection status of the Configuration screen, sent when it changes. */
  async reportConnection() {
    let connected;
    let message;
    if (this.config.invalidHost) {
      connected = false;
      message = joinMessages([
        MESSAGES.invalidHost(this.config.invalidHost),
        MESSAGES.notConfigured,
      ]);
    } else if (!isConfigured(this.config)) {
      connected = false;
      message = MESSAGES.notConfigured;
    } else if (this.failure) {
      connected = false;
      message = this.failureMessage(this.failure);
    } else {
      connected = true;
    }
    const key = JSON.stringify({ connected, message });
    if (key === this.lastConnectionStatus) {
      return;
    }
    try {
      await this.gladys.setConnectionStatus(connected, message);
      // Remembered once Gladys took it: a status lost while Gladys was
      // unreachable is sent again by the next read.
      this.lastConnectionStatus = key;
    } catch (err) {
      logger.debug(`Connection status not sent: ${err.message}`);
    }
  }

  /** Gladys is back after a disconnection: send everything again. */
  async resync() {
    this.lastConnectionStatus = null;
    this.publishedShape = null;
    await this.publishDevice().catch((err) =>
      logger.error(`Publishing the device failed: ${err.message}`),
    );
    await this.cycle({ force: true });
    this.gladys.requestWidgetRefresh(WIDGET_KEY);
  }

  failureMessage(err) {
    const where = this.client?.label ?? this.config.host;
    return (MESSAGES.failure[err.kind] ?? MESSAGES.failure.unreachable)(where);
  }

  // --- Gladys asking ----------------------------------------------------------

  /** Whether a Gladys device external id is this EVSE. */
  isEvse(deviceExternalId) {
    const serial = this.currentSerial();
    return serial !== null && evseIds(this.gladys, serial).device === deviceExternalId;
  }

  /** The core's onPoll (fallback): reads unless the timer just did. */
  async pollFromCore(device) {
    if (!this.isEvse(device.external_id)) {
      logger.debug(`onPoll ignored for ${device.external_id}`);
      return;
    }
    await this.cycle({ minGap: 0.9 });
  }

  /**
   * The device was just added (or updated) in Gladys: the SDK forgot what it
   * had published for it, so everything is sent again now.
   */
  async deviceCreated(device) {
    if (!this.client || !this.isEvse(device.external_id)) {
      return;
    }
    await this.cycle({ force: true });
    this.gladys.requestWidgetRefresh(WIDGET_KEY);
  }

  /** The EVSE a command is for: the configured one, answering. */
  commandTarget(deviceExternalId) {
    if (deviceExternalId !== undefined && !this.isEvse(deviceExternalId)) {
      throw new ActionFailure(MESSAGES.unknownCharger);
    }
    if (!this.client || !this.evse) {
      throw new ActionFailure(
        isConfigured(this.config ?? { host: '' }) ? MESSAGES.notReady : MESSAGES.notConfigured,
      );
    }
    return this.evse;
  }

  /**
   * Send a command (read back by the client), then take the snapshot read
   * back so Gladys shows what the EVSE did. A device command (onSetValue)
   * must ack within 5 s: its publication runs in the background.
   */
  async write(run, what, { background = false } = {}) {
    const client = this.client;
    let snapshot;
    try {
      snapshot = await run(client);
    } catch (err) {
      if (err instanceof SmartEvseError) {
        logger.warn(`${what} failed: ${err.message}`);
        // A refused value is still a reason to show the real state again.
        this.cycle({ force: true }).catch(() => {});
        throw new ActionFailure(this.failureMessage(err));
      }
      throw err;
    }
    logger.info(`SmartEVSE: ${what}`);
    const publish = (async () => {
      if (client !== this.client) {
        return;
      }
      while (this.inFlight) {
        await this.inFlight;
      }
      this.polledAt = this.now();
      await this.accept(snapshot);
      await this.reportConnection();
    })().catch((err) => logger.error(`Publishing after the command failed: ${err.message}`));
    if (!background) {
      await publish;
    }
  }

  /**
   * @param {string|undefined} deviceExternalId undefined for widgets and scenes
   * @param {string} mode a key of MODES
   * @returns {Promise<object>} the message to show
   */
  async setMode(deviceExternalId, mode, options) {
    this.commandTarget(deviceExternalId);
    if (!MODES.includes(mode)) {
      throw new ActionFailure(MESSAGES.unknownMode);
    }
    const timeout = options?.background ? DEVICE_COMMAND_TIMEOUT_MS : undefined;
    await this.write((client) => client.setMode(mode, timeout), `mode set to ${mode}`, options);
    return MESSAGES.modeSet(mode);
  }

  /**
   * The override current: 0 gives the control back to the mode.
   * @returns {Promise<object>} the message to show
   */
  async setOverrideCurrent(deviceExternalId, value, options) {
    const evse = this.commandTarget(deviceExternalId);
    const { minCurrent, maxCurrent, loadBalancing } = evse.snapshot;
    const amps = Math.round(Number(value) * 10) / 10;
    if (
      value === null ||
      value === '' ||
      !Number.isFinite(amps) ||
      (amps !== 0 && (amps < minCurrent || amps > maxCurrent))
    ) {
      throw new ActionFailure(MESSAGES.currentOutOfRange(minCurrent, maxCurrent));
    }
    if (loadBalancing >= 2) {
      // The firmware refuses the override on a node (LoadBl >= 2).
      throw new ActionFailure(this.failureMessage(new SmartEvseError('node', 'node')));
    }
    await this.write(
      (client) =>
        client.setOverrideCurrent(
          amps,
          options?.background ? DEVICE_COMMAND_TIMEOUT_MS : undefined,
        ),
      amps === 0 ? 'override current cleared' : `override current set to ${amps} A`,
      options,
    );
    return amps === 0 ? MESSAGES.currentAutomatic : MESSAGES.currentSet(amps);
  }

  /** onSetValue: dispatch by feature. */
  async setValue(device, feature, value) {
    const evse = this.commandTarget(device.external_id);
    const ids = evseIds(this.gladys, evse.serial);
    switch (feature.external_id) {
      case ids.feature(FEATURE.MODE):
        return this.setMode(device.external_id, String(value), BACKGROUND);
      case ids.feature(FEATURE.OVERRIDE_CURRENT):
        return this.setOverrideCurrent(device.external_id, value, BACKGROUND);
      default:
        throw new Error(`${feature.external_id} is read-only`);
    }
  }

  /** The "Test the connection" action. */
  async testConnection() {
    logger.info('Action test_connection');
    if (!this.config || !isConfigured(this.config)) {
      throw new ActionFailure(
        this.config?.invalidHost
          ? joinMessages([MESSAGES.invalidHost(this.config.invalidHost), MESSAGES.notConfigured])
          : MESSAGES.notConfigured,
      );
    }
    let snapshot;
    try {
      snapshot = await this.client.read();
    } catch (err) {
      if (err instanceof SmartEvseError) {
        throw new ActionFailure(this.failureMessage(err));
      }
      throw err;
    }
    return MESSAGES.testOk(snapshot.serial, snapshot.firmware || '?');
  }
}
