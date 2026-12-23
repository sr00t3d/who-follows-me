# Who Follows Me?

Português: [README-ptbr.md](README-ptbr.md) | [Project page](https://perciocastelo.com.br/projetos/en/who-follows-me.html) | [Chrome Web Store](https://chromewebstore.google.com/detail/who-follows-me/ecfokafaabljgocaeheiejiffmdhbgll) | [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/who-follows-me-instagram/fheodjnfdpgedfhcocfmmmjpognglcbe) | [Releases](https://github.com/sr00t3d/who-follows-me/releases)

![License](https://img.shields.io/github/license/sr00t3d/who-follows-me) ![JavaScript](https://img.shields.io/badge/language-JavaScript-green.svg) ![Version](https://img.shields.io/badge/version-2.0.7-blue.svg)

<img width="700" src="who-follows-me-cover.webp" alt="Who Follows Me cover" />

**Who Follows Me?** is an open-source browser extension (Manifest V3) for Chrome, Edge and Firefox that checks who does not follow you back on Instagram. Everything runs locally inside your active browser session: no external backend, no password prompt, and no third-party telemetry.

Most third-party unfollower tools ask for your Instagram credentials or fire bursts of requests until your account gets flagged. This extension reads your following list at human-like intervals, stores snapshots in `chrome.storage.local` scoped to your user ID, and enforces cooldowns before any unfollow batch can trigger a block.

## Quick start

**Install:** [Chrome Web Store](https://chromewebstore.google.com/detail/who-follows-me/ecfokafaabljgocaeheiejiffmdhbgll) or [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/who-follows-me-instagram/fheodjnfdpgedfhcocfmmmjpognglcbe) (Firefox version under review at Mozilla Add-ons; manual packages for all three browsers are on the [Releases](https://github.com/sr00t3d/who-follows-me/releases) page) — or manually: `git clone https://github.com/sr00t3d/who-follows-me.git`, open `chrome://extensions/`, enable Developer mode and **Load unpacked** on the cloned folder. Then sign in at instagram.com and click the extension icon. Full details in [Installation](#installation) below.

## What changed in v2.0.7

- Filters for verified, private and no-photo profiles, copy only the checked profiles, and Excel (.xlsx) export of the visible list — generated locally, no external library.
- Full backup and restore: history, protected profiles, notes and settings in one JSON file you keep.
- Side panel (Chrome/Edge) and sidebar (Firefox) showing the last check list next to Instagram.
- v2.0.6 added the analysis history chart and TXT export.

## What changed in v2.0.5

- Lost followers tab fixed: the list now shows people who unfollowed you even if you no longer follow them (before, the counter showed a number and the list came up empty), and anyone who follows you again leaves the lost history on the next analysis.
- Expired profile photos no longer render as broken images: an initial-letter avatar appears instead.
- Firefox package (`build-firefox.js`, event-page background, no data collection declared) and Microsoft Edge listing, with the same features. Edge is published; Firefox is under review at Mozilla Add-ons.

Also in the 2.0.4 line: plain-language interface in Portuguese, English and Spanish, a three-step onboarding per account, importing Instagram's official data file (ZIP/JSON) with zero requests and no unfollow in file mode, resuming an interrupted analysis, basic accessibility, automated tests with CI, and a one-click diagnostic copy that contains no profile names.

## What changed in v2.0.4

Security hardening from a local audit of v2.0.3 (which localized the Chrome Web Store listing in English and Portuguese):

- CSV export now neutralizes spreadsheet formula injection in profile names and notes.
- Removed the unused `i.instagram.com` host permission; the extension now requests host access to `www.instagram.com` only.
- Profile picture URLs are accepted only over `https:` before rendering or storage.
- The background worker now rejects runtime messages that do not come from this extension itself.
- Store listing repositioned after competitor research: free with no profile limit up front, keyword-rich PT-BR title, and a new Spanish store locale (`_locales/es`) matching the existing ES interface.

## What changed in v2.0.2

Instagram changed its web routing and anti-CSRF verification, causing legacy `/api/v1/web/friendships/<id>/unfollow/` calls to return `404` and older `X-ASBD-ID` headers (`129477`) to receive an HTML shell instead of JSON. Version 2.0.2 fixes the unfollow pipeline and tightens rate-limit safety:

- Updated `X-ASBD-ID` to `359341` across REST and background endpoints.
- Added a `MAIN` world execution bridge (`chrome.scripting.executeScript`) in `background.js` so unfollow `POST` requests carry first-party `Origin`/`Sec-Fetch-Site` headers along with session tokens (`fb_dtsg`, `jazoest`, `lsd`, `X-Web-Session-ID`, and `X-IG-WWW-Claim`), with an authenticated Relay GraphQL fallback (`usePolarisUnfollowMutation`).
- Verified unfollow completion against `friendship_status.following === false` and decremented local counters right away without forcing a rescan.
- Removed automatic `web_profile_info` requests on scroll and hover, eliminating console `404` noise and unnecessary rate-limit pressure.
- Added jittered delays (`350-700ms`) between `show_many` batches, raised the page safety cap from 100 to 1,000 pages for large accounts, and reduced intermediate DOM re-renders during scans.
- Added automatic batch abort on `429`, `feedback_required`, or `challenge_required`, plus automatic 12-20s breathing pauses every 12 unfollows on larger batches.
- Added a `Safe Batch (15)` quick action and `Shift + Click` range selection on the profile list.

Earlier in v2.0.1, list scanning moved off the retired GraphQL `query_hash` endpoint (which had started returning empty `edges` arrays) to `/api/v1/friendships/<id>/following/` and `/api/v1/friendships/show_many/` with automatic `/followers/` pagination fallback.

## Features

- Scheduled background scans via `chrome.alarms` (hourly intervals, fixed daily time, or selected weekdays) with desktop notifications and an icon badge counter when someone unfollows you.
- Lost followers tracker that diffs consecutive snapshots and records when each account unfollowed you.
- Reciprocity and composition panel showing mutual ratio, private accounts, verified profiles, and accounts without a profile picture.
- Whitelist and profile notes stored locally, with bulk protect/unprotect actions and JSON backup import/export.
- Filters for non-followers, mutuals, lost followers, protected accounts, notes, verified, private, default avatar, and audience size tiers.
- Safe mode, simulation mode (dry run), custom delay ranges, and failure queue retry.
- CSV and JSON report export.
- Light theme and Discord-inspired dark theme, plus Portuguese, English, and Spanish UI options.

## Installation

### Browser stores

- Chrome Web Store: https://chromewebstore.google.com/detail/who-follows-me/ecfokafaabljgocaeheiejiffmdhbgll
- Microsoft Edge Add-ons: https://microsoftedge.microsoft.com/addons/detail/who-follows-me-instagram/fheodjnfdpgedfhcocfmmmjpognglcbe
- Firefox Add-ons: under review; until it is approved, use the Firefox package from [Releases](https://github.com/sr00t3d/who-follows-me/releases) or load it temporarily via `about:debugging`.

### Manual install (developer mode)

1. Clone this repository:
   ```bash
   git clone https://github.com/sr00t3d/who-follows-me.git
   ```
2. Open `chrome://extensions/` in Chrome, Brave, Edge, or Opera.
3. Turn on **Developer mode** in the top right corner.
4. Click **Load unpacked** and select the `who-follows-me` folder.

To syntax-check and build the release archive locally:

```bash
npm run check
npm run build:zip        # Chrome/Edge package
node build-firefox.js    # Firefox package
```

## How to use

1. Sign in to [instagram.com](https://www.instagram.com).
2. Click the **Who Follows Me?** icon in the browser toolbar (if you are on another tab, it opens Instagram first).
3. Wait for the two-step scan (reading following list, then checking reciprocity) and filter or export the results.
4. Before unfollowing in bulk, protect accounts you want to keep or test the selection with **Simulation mode** enabled.

## Tech stack

- Vanilla JavaScript (ES2022+)
- Chrome Extension Manifest V3 (`scripting`, `storage`, `alarms`, `notifications`)
- CSS3 custom properties and virtualized list rendering

## License

Licensed under the [Apache License 2.0](LICENSE).

---
*Disclaimer: This project is independent and is not affiliated with, authorized, or endorsed by Instagram or Meta Platforms, Inc.*
