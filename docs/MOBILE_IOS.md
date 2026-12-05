# iPhone team preview

Branchloom has a small, native iPhone companion in `mobile/`. It is a read-only view of an existing team workspace. An invited member can join, switch between permitted projects, read up to 200 current board cards, and see the coordinator's last reported agent state. It cannot run an agent on the phone, edit cards, send team messages, or mirror the Windows design workspace. The owner laptop and its coordinator must be running; this is not the future hosted team service.

Build 0.1.0 (4) is processed and marked `IN_BETA_TESTING` for an internal TestFlight group. The first physical-device acceptance is **pending**. A successful upload or local HTTP test does not mean an iPhone has run the app.

## Build for TestFlight

The iOS app uses Expo and EAS Build because the development machine runs Windows. The public Expo project is `@qravyy/branchloom-mobile`; its project ID and bundle identifier in `mobile/app.json` are identifiers, not credentials. The paid Apple Developer Program and an Expo account are required for an iOS store build. No Apple password, signing certificate, provisioning profile or invitation secret belongs in Git.

```powershell
Set-Location mobile
npm ci
npm run typecheck
npm run bundle:ios
npx eas-cli@latest whoami
npx eas-cli@latest build --platform ios --profile production
```

The first EAS build requires interactive Apple signing setup. Enter Apple credentials and the one-time code yourself in the EAS CLI prompt; do not paste them into an issue, commit or chat. Once the production build succeeds, use `npx eas-cli@latest submit --platform ios --profile production` to send that build to App Store Connect. Create or select the `com.mschr703.branchloom` app record when prompted. In App Store Connect, add the account holder to an internal TestFlight group, wait for Apple to process the build, then install it through the TestFlight app on the iPhone. Internal testing is distinct from a public App Store release.

If EAS reports that credentials are not set up in non-interactive mode, rerun the `build` command above without `--non-interactive` and complete the signing prompts. Do not put an Apple API key or certificate in this repository. A later source change requires a new iOS build before it appears in TestFlight.

## Direct install for a registered test device

If the internal TestFlight invitation email cannot be received, the `preview` EAS profile builds an ad hoc signed iOS app for explicitly registered devices. This is a separate distribution method and does not send a TestFlight code. Run `npx eas-cli@latest device:create` from `mobile/`, choose the website option, and open the private registration URL on the iPhone in Safari. The device owner must install the downloaded registration profile in iOS Settings. After registration, build with `npx eas-cli@latest build --platform ios --profile preview` and include the new device in the ad hoc provisioning profile. Open the finished build's private installation URL on that same iPhone. A new build is required for devices registered after an earlier build. On iOS 16 or newer, Developer Mode may be required to run an internal distribution build. Do not put device identifiers, registration URLs or install URLs in the public repository.

## Connect the iPhone to a local team

The phone accepts an HTTPS coordinator address. It deliberately refuses plain HTTP tailnet IPs because the mobile client cannot prove that the iPhone's Tailscale VPN route is active before sending its member credential. A small loopback bridge forwards only invitation acceptance and the three read routes used by this preview. Tailscale Serve provides the private HTTPS address and certificate. **Do not use Tailscale Funnel** for this local preview.

1. Connect the owner laptop and iPhone to the same Tailscale tailnet. Keep the Branchloom Windows app open. In its **Team** view, create or open a workspace and note the exact local coordinator address, for example `http://127.0.0.1:4567`. Create a **viewer** invitation for the phone and keep its one-time code private. The desktop invitation may display another transport address; the code itself is independent of that address.
2. In a separate PowerShell terminal from the repository root, start the bridge with the actual coordinator address:

   ```powershell
   node scripts/mobile-team-bridge.mjs http://127.0.0.1:4567 8771
   ```

   Keep that terminal open. The bridge binds only `127.0.0.1` and verifies the local coordinator before listening. It does not expose agent logs, project files or task mutation routes.
3. Use an unused Tailscale Serve HTTPS port. For example, from a second terminal:

   ```powershell
   tailscale serve --bg --https=8444 http://127.0.0.1:8771
   tailscale serve status
   ```

   Use the `https://…ts.net:8444` address reported by Tailscale Serve. If that port is already in use, choose another unused port. Do not overwrite another Serve route. Tailscale may ask the owner to enable HTTPS certificates for the tailnet once.
4. On the iPhone, open Branchloom from TestFlight. Enter the HTTPS Serve address, the private invitation code, and a display name. Tap **Join team**. If the response is lost, **Retry invitation** resends the same protected credential and request ID; **Use a different invitation** discards the pending attempt.
5. Confirm that projects and cards appear, pull to refresh, and open a card with a reported agent run. Turn off the owner coordinator or the phone's Tailscale connection: the last confirmed board must be labelled as stale. Turn connectivity back on and refresh. Revoke the phone member in desktop Team: its next authenticated refresh must clear the board and return to the join screen.

To stop the test route, run `tailscale serve --https=8444 off`, stop the bridge terminal with Ctrl+C, and revoke the test member. Tailscale Serve's background route can outlive the terminal; the bridge cannot. If the owner app's coordinator port changes, restart the bridge with the new local address.

## Evidence and limits

`tests/mobile/team-api.test.ts` exercises URL validation, idempotent invitation retry, a real local coordinator through the bounded bridge, board reading, rejected extra routes and member revocation with synthetic data. `npm run typecheck` and `npm run bundle:ios` inside `mobile/` verify TypeScript and the iOS JavaScript bundle. These do not replace signing, App Store Connect processing, or a physical iPhone test.

When Tailscale is connected on the owner laptop, `node scripts/smoke-mobile-tailnet.mjs` verifies a temporary tailnet-only HTTPS route to a synthetic coordinator through this bridge. It first refuses an occupied test port, then removes only its own port after the check. It uses no real project or member credential. A passing result still does not verify connectivity from an iPhone.

The phone stores its member credential and any unfinished join attempt in iOS secure storage through Expo SecureStore. The coordinator still checks membership and project rights on every request. A network error keeps the last board on screen with a stale warning; an explicit 401/403 clears it. Recent agent states are coordinator reports, not a live CLI transcript or proof of completed code. This first mobile view polls while the app is foregrounded and sends no push notifications. The app must use a trusted HTTPS endpoint; the local bridge is intended to sit behind tailnet-only Tailscale Serve, never a public reverse proxy.
