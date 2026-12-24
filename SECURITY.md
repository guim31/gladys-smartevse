# Security policy

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub instead: open the **Security** tab of this
repository, then **Report a vulnerability**.

No such button? Private reporting is not enabled yet: open an issue that only
asks the maintainers for a private contact, without any detail of the problem,
and send the report there.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

The fix ships as a new version of the integration, and the advisory is
published once users can update.

## Supported versions

Only the latest release receives security fixes: update the integration from
Gladys before reporting a problem.

## Scope

In scope: the code of this repository and the Docker image it publishes.

The integration stores nothing in `/data` and handles no secret: the
SmartEVSE REST API has no authentication. It only talks, over plain HTTP on
the local network, to the address entered in its configuration (the
SmartEVSE's `/settings`), and to Gladys. The `/settings` answer contains the
charger's Wi-Fi, MQTT and OCPP settings (OCPP key included): the integration
never logs nor stores that answer, and keeps only the values it shows.

Anyone who can reach the SmartEVSE on the network can change its settings
without a password: keep it on a trusted network.

Out of scope: Gladys Assistant itself (see its
[security policy](https://github.com/GladysAssistant/Gladys/security/policy)),
and the SmartEVSE firmware (report to its own project).
