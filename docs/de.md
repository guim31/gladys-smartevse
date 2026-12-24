# SmartEVSE

Überwache und steuere eine Open-Source-Wallbox **SmartEVSE v3** aus Gladys, lokal, über ihre
**REST-API**: Lademodus, Auto angesteckt, Ladezustand, angebotener Strom, Leistung, Strom pro Phase,
Energie der Sitzung und Energiezähler (mit einem EV-Zähler), Temperatur und Fehler; Modus wechseln
(Aus, Normal, Solar, Smart, Pause) und den Ladestrom festlegen.

> **Ohne die Hardware entwickelt: Rückmeldungen willkommen.** Die Integration folgt dem Code der
> Firmware selbst (`/settings` von SmartEVSE 3.x) und wurde gegen eine simulierte SmartEVSE
> getestet, nicht gegen eine echte. Sag, was funktioniert und was nicht, im
> [GitHub-Repository](https://github.com/guim31/gladys-smartevse/issues).

## Voraussetzungen

- Eine **SmartEVSE v3** (Stegen Electronics oder selbst gebaut) mit Firmware **3.x**, der
  [Community-Firmware](https://github.com/dingo35/SmartEVSE-3.5) oder der
  [von Stegen](https://github.com/SmartEVSE/SmartEVSE-3). Version 3.6 oder neuer wird empfohlen.
- Die SmartEVSE im selben lokalen Netzwerk wie Gladys (WLAN oder Ethernet), mit einer **festen
  IP-Adresse** (DHCP-Reservierung im Router). Die Webseite der SmartEVSE, `http://<Adresse>/`, muss sich von
  einem anderen Computer aus öffnen.
- Für die Modi **Smart** und **Solar** ein auf der SmartEVSE eingerichteter **Netzzähler** (in
  ihrem Menü). Für Leistung und Energien ein **EV-Zähler**.
- Kein Konto, keine Cloud: Die REST-API der SmartEVSE hat kein Passwort.

## Konfiguration

Öffne in Gladys **Integrationen → SmartEVSE → Konfiguration**:

| Feld                       | Was eintragen                                                 |
| -------------------------- | ------------------------------------------------------------- |
| IP-Adresse der SmartEVSE   | die feste Adresse der SmartEVSE, z. B. `192.0.2.30`           |
| Aktualisierungsintervall   | 10, 15, 30 oder 60 Sekunden                                   |
| Sprache der Funktionsnamen | Namen der Funktionen eines neuen Geräts und der Zustandstexte |

Ein anderer Port als 80 kommt hinter die Adresse (`192.0.2.30:8080`). Speichere und nutze dann
**Verbindung testen**: Der Test zeigt die Seriennummer und die Firmware der SmartEVSE. Füge die
SmartEVSE danach im Tab **Entdecken** hinzu.

## Aktualisierung

Die Integration liest standardmäßig alle 10 Sekunden `GET /settings`: eine kleine Anfrage an den
Webserver der SmartEVSE. Nur geänderte Werte gehen an Gladys, dazu alle 6 Stunden alle Werte.
Antwortet die SmartEVSE nicht mehr, zeigt das Gerät **Online** auf 0, den Zustand **Antwortet
nicht**, und die Konfigurationsseite erklärt warum; eine Zeile im Protokoll beim ersten Fehler, eine
bei der Rückkehr.

## Das Wallbox-Gerät

| Funktion                                      | Typ in Gladys                                 |
| --------------------------------------------- | --------------------------------------------- |
| Modus (Befehl)                                | Text: Auswahl                                 |
| Ladezustand (lädt, pausiert, verbunden...)    | Ladestation: Ladezustand                      |
| Steckerstatus (verfügbar, belegt, Störung...) | Ladestation: Steckerstatus                    |
| Auto angesteckt                               | Elektroauto: angesteckt                       |
| Angebotener Strom                             | Elektroauto: Ladestrom (A)                    |
| Fester Ladestrom (Befehl)                     | Elektroauto: Zielstrom (A)                    |
| Ladeleistung ¹                                | Leistung (W)                                  |
| Strom L1, L2, L3 ¹                            | Strom (A)                                     |
| Energie der Sitzung ¹                         | Elektroauto: Energie der letzten Ladung (kWh) |
| Energiezähler ¹                               | Energieindex (kWh): Energie-Dashboard         |
| Temperatur der Wallbox                        | Gerätetemperatur (°C)                         |
| Zustand, Fehler                               | Text                                          |
| Online                                        | binärer Eingang                               |

¹ Nur mit einem auf der SmartEVSE eingerichteten EV-Zähler: Ohne ihn meldet die Firmware Nullen,
und diese Funktionen fehlen. Der Energiezähler erscheint, sobald der Zähler seinen Index geliefert
hat: Klicke im Tab Entdecken auf **Aktualisieren**, um eine später erschienene Funktion hinzuzufügen.

Der angebotene Strom ist der Strom, den die SmartEVSE dem Auto anbietet (ihr Pilotsignal), egal was
ihn festlegt: der Modus, die Lastverteilung oder der feste Ladestrom. Das Gerät hängt an der
Seriennummer der SmartEVSE: Eine neue IP-Adresse behält das Gerät, seinen Verlauf und deine Szenen.

## Modi und fester Ladestrom

- **Aus**: kein Laden. **Pause**: Laden pausiert (neuere Firmware).
- **Normal**: lädt mit dem auf der SmartEVSE eingestellten Maximalstrom.
- **Smart**: folgt dem Netzzähler, damit das Haus unter seinem Limit bleibt.
- **Solar**: lädt nur mit Solarüberschuss. Smart und Solar brauchen einen Netzzähler: Ohne ihn
  ignoriert die SmartEVSE sie, und Gladys zeigt einen Fehler.

Der **feste Ladestrom** legt den Ladestrom fest, zwischen Minimal- und Maximalstrom der SmartEVSE
(standardmäßig 6 bis 16 A); **0** gibt die Steuerung an den Modus zurück. Die Firmware nimmt ihn
nur in **Normal** und **Smart**, löscht ihn beim Wechsel zu Solar und lehnt ihn auf einem Knoten
der Lastverteilung ab (stelle ihn am Master ein). Jeder Befehl wird zurückgelesen: Behält die
SmartEVSE ihren alten Wert, zeigt Gladys den Befehl in Rot.

Ein Wechsel zu Normal, Smart oder Solar entsperrt auch eine per RFID-Leser gesperrte SmartEVSE
(die Firmware tut das): Lass das Widget von einem mit Gästen geteilten Dashboard weg, wenn das
wichtig ist.

## Widget

Das Widget **SmartEVSE** zeigt Leistung und Energie der Sitzung (ohne EV-Zähler den angebotenen
Strom), den Zustand, das Auto, den Modus, einen festen Ladestrom und einen Fehler; mit einer Taste
pro anderem Modus (Aus fragt nach Bestätigung) und, in Normal und Smart, einer Taste **Strom**, die
nach den Ampere fragt (0 = automatisch). Zwei Einstellungen blenden die Modustasten und die
Stromtaste aus. Die Stromtaste braucht Gladys 5.2.

## Szenen-Auslöser

- **SmartEVSE: Auto angesteckt**.
- **SmartEVSE: Auto abgesteckt**, mit der Energie der Sitzung (kWh, mit einem EV-Zähler).
- **SmartEVSE: Laden beendet**: Das Auto hat von selbst aufgehört, Strom zu ziehen (Akku voll oder
  im Auto eingestelltes Limit), einmal pro Anstecken. Ein Laden, das die SmartEVSE stoppt (Aus,
  Pause, zu wenig Sonne, Fehler), löst ihn nicht aus.

Jeder liefert den Namen der Wallbox und filtert nach Gerät. Keiner löst beim ersten Lesen nach
einem Start der Integration aus.

## Szenen-Aktion

**SmartEVSE-Modus einstellen**: Aus, Normal, Solar, Smart oder Pause. Der feste Ladestrom braucht
keine eigene Aktion: Er ist eine Gerätefunktion, die die Gladys-Aktion **Gerät steuern** setzt.

## Szenen-Beispiele

- Jeden Tag um 22 Uhr (Niedertarif) **SmartEVSE-Modus einstellen → Normal**; um 6 Uhr **→
  Solar**.
- **SmartEVSE: Laden beendet** → eine Nachricht mit der geladenen Energie senden.
- Wenn die Leistung des Hauses einen Schwellwert überschreitet, das Gerät steuern: **Fester
  Ladestrom → 6 A**.

## Fehlerbehebung

- **„keine Antwort“**: Prüfe die IP-Adresse und ob sich die Webseite der SmartEVSE von einem
  anderen Computer aus öffnet. Gladys muss das Netzwerk der SmartEVSE erreichen (kein Gastnetz,
  kein isoliertes VLAN).
- **„nicht wie eine SmartEVSE v3“**: Unter dieser Adresse antwortet ein anderes Gerät oder eine
  sehr alte Firmware: Aktualisiere die SmartEVSE.
- **„nennt keine Seriennummer“**: eine alte Firmware mit eigenem MQTT-Präfix; aktualisiere die
  SmartEVSE.
- **Smart oder Solar abgelehnt**: Richte zuerst einen Netzzähler auf der SmartEVSE ein.
- **Fester Ladestrom abgelehnt**: Wechsle zu Normal oder Smart; auf einem Knoten der Lastverteilung
  nimm den Master.
- Für mehr Details stelle das Log-Level der Integration auf `debug` (`LOG_LEVEL=debug`).

## Grenzen

- Eine SmartEVSE pro Integration. In einer Lastverteilungsgruppe füge den Master hinzu (die Knoten
  folgen ihm).
- Kein verzögertes Laden, keine Farben, kein RFID, keine OCPP-Einstellungen: Die Integration deckt
  den Alltag ab.
- Die Phasenumschaltung (Schütz C2) und die Solar-Einstellungen bleiben auf der SmartEVSE.
- Ohne die Hardware entwickelt, nach dem Code der Firmware und einer simulierten SmartEVSE.
- Nicht verbunden mit Stegen Electronics oder dem SmartEVSE-Projekt.
