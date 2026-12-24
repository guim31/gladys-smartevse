// -----------------------------------------------------------------------------
// A failed user action. Gladys shows in green what a handler returns and in
// red what it throws: every failure (EVSE unreachable, value refused,
// nothing configured) is thrown, its message being the multi-language object
// the core shows in the user's language.
// -----------------------------------------------------------------------------

export class ActionFailure extends Error {
  /** @param {{ en: string, fr: string, de: string, es: string }} text */
  constructor(text) {
    super(text.en);
    this.name = 'ActionFailure';
    this.message = text;
    this.text = text;
  }
}
