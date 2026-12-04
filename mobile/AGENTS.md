# Branchloom iPhone client

Read the repository root `AGENTS.md`, `docs/MOBILE_IOS.md`, and `docs/STATUS.md` before changing this client. Its current scope is a read-only iOS view of authenticated team projects and board reports. Do not imply that it runs desktop CLI agents or makes team decisions.

- Check the installed Expo SDK version and official matching documentation before changing Expo or React Native APIs.
- Keep member credentials and pending invitation secrets in iOS secure storage, never in source, build configuration, logs, screenshots or Git. Remote coordinator addresses must use HTTPS. The local loopback exception exists for isolated tests only.
- Every network response is untrusted. Keep project membership and revocation behavior clear; a confirmed access denial must clear visible cached board data.
- Keep Apple certificates, profiles, API keys, and personal account data outside the repository. The public EAS project ID and bundle identifier are not secrets.
- Run `npm run lint`, `npm run typecheck`, `npm run bundle:ios`, and the targeted root mobile tests before claiming a source change works. A physical TestFlight run needs separate evidence.
