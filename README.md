# SEMTOS

Bengaluru emergency corridor simulator. The dashboard runs the simulation, and the Android companion displays simulated positions. Do not use it for navigation, clinical decisions or public traffic control.

## Run on macOS

Use Node 22.23 or later with npm and the built-in dns-sd utility.

```sh
npm ci
npm run build
npm start
```

Open http://127.0.0.1:3000 and keep that tab active. For development use `npm run dev` instead of build and start. The launcher starts the relay on TCP 8787 and advertises _semtos._tcp on the LAN. The Next.js control panel listens on loopback by default. Keep the control panel private.

1. Transfer build/SEMTOS.apk to an Android 8+ device and install the debug build. Keep the phone and Mac on the same trusted Wi-Fi.
2. Open SEMTOS. The app discovers the first local SEMTOS service. Run one dashboard and one relay per network. If it keeps searching, check macOS firewall access for Node, local network permissions, multicast DNS and guest network isolation.
3. Check that the dashboard counts the phone. Click **Run priority demo**. For dual responses use **Run 02** or **Run 03** in demo mode. Custom editor scenarios do not broadcast.
4. Drive monitors simulated ambulances relative to Brigade junction. Respond lets you select a unit. The map and street geometry are bundled. Distances are straight-line geographic estimates, independent of the 3D model scale.
5. Close the simulation tab to check that alerts stop within about four seconds. Reopen it to resume. The app listens only in the foreground. There is no real GPS tracking, account system or background delivery.

## Build Android

Use JDK 17, Android SDK platform 35, Build Tools 35.0.0 and zip. Set JAVA_HOME and ANDROID_HOME to those installations. On this Mac the build script also recognizes the project-local tools in build/tools. Run `npm run apk`. The generated signing key in build/debug.jks is for testing only. Keep it to install updates over the same app. Build outputs are ignored by Git.

## Remote simulation over mobile data

Deploy **only** server/ as the Docker build context on a host with HTTPS, streaming responses and a single running instance. Set SEMTOS_KEY to a random secret on the host. The relay listens on PORT (default 8787). Configure the host to forward HTTPS to that port without buffering /events. GET /health should return {"ok":true}.

On the Mac export SEMTOS_RELAY as the public HTTPS origin without a trailing slash and SEMTOS_KEY as the same secret in the shell used to start the dashboard. Run `npm run apk` with SEMTOS_RELAY exported and install the rebuilt APK. Restart `npm start`. The APK embeds only the origin. Unset both variables and rebuild to return to local discovery.

The relay accepts authenticated POST /publish requests and pushes the newest frame via server-sent events to connected clients. A separate POST /request-start accepts a simulated case, unit, condition and priority for dashboard review. This request requires no phone authentication. The simulation feed is public to anyone who can reach the relay. Local streams use HTTP. Never send personal data or real patient locations. The dashboard must stay running in both modes. A server restart clears the current stream cache.

## Checks

Run `npm test` for relay coverage and `npm run build` for the dashboard. The APK build verifies its signature. For a physical acceptance test, use two phones, switch roles, interrupt Wi-Fi, then reconnect and verify live updates resume without scanning.

## Phone preview and hotspot fallback (0.2)

With the dashboard running, use `npm run preview` after building the APK. This serves the packaged phone screen at http://127.0.0.1:8788/ and the debug APK at /SEMTOS.apk on all local interfaces. Use only on a trusted network. Each open browser preview counts as a relay reader. Restart preview after rebuilding. Stop with Ctrl+C.

For hotspots that block multicast, set SEMTOS_LAN_IP to the Mac's current private IPv4 address when running `npm run apk`. The local build tries this address after discovery fails. If the Mac changes addresses, the fallback requires rebuilding.

## Driver and operator workflow (0.10)

1. Open a case on the dashboard. Leave physical signal hardware disconnected. Tap Respond on the phone before a live run. For two units, select the unit before submitting the form. Tap **Fill demo details** to populate blank fields with fictional data. You can edit any field before choosing **Request live start** or **Start practice trip**.
2. Approve the request on the dashboard within 30 seconds. The Signals tab shows the unit, priority, reported condition and distance to Brigade junction. The server retains the approved categories in memory during that run. The phone keeps all free text locally. This flow does not create a hospital queue record.
3. Select a direction for a timed simulated green, hold all red, or return to automatic control. During the scripted case 02 handoff, hold pauses the sequence. Direction controls become available after the handoff. Hardware output is independent of these simulation controls.
4. On a second phone use Drive and choose a road direction. The foreground app warns only for a unit behind the selected car on the same directed road, within 180 m along the route and within 2 m of its lateral position. The first 4 m count as alongside. Overview mode has no yield alerts. The event stream omits the intake.
5. With no dashboard, Respond starts a local practice trip. Existing dashboard demo buttons remain available for demonstrations without driver intake.

## Following vehicles

In Drive, select one representative car per available travel direction in the picker. You can follow different cars on different phones simultaneously. Distances are straight-line map distances between the selected car and the closest simulated ambulance. Respond follows the selected ambulance. Switch A/B for two-unit runs. Tap Overview for a wider view and Recenter after panning.

**Live simulation** follows the dashboard. Positions come from the same 3D vehicle snapshot, projected onto the Bengaluru roads. The 3D scene uses different street lengths and simplified geometry. Coordinates are sampled and interpolated, with a short network and rendering delay.

**3D demos** uses the original dashboard timestamps to replay the recorded vehicle and signal frames from the three built-in scenarios. Choose Return to live feed to leave replay. An active dashboard run takes priority. Separate offline replays have independent clocks.

For the Case 3 approach alerts, choose **Drive → M.G. Road · Westbound** for Unit B or **Brigade Road · Northbound** for Unit A before dispatch. Straight roads use two map metres per scene unit. Unit B follows the measured detour lengths, slowing from 12 m/s to 6 m/s for turns. Case 2 uses a slightly slower cruise with stops for the handoff. These settings only apply to the built-in simulations.

After simulation changes, regenerate recordings with a production build, local Chrome and port 3198 free. Run `node scripts/record-runs.mjs`, then `node scripts/package-runs.mjs`, `npm test` and rebuild the APK. The recorder runs a separate local dashboard, blocks ESP32 API requests and captures the 3D publisher's packets. Only projected simulation data is bundled.
