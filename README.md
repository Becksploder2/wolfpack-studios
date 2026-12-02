# Wolfpack Studios website

A static, GitHub Pages-ready website for Wolfpack Studios. It includes a browser-based WolfpackTV guide/player page that **reads from** the existing Cloudflare Worker API. It does not change Worker catalog data, Android APKs, schedules, or owner settings.

## Public pages

- `/` — Studio home and project directory
- `/watch/` — WolfpackTV schedule-based player, with channel number input and YouTube fallback
- `/downloads/` — TV installation instructions and placeholders for verified downloads

## Publish with GitHub Pages

1. In this repository, open **Settings → Pages**.
2. In **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Choose the **main** branch and **/(root)** folder, then **Save**.
4. GitHub will publish the site at `https://becksploder2.github.io/wolfpack-studios/` after deployment finishes.

The site works under this project subpath because all internal links are relative.

## WolfpackTV backend

The player requests:

`GET https://wolfpacktv.wolfpacktv.workers.dev/schedule/{channel}?fromMs={epochMs}&hours=8`

It selects the currently scheduled slot based on `serverNowMs`, uses its YouTube ID when present, and starts the embed near the scheduled offset. If embedding is prohibited, the viewer can open that video directly on YouTube.

**Testing still required:** Cross-origin GET to Worker must permit the GitHub Pages origin; /schedule output must contain a playable 11-character video ID and start/end timestamps; individual videos must permit embedding. The browser may require a user click before autoplay. The site does not claim to host video files.

## APK downloads

APK links are intentionally **not** present until a tested release file and a verified MediaFire or other public download URL are provided. GitHub Pages hosts the website, not the Android installer.

## Project status

This site is a first public release of the layout and schedule integration. It is not a copy of the prior chatgpt.site project because that project's exact source was not available for migration. Check the new web player against the Android guide before announcing synchronization as verified.
