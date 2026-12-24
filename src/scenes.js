// -----------------------------------------------------------------------------
// Scene actions (manifest `scene_actions`, Gladys 5.1+). Keys are forever.
//
// The override current needs none: it is a numeric device feature, set by
// the core's own "control a device" action. The mode is a text select, which
// the scene editor cannot set: it gets its own action ("Solar during the
// day, Smart at night").
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';

const logger = createLogger({ name: 'scenes' });

export const SCENE_ACTIONS = {
  /**
   * @param {import('./hub.js').EvseHub} hub
   * @param {{ mode: string }} fields
   */
  async set_mode(hub, fields) {
    logger.debug(`Scene action set_mode <- ${fields.mode}`);
    // Failures throw an ActionFailure: the scene shows it in red.
    await hub.setMode(undefined, String(fields.mode));
    return undefined;
  },
};
