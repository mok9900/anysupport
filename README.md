# Independent remote-support connectivity lab

This repository is an educational, synthetic protocol test. It is **not** an AnySupport server, is not affiliated with KOINO, and cannot authenticate or control the official customer application. Use only synthetic data and devices you own or have explicit permission to test. Never enter a real customer code or expose the lab endpoints publicly.

## Verified features

- Local HTTP health check and bearer-token gated synthetic endpoints.
- Random six-digit test code, 60-second expiry, single-use validation, bounded capacity.
- CI verifies malformed input, missing authorization, expiry, replay (including concurrent requests), and capacity cleanup.
- A prior bounded HTTP connectivity smoke test used a temporary Cloudflare Quick Tunnel. This is not evidence of AnySupport compatibility, and the temporary address is not a persistent service.

## Run the isolated lab locally

Requires Python 3 (standard library only). In a terminal:

```bash
export LAB_TOKEN="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
python3 lab_server.py
```

The server binds to localhost only. In another terminal, run regression tests independently:

```bash
python3 -m unittest discover -s tests -v
```

No real customer identifiers, codes, device data, or screen/control streams are needed or collected.

## Official integration prerequisites

To connect the unmodified official AnySupport customer app, obtain a legitimate on-premises server package and corresponding licensed agent client, documented connection requirements, and vendor confirmation of supported versions, ports, and TLS requirements. Install them in an authorized VM, restrict access, and perform an explicitly consented end-to-end test on an owned device. Do not substitute the synthetic API for the vendor's authentication or session protocol.

Official downloads: https://anysupport.net/download.php

Official support: https://anysupport.net/customer.php

## Hosting boundaries

GitHub Actions is used for short software tests, not remote-desktop service provisioning or permanent hosting. For an authorized official deployment use an appropriate VM. A Cloudflare Quick Tunnel is a temporary HTTP test endpoint; it does not establish support for proprietary TCP or UDP protocols.

Cloudflare tunnel routing: https://developers.cloudflare.com/tunnel/concepts/routing/

GitHub Actions terms: https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features

## Independent browser screen-sharing lab (experimental)

This is a separate, locally bound WebRTC signaling service, not a replacement endpoint for the official AnySupport app. No vendor software or account is required.

```bash
export SCREEN_LAB_TOKEN="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
printf '%s\n' "$SCREEN_LAB_TOKEN"
python3 screen_lab.py
```

Open http://127.0.0.1:8081/ in two desktop browser tabs. Enter the same local test key in both. In one tab issue a six-digit code; in the other enter it, join, then explicitly approve screen sharing and select a non-sensitive test window in the browser's picker. The operator tab can display the selected window. Use the stop button or browser sharing controls to end sharing.

The independent service uses a five-minute session TTL, a shared test access secret, separate per-role session keys, bounded in-memory signaling, and no audio or remote input. The browser uses WebRTC and no configured external ICE servers. This is a loopback-only experiment: no public deployment, TURN infrastructure, production authentication, Android screen capture, or native app compatibility is included. API regression tests use synthetic signaling data; passing tests does not demonstrate actual video streaming or browser permission behavior.
