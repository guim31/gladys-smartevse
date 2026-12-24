# SmartEVSE

Follow and control an open source **SmartEVSE v3** EV charger from Gladys, locally, through its
**REST API**: charging mode, car plugged in, charging state, offered current, power, current per
phase, session energy and energy meter (with an EV meter), temperature and errors; switch the mode
(Off, Normal, Solar, Smart, Pause) and force the charging current.

> **Developed without the hardware: feedback welcome.** The integration follows the firmware's own
> code (`/settings` of SmartEVSE 3.x) and was tested against a simulated SmartEVSE, not a real one.
> Say what works and what does not on the
> [GitHub repository](https://github.com/guim31/gladys-smartevse/issues).

## Requirements

- A **SmartEVSE v3** (Stegen Electronics or a self-built one) on firmware **3.x**, the
  [community firmware](https://github.com/dingo35/SmartEVSE-3.5) or the
  [Stegen one](https://github.com/SmartEVSE/SmartEVSE-3). Firmware 3.6 or later is recommended.
- The SmartEVSE on the same local network as Gladys (Wi-Fi or Ethernet), with a **fixed IP
  address** (DHCP reservation in your router). Its web page, `http://<address>/`, must open from
  another computer.
- For the **Smart** and **Solar** modes, a **mains meter** set up on the SmartEVSE (its own menu).
  For power and energies, an **EV meter**.
- No account, no cloud: the REST API of the SmartEVSE has no password.

## Configuration

In Gladys, open **Integrations → SmartEVSE → Configuration**:

| Field                         | What to enter                                                 |
| ----------------------------- | ------------------------------------------------------------- |
| SmartEVSE IP address          | the fixed address of the SmartEVSE, e.g. `192.0.2.30`         |
| Refresh interval              | 10, 15, 30 or 60 seconds                                      |
| Language of the feature names | names of the features of a new device, and of the state texts |

A port other than 80 goes after the address (`192.0.2.30:8080`). Save, then use **Test the
connection**: it shows the serial number and the firmware of the SmartEVSE. Then add the
SmartEVSE from the **Discovery** tab.

## Refresh

The integration reads `GET /settings` every 10 seconds by default: one small request to the web
server of the SmartEVSE. Only the values that changed are sent to Gladys, plus every value every 6
hours. When the SmartEVSE stops answering, the device shows **Online** at 0, the state **Not
responding**, and the configuration page explains why; one line in the logs at the first failure,
one when it answers again.

## The charger device

| Feature                                          | Type in Gladys                               |
| ------------------------------------------------ | -------------------------------------------- |
| Mode (command)                                   | text: select                                 |
| Charging state (charging, paused, connected...)  | charging station: charging state             |
| Connector status (available, occupied, fault...) | charging station: connector status           |
| Car plugged in                                   | electric vehicle: plugged                    |
| Offered current                                  | electric vehicle: charge current (A)         |
| Override current (command)                       | electric vehicle: target current (A)         |
| Charging power ¹                                 | power (W)                                    |
| Current L1, L2, L3 ¹                             | current (A)                                  |
| Session energy ¹                                 | electric vehicle: last charge energy (kWh)   |
| Energy meter ¹                                   | energy index (kWh): Gladys' energy dashboard |
| EVSE temperature                                 | device temperature (°C)                      |
| State, Error                                     | text                                         |
| Online                                           | binary input                                 |

¹ Only with an EV meter set up on the SmartEVSE: without one the firmware reports zeros, and
these features are left out. The energy meter appears once the meter has given its index: click **Update** in the Discovery tab to add a feature that appeared after the device.

The offered current is the current the SmartEVSE offers the car (its pilot signal), whatever sets
it: the mode, the load balancing or the override. The device is keyed on the serial number of the
SmartEVSE: changing its IP address keeps the device, its history and your scenes.

## Modes and forced current

- **Off**: no charge. **Pause**: charging paused (recent firmware).
- **Normal**: charges at the maximum current set on the SmartEVSE.
- **Smart**: follows the mains meter so the house stays under its limit.
- **Solar**: charges on the solar surplus only. Smart and Solar need a mains meter: without one,
  the SmartEVSE ignores them, and Gladys shows an error.

The **override current** forces the charging current, between the minimum and maximum currents of
the SmartEVSE (6 to 16 A by default); **0** gives the control back to the mode. The firmware takes
it only in **Normal** and **Smart**, clears it when switching to Solar, and refuses it on a
load-balancing node (set it on the master). Every command is read back: when the SmartEVSE keeps
its previous value, Gladys shows the command in red.

Switching to Normal, Smart or Solar also unlocks a SmartEVSE locked by its RFID reader (the
firmware does so): keep the widget off a dashboard shared with guests if that matters.

## Widget

The **SmartEVSE** widget shows the power and the session energy (the offered current without EV
meter), the state, the car, the mode, a forced current and an error; with a button for each other
mode (Off asks for confirmation) and, in Normal and Smart, a **Current** button that asks for the
amperes (0 = automatic). Two settings hide the mode buttons and the current button. The current
button needs Gladys 5.2.

## Scene triggers

- **SmartEVSE: car plugged in**.
- **SmartEVSE: car unplugged**, with the energy of the session (kWh, with an EV meter).
- **SmartEVSE: charge finished**: the car stopped drawing current by itself (battery full, or the
  limit set in the car), once per plug-in. A charge the SmartEVSE stops (Off, Pause, no solar
  power, error) does not fire it.

Each one gives the name of the charger, and filters by device. None fires on the first read after a
start of the integration.

## Scene action

**Set the SmartEVSE mode**: Off, Normal, Solar, Smart or Pause. The override current needs no
action of its own: it is a device feature, set by the **Control a device** action of Gladys.

## Scene examples

- Every day at 22:00 (off-peak hours), **Set the SmartEVSE mode → Normal**; at 6:00, **→ Solar**.
- **SmartEVSE: charge finished** → send a message with the energy charged.
- When the house power goes over a threshold, control the device: **Override current → 6 A**.

## Troubleshooting

- **"no answer"**: check the IP address, and that the web page of the SmartEVSE opens from another
  computer. Gladys must reach the network of the SmartEVSE (no guest network, no isolated VLAN).
- **"not like a SmartEVSE v3"**: another device answers at this address, or a very old firmware: update
  the SmartEVSE.
- **"gives no serial number"**: an old firmware with a custom MQTT prefix; update the SmartEVSE.
- **Smart or Solar refused**: set up a mains meter on the SmartEVSE first.
- **Forced current refused**: switch to Normal or Smart; on a load-balancing node, use the master.
- For more detail, set the integration log level to `debug` (`LOG_LEVEL=debug`).

## Limits

- One SmartEVSE per integration. In a load-balancing group, add the master (the nodes follow it).
- No delayed charging, no colors, no RFID, no OCPP settings: the integration covers the daily use.
- The phase switching (C2 contactor) and the solar settings stay on the SmartEVSE.
- Developed without the hardware, against the firmware code and a simulated SmartEVSE.
- Not affiliated with Stegen Electronics or the SmartEVSE project.
