# Prompt: build the HIMMER TV print node (local session)

Paste everything below the line into Claude Code, running locally in the repo root, on branch
`claude/zen-ramanujan-25v4mq` (git pull it first).

---

You are working in the HIMMER monorepo. Read `AGENTS.md` first and obey its invariants. Then build the
**HIMMER TV print node**: a small Android TV app (Kotlin) that acts as a print agent, in `apps/tv-agent`.

## Goal in one sentence
The app turns an Android TV box into a Tier-0 print node: it pairs with a shop, pulls paid jobs from the
existing HIMMER server, prints them on a network printer over IPP, and reports status. Test device: an
Airtel Xstream box (Technicolor HSW4026ATL, Android TV 11, locked, no root, ADB may be unavailable), so the
APK must sideload cleanly (Downloader app or adb), with no Play Store, no Google-only services, and no root.

## The most important rule: reuse what exists, build nothing new on the web side
- The shop owner already has a web dashboard (`apps/web`): "Get my connection link", printer setup,
  live queue, pricing, wallet. **Do not create a new dashboard, new pages, new tables, or new API routes.**
  The TV app is only a new *client* of the existing agent API, exactly like the Python agent in `apps/agent`.
- The on-TV screen is a small **status screen only**: paired shop name, printer name and online/offline,
  last job, and a short log. No settings sprawl.
- Make the TV app behave like the existing Windows/Pi agent so shop owners see the same things in the
  same dashboard (printer shows online, jobs move through the same statuses, refunds work).
- Any server change is a last resort. If you believe one is needed, stop and ask me first.

## Existing API to use (read these files, do not guess)
- `apps/web/app/api/agent/pair/route.ts`: `POST /api/agent/pair` with `{token}` from the link
  `https://himmer.in/agent/connect#<64 hex>` returns `{agentToken, shopId, shopName}`.
- `apps/web/app/api/agent/jobs/next/route.ts`: `GET /api/agent/jobs/next?wait=3` (Bearer agentToken)
  returns `{job|null, announcements}`. Print jobs whose status is `dispatched`, `released`, or `awaiting_release`
  (same as `apps/agent/agent.py` `poll_and_print`).
- `apps/web/app/api/agent/jobs/[id]/status/route.ts`: `POST` status `printing`, then `printed` or
  `print_failed` (+ `reason`). `print_failed` triggers the automatic refund.
- `apps/web/app/api/agent/heartbeat/route.ts`: `POST` every 30 s with `printerStatus`
  (`online|offline|paper_jam|out_of_paper`), `agentVersion`, and `discoveredPrinters`.
  **The dashboard only shows the printer online if a name in `discoveredPrinters` equals the printer name the
  shop selected in the dashboard.** Report the real printer name the printer gives over IPP. Do not send
  `agentVariant` (the server only accepts windows, win7, linux).
- `apps/web/app/api/agent/announcements/ack/route.ts` for payment-failed announcements (optional sound).
- Auth: `Authorization: Bearer <agentToken>`. A 401 means the token was revoked: stop and ask to re-pair.

## Printing: standard IPP only (no vendor SDKs)
Android TV has no CUPS, no print spooler UI, and no Ghostscript. Print by sending the PDF straight to the
printer with the IPP Print-Job operation (`application/pdf`) over HTTP, port 631, from the box to the printer
on the shop LAN (outbound only: **never run an inbound server on the box**).
- Map job options to IPP attributes the way `apps/agent/printing/cups_printer.py` does: copies (1..99),
  page-ranges, print-color-mode, sides, media (PWG names, e.g. `iso_a4_210x297mm`), orientation-requested,
  number-up, print-quality, print-scaling, finishings. Validate page range and paper like `validation.py`.
- Ask the printer what it supports (`Get-Printer-Attributes`). If it does not list `application/pdf`,
  fail the job with a clear reason and tell me. Do **not** invent a conversion path.
- After sending, poll `Get-Job-Attributes` until completed/failed. Cancel and fail jobs the printer never starts.
  Job-not-found after sending counts as printed (many printers forget finished jobs).
