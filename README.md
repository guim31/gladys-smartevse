# SmartEVSE for Gladys Assistant

A [Gladys Assistant](https://gladysassistant.com) integration for the open source **SmartEVSE v3**
EV charger controller, over its **local REST API**. No cloud, no account.

> **Developed without the hardware: feedback welcome.** The integration follows the SmartEVSE
> firmware's own code and was tested against a simulated SmartEVSE that answers like the firmware,
> not a real charger. Please report what works and what does not in the
> [issues](https://github.com/guim31/gladys-smartevse/issues).

## What it does

One Gladys device per SmartEVSE, keyed on its serial number:

- **charging mode** (Off, Normal, Solar, Smart, Pause), as a command read back on the charger;
- **charging state** and **connector status** (the Gladys 5.2 charging-station features), **car
  plugged in**, state and error texts, EVSE temperature, online status;
- the **offered current** and the **override current** (a command: 0 gives the control back to the
  mode, the firmware takes it in Normal and Smart only);
- with an EV meter: **charging power**, **current per phase**, **session energy** and the meter's
  **energy index**, which feeds the Gladys energy dashboard.

Plus scene triggers (car plugged in, car unplugged, charge finished), a scene action (set the
mode), a dashboard widget with mode buttons and a forced-current button, and a "Test the
connection" action. Texts in English, French, German and Spanish.

## Requirements

- Gladys Assistant **5.2.0** or later.
- A SmartEVSE v3 on firmware 3.x ([community](https://github.com/dingo35/SmartEVSE-3.5) or
  [Stegen](https://github.com/SmartEVSE/SmartEVSE-3)), 3.6 or later recommended, reachable from
  Gladys on the local network with a fixed IP address.
- A mains meter on the SmartEVSE for the Smart and Solar modes, an EV meter for power and energy.

## Installation

In Gladys, open **Integrations → Install from GitHub**, enter
`https://github.com/guim31/gladys-smartevse`, then fill in the IP address of the SmartEVSE in the
configuration of the integration. The user documentation is in [docs/en.md](docs/en.md)
([fr](docs/fr.md), [de](docs/de.md), [es](docs/es.md)).

## How it works

The integration reads `GET /settings` every 10 seconds by default (10 to 60 s) and sends Gladys
only what changed. Commands are `POST /settings?mode=…` and `POST /settings?override_current=…`
(deci-amperes), always with an empty body (the firmware's web server waits for one), then read
back with a `GET`: the firmware silently ignores Smart and Solar without a mains meter, and an
override outside Normal and Smart. The `/settings` answer also holds the Wi-Fi, MQTT and OCPP
settings of the charger: they are never logged nor stored.

## Limits

- One SmartEVSE per integration; in a load-balancing group, add the master.
- No delayed charging, LED colors, RFID, OCPP or solar settings: they stay on the SmartEVSE.
- "Charge finished" means the car stopped drawing current by itself while the charger still
  offered it (state C → B): a car that pauses itself fires it too, once per plug-in.
- Developed without the hardware.

## Development

```bash
npm ci
npm run format:check && npm run lint && npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

The tests run the integration against a fake SmartEVSE (a real HTTP server that answers
`/settings` like the firmware does, `test/helpers/fakeSmartEvse.js`, with anonymized bodies in
`test/fixtures/smartevse-settings.json`) and the fake Gladys of the SDK. Never edit `version` by
hand: releases go through the Release workflow.

## Credits

- The REST API, the meaning of every field and the command rules come from the SmartEVSE firmware,
  [dingo35/SmartEVSE-3.5](https://github.com/dingo35/SmartEVSE-3.5) and
  [SmartEVSE/SmartEVSE-3](https://github.com/SmartEVSE/SmartEVSE-3) (MIT), its `docs/REST_API.md`
  and `src/esp32.cpp`; the example `/settings` of the older firmware in the fixtures comes from
  that document.
- The Home Assistant custom component
  [dingo35/ha-SmartEVSEv3](https://github.com/dingo35/ha-SmartEVSEv3) for the units of the fields.
- The structure of this integration comes from
  [guim31/gladys-hager-witty](https://github.com/guim31/gladys-hager-witty).
- Cover: the plug logo and the product photo of the SmartEVSE v3 from the firmware repository
  (MIT).

This project is **not affiliated with, endorsed or supported by Stegen Electronics or the SmartEVSE
project**.

## License

[Apache-2.0](LICENSE)
