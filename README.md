<p align="center">
  <img src="public/nocturne-logo.png" width="120" alt="Nocturne logo" />
</p>

<h1 align="center">Nocturne</h1>

<p align="center">
  <strong>Cross-platform book, light novel, manga, and audiobook companion app for Android, Windows, macOS, Linux, and the Web.</strong>
</p>

<p align="center">
  <a href="https://github.com/ryandezall-afk/nocturne/releases/latest">
    <img src="https://img.shields.io/github/v/release/ryandezall-afk/nocturne?style=flat-square&color=00F2FE&label=release" alt="Latest Release" />
  </a>
  <a href="https://github.com/ryandezall-afk/nocturne/actions/workflows/build-apps.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/ryandezall-afk/nocturne/build-apps.yml?style=flat-square&label=build" alt="Build Status" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/ryandezall-afk/nocturne?style=flat-square&color=C084FC" alt="License: AGPL-3.0" />
  </a>
  <img src="https://img.shields.io/badge/platforms-Android%20%7C%20Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-1E293B?style=flat-square" alt="Supported Platforms" />
</p>

**Nocturne** is a unified reader and audiobook player built for the [**Power of Simple**](https://github.com/ryandezall-afk/Power_of_simple) ecosystem. Read EPUBs and light novels, browse manga and webtoons, and listen to audiobooks—completely standalone with zero login, synced across devices with a free Power of Simple account, or supercharged by your own self-hosted home server.

---

## Table of Contents

- [3-Tier Architecture](#3-tier-architecture)
- [Core Features](#core-features)
- [Security Model & Privacy](#security-model--privacy)
- [Installation & Downloads](#installation--downloads)
- [Local Development & Environment Setup](#local-development--environment-setup)
- [Disclaimer](#disclaimer)
- [Ecosystem & License](#ecosystem--license)

---

## 3-Tier Architecture

Nocturne scales cleanly from a zero-account offline reader to a full self-hosted media companion:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                             Nocturne App                                │
│               Android / Windows / macOS / Linux / Web                   │
└───────────┬──────────────────────────┬─────────────────────────┬────────┘
            │                          │                         │
   Tier 1: Standalone         Tier 2: Cloud Sync        Tier 3: Home Server
   (Zero Login Required)      (Power of Simple Acct)    (Optional Superpowers)
            │                          │                         │
            ▼                          ▼                         ▼
┌───────────────────────┐  ┌───────────────────────┐  ┌───────────────────────┐
│ 15 Direct/Public      │  │ Supabase (RLS)        │  │ Power of Simple       │
│ Sources + Custom OPDS │  │ Library, Progress,    │  │ pos-agent (HTTPS/LAN) │
│ Local Vault (.epub,   │  │ Bookmarks, Sources &  │  │ Readarr / Prowlarr,   │
│ .cbz, .m4b, .mp3)     │  │ Preferences Sync      │  │ Audiobookshelf,       │
│                       │  │                       │  │ Kavita, Komga &       │
│                       │  │                       │  │ /mnt/media Storage    │
└───────────────────────┘  └───────────────────────┘  └───────────────────────┘
```

1. **Standalone (Zero Login Required):** Launch immediately with no account and no server. Browse 15 built-in direct/public sources, add custom OPDS/HTTP sources, import local `.epub`, `.cbz`, `.m4b`, and `.mp3` files, and stream or download titles into your on-device offline vault.
2. **Power of Simple Account (No Server Required):** Sign in with a free Power of Simple account (or scan a QR sign-in code) to sync your library, reading progress, bookmarks, source list, and reading preferences across devices via Row-Level Security (RLS) protected Supabase tables.
3. **Home Server Superpowers (Optional):** Automatically discovers a linked [**Power of Simple**](https://github.com/ryandezall-afk/Power_of_simple) Home Server (`pos-agent`) to unlock Readarr/Prowlarr indexers, VPN-protected download queue management, direct streaming from **Audiobookshelf**, **Kavita**, and **Komga**, and `/mnt/media` storage management.

---

## Core Features

- **Smart Search & Source Manager:** Unified multi-source discovery across **15 built-in standalone adapters**—eBooks (*Open Library, Wikisource, Project Gutenberg, Standard Ebooks, Internet Archive*), Manga & Manhwa (*MangaDex, Weeb Central, MangaBat, MangaPill, MangaKatana*), Light & Web Novels (*ReadNovelFull, Tapas Novels, Syosetu*), and Audiobooks (*LibriVox, Internet Archive Audiobooks*)—plus custom OPDS/HTTP sources, priority ordering, latency checks, and intelligent result grouping.
- **Instant Streaming vs. Offline Downloads:** Open EPUBs, web novel chapters, manga chapters, and audiobooks immediately with zero-storage streaming, or pin/download them to your local vault (and mirrored `Documents/Nocturne` folder on native builds) for full offline access.
- **Dual Readers (EPUB / Light Novel + Manga / Webtoon):**
  - **EPUB & Light Novel Reader:** Paginated and vertical scroll modes, 4 themes (*Midnight Navy, OLED Amber, Warm Sepia, Paper Light*), customizable fonts (*Serif, Sans, Dyslexic, Mono*), font size, line height, margins, highlights with notes, bookmarks, in-book search, offline dictionary lookup, and live web-novel chapter navigation.
  - **Manga & Webtoon Reader:** Right-to-Left (RTL), Left-to-Right (LTR), and vertical Webtoon strip modes, double-spread support, contrast boost, margin trim, zoom controls, chapter switcher, and `.cbz` archive extraction.
- **Audiobook Player:** Persistent floating mini-player and expandable full-screen player supporting `.m4b`/`.mp3` local imports, direct streaming, and Audiobookshelf playback—complete with variable speed (`0.75×`–`2.5×`), sleep timer, chapter list, skip controls, and timestamped bookmarks.
- **In-App Updates:** Automatic update checks against official GitHub Releases (throttled every 6 hours) with native installer launch on Windows/macOS and one-tap browser download handoff on Android and Linux.

---

## Security Model & Privacy

- **Zero Private Data in Public Builds:** Public builds contain no private API keys, personal server URLs, or signing secrets. Only public, RLS-protected Supabase client configuration is embedded (and can be overridden via environment variables).
- **Local-Only by Default:** In Standalone mode, your library, vault files, reading progress, and preferences stay strictly on your device—no account or cloud connection is required.
- **Supabase RLS Isolation:** When signed into a Power of Simple account, synced rows (library items, progress, bookmarks, preferences, linked servers) are isolated per user via Supabase Row-Level Security.
- **Server-Side API Keys:** Third-party service keys (Readarr, Prowlarr, Audiobookshelf, Kavita, Komga) stay on your self-hosted `pos-agent` server and are never exposed in client builds.
- **Sanitized Reader Rendering:** Untrusted HTML from EPUB archives and web novel sources is sanitized via a strict DOM allowlist before rendering inside the reader.

**Reporting vulnerabilities:** Please do **not** open a public issue. Follow [**SECURITY.md**](./SECURITY.md) and report privately via GitHub Security Advisories.

---

## Installation & Downloads

Pre-built binaries are published on the [**GitHub Releases**](https://github.com/ryandezall-afk/nocturne/releases/latest) page.

### Android (Phone & Tablet)
1. Download `Nocturne-android-arm64.apk` from [**GitHub Releases**](https://github.com/ryandezall-afk/nocturne/releases/latest) on your device.
2. Tap the signed `.apk` file to install (enable **Install unknown apps** for your browser or Files app if prompted).
3. Future updates can be installed in-place from **Settings → Check for Updates** without losing your local library or vault.

### Windows, macOS & Linux Desktop
- **Windows (64-bit):** Download `Nocturne_<version>_x64-setup.exe` and run the installer (if SmartScreen prompts on an unsigned build, click **More info → Run anyway**).
- **macOS (Apple Silicon):** Download `Nocturne_<version>_aarch64.dmg`, drag **Nocturne** to **Applications**, and right-click → **Open** on first launch.
- **Linux Desktop:**
  - **`.AppImage` (Portable, any distro):**
    ```bash
    chmod +x Nocturne*.AppImage
    ./Nocturne*.AppImage
    ```
  - **`.deb` (Ubuntu / Debian):**
    ```bash
    sudo apt install ./nocturne_*.deb
    ```

### How In-App Updates Work
Nocturne checks the public GitHub Releases API (`api.github.com/repos/ryandezall-afk/nocturne/releases/latest`) for newer versions:
- **Windows & macOS:** Downloads the official release installer directly from `github.com/ryandezall-afk/nocturne/releases/download/...` and launches it natively.
- **Android & Linux:** Opens the matching release asset in your system browser/download manager so you can install it in-place.

---

## Local Development & Environment Setup

### Prerequisites
- **Node.js** 22+ and **npm**
- **Rust** (stable toolchain) + platform Tauri prerequisites (only required for native desktop/mobile builds)

### 1. Configure Environment Variables
Copy `.env.example` to `.env.local` (never commit `.env.local` or real secrets):

```bash
cp .env.example .env.local
```

Edit `.env.local` if you want to point at your own Supabase project:

```env
VITE_SUPABASE_URL="https://your-project.supabase.co"
VITE_SUPABASE_ANON_KEY="your-supabase-publishable-or-anon-key"
```

### 2. Install & Run

```bash
# Install dependencies
npm install

# Start Vite dev server (http://localhost:1420)
npm run dev

# Typecheck & run unit tests
npm run lint
npm run test

# Production web build
npm run build
```

### 3. Native Desktop & Mobile Builds (Tauri v2)

```bash
# Run desktop app in development mode
npm run tauri -- dev

# Build native desktop installers
npm run tauri -- build

# Build Linux .deb and .AppImage bundles
npm run tauri:linux
```

---

## Disclaimer

Nocturne is a general-purpose client, reader, and media-player application. **Nocturne does not host, store, index, or distribute any copyrighted books, manga, light novels, or audiobooks.** Users are solely responsible for the local files they import, the third-party sources or OPDS feeds they configure, and the self-hosted servers they connect, and for ensuring their use complies with applicable copyright laws.

---

## Ecosystem & License

- **Companion Server & Ecosystem:** [**Power of Simple**](https://github.com/ryandezall-afk/Power_of_simple)
- **Security Policy:** [**SECURITY.md**](./SECURITY.md)
- **License:** Nocturne is licensed under the [**GNU Affero General Public License v3.0 (AGPL-3.0)**](./LICENSE).