- Known limits to state honestly in the docs, not hide: host-based printers (Canon LBP2900, HP LaserJet
  1020/1108) cannot take PDF over IPP; USB printers and raw port 9100 are out of scope for v1.

## Reliability and privacy (from AGENTS.md)
- Download the PDF only from `https` signed URLs, to the app's private cache dir; **delete it immediately**
  after the printer accepts it (and on every failure path).
- Never print before the server accepts `printing`. If that call fails, delete the file and leave the job for
  the next poll.
- Persist a pending terminal status (`printed`/`print_failed`) if the report fails, and retry it before the
  next poll. Record the in-flight job; on app restart, check it with the printer or fail it so it is refunded.
- Exponential backoff on network errors. Heartbeat on its own thread so a long print never makes the shop look offline.
- Foreground service with a partial wake lock, auto-start on boot, small log buffer (never log tokens or signed URLs).
- Store the token in app-private storage. Pairing link rules identical to `apps/agent/pairing.py`
  (https, himmer.in only, exact path, 64 hex fragment).
- Sound when a paid job arrives: reuse `apps/agent/assets/ding.wav`.

## Pairing without a keyboard
Typing 64 characters with a TV remote is painful. Support all of: typing/pasting in an EditText, the phone
"Google TV" remote keyboard, and launch extras for adb:
`adb shell am start -n com.himmer.tv/.MainActivity --es link "<link>" --es printer "<ip>"`.
Do not add a new backend pairing endpoint.

## Project layout (already started)
`apps/tv-agent` is a Gradle project with two modules:
- `core/` (pure Kotlin/JVM, no Android classes, unit-tested): `Ipp.kt`, `IppClient.kt`, `JobWatcher.kt`,
  `JobOptions.kt`, `PairingLink.kt`, and `src/test/.../CoreTest.kt` with a fake IPP printer. These files are
  drafts: review them, run `gradle :core:test`, fix what fails, and do not weaken the tests to make them pass.
- `app/` (to build): `AndroidManifest.xml` (LAUNCHER + LEANBACK_LAUNCHER, INTERNET, FOREGROUND_SERVICE,
  RECEIVE_BOOT_COMPLETED, WAKE_LOCK, cleartext allowed for LAN printers only, server calls stay https in code),
  `MainActivity` (status screen), `AgentService` (foreground service: job loop + heartbeat), `HimmerApi`
  (HttpURLConnection + org.json), `Prefs`, `BootReceiver`, layout and vector banner/icon in HIMMER brand colours
  (Emerald `#00CE68`, Forest `#052E1B`, see `BRAND.md`).
- No AndroidX or third-party libraries unless unavoidable. `minSdk 26`, `targetSdk 30`, Java 17, Kotlin 1.9.x,
  AGP 8.5.x. Debug build is enough: `./gradlew :app:assembleDebug`. Generate the Gradle wrapper.

## Safety
- Do not flash, erase, root, or unlock anything. Do not touch the Airtel box except to sideload this app.
- Do not bypass Airtel's recharge lock or any carrier restriction.
- Do not commit secrets, tokens, or real printer addresses.

## Definition of done
1. `gradle :core:test` passes (report the real output).
2. `./gradlew :app:assembleDebug` builds an APK (report the path), and the app starts on an Android TV emulator.
3. End-to-end against a local/dev server and a fake or real IPP printer: pair, heartbeat shows the printer
   online in the existing dashboard, a paid job prints, status reaches `printed`, a forced failure reaches
   `print_failed` and refunds, and the temp PDF is deleted. Say clearly which of these you could not test.
4. `apps/tv-agent/README.md` explains in plain words: build, sideload with Downloader or adb, pair, set the
   printer IP, known limits (printer must be IPP + PDF, no USB, box may sleep).
5. Small commits on `claude/zen-ramanujan-25v4mq`. Do not open a pull request unless I ask.

Work in this order and show me the result of each step before the next: (1) core tests green, (2) app
module builds, (3) pairing + heartbeat, (4) print one job, (5) failure/refund and restart recovery, (6) README.
Ask me before changing anything outside `apps/tv-agent`.
