# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

### Added

- SmartEVSE v3 EV charger (firmware 3.x) over its local REST API: one device
  with the mode, the charging state and connector status, car plugged in,
  offered current, override current, EVSE temperature, state and error texts,
  online status; with an EV meter, the charging power, current per phase,
  session energy and the meter's energy index (Gladys energy dashboard).
- Commands, read back on the charger: the mode (Off, Normal, Solar, Smart,
  Pause) and the override current (0 = automatic), with clear messages when
  the charger refuses (no mains meter, wrong mode, load-balancing node).
- Scene triggers "car plugged in", "car unplugged" and "charge finished" (the
  car stopped drawing current by itself), with the session energy; scene
  action "set the SmartEVSE mode".
- Dashboard widget: power, session energy, state, car, mode and error, with a
  button per mode and a forced-current button.
- "Test the connection" action, connection status on the configuration page,
  texts in English, French, German and Spanish.
