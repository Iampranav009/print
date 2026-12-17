# HIMMER TV print node

An Android TV app that turns a TV box into a HIMMER print node (Tier 0). It pairs with a shop, pulls paid
jobs from the existing HIMMER server, prints them on a network printer over IPP, and reports status. It is
just another client of the agent API, like `apps/agent`. The shop owner uses the same dashboard as always.

The screen shows only status: shop name, printer and whether it is online, last job, and a short log.

## Build

Needs JDK 17+ (Android Studio's bundled JDK works; Java 26 does not work with Gradle 8.7) and the Android
SDK (platform 31, a recent build-tools). Put the SDK path in `local.properties` (not committed):

```
sdk.dir=C\:\\Users\\you\\AppData\\Local\\Android\\Sdk
```

```
./gradlew :core:test          # IPP, job options, pairing-link tests (no device needed)
./gradlew :app:assembleDebug  # APK at app/build/outputs/apk/debug/app-debug.apk
```

## Install on the TV box (no Play Store)

- **Downloader app:** put `app-debug.apk` at a link you control, open the link in the Downloader app on the
  box, install, and allow "install unknown apps" for Downloader when asked.
- **adb** (only if the box lets you enable USB/network debugging): `adb connect <box-ip>` then
  `adb install -r app-debug.apk`.

Nothing is flashed, rooted or unlocked. The app is an ordinary user app.

## Pair and set the printer

1. In the HIMMER dashboard click **Get my connection link** (the link is single-use and expires).
2. Open **HIMMER Print** on the TV and paste the link (type it, or use the phone "Google TV" remote
   keyboard), then **Connect**.
3. Type the printer's IP address (for example `192.168.1.50`) and **Save printer**. The app checks the
   printer and tells you if it does not list PDF support.
4. Within about 30 seconds the dashboard lists the printer by the name it reports. Select it there. The
   dashboard only shows the printer online when the selected name matches what the TV reports.

Without a keyboard, over adb:

```
adb shell am start -n com.himmer.tv/.MainActivity --es link "<link>" --es printer "<ip>"
```

The app starts by itself after the box boots and keeps running as a foreground service.

## How it behaves

- Polls `GET /api/agent/jobs/next`, downloads the PDF (https signed URL only) to private cache, tells the
  server `printing`, sends the PDF to the printer with IPP Print-Job, deletes the file as soon as the printer
  accepts it, waits for the printer to finish, then reports `printed` or `print_failed` (which refunds).
- The final status is saved on the box first, and retried before the next poll if the server was unreachable.
  If the app restarts mid-print it asks the printer about the job, or fails it so the customer is refunded.
- Heartbeat every 30 s on its own thread, so a long print does not make the shop look offline.
- If the server answers 401 the shop disconnected this box; the app stops and asks for a new link.
- Outbound connections only. The box never listens for connections.

## Known limits

- The printer must speak **IPP on the shop network and accept PDF** (most network printers from the last
  decade do). If it does not list `application/pdf` the job fails with a clear reason and is refunded.
- **Host-based printers cannot work**: Canon LBP2900, HP LaserJet 1020 / 1108 and similar need a PC driver.
- **USB printers and raw port 9100 are not supported** in v1.
- The box must stay powered, on the same network as the printer, and not deep-sleep. Some boxes sleep when
  the TV is off; check this on your device before relying on it.
- Printer status is read over IPP. Not every printer reports paper jams or an empty tray accurately.
- Debug-signed APK, meant for sideloading. There is no auto-update.

## Test status

`:core:test` passes (21 tests, with a fake IPP printer). The app module builds. The service, pairing,
heartbeat, printing, failure/refund and restart-recovery paths have **not yet been run on a device or
emulator** (none was available when this was written), so test them on the real box and a dev server before
a shop depends on it.
