# Security Policy

## Supported Versions

Security updates are provided for the latest release of **Nocturne**.

| Version | Supported |
| --- | --- |
| Latest release (`1.x`) | :white_check_mark: |
| Older releases | :x: |

## Reporting a Vulnerability

If you discover a security vulnerability in **Nocturne**, please **do not** open a public GitHub Issue.

Instead, report it privately via [GitHub Security Advisories](https://github.com/ryandezall-afk/nocturne/security/advisories/new) with:
- A clear description of the issue and affected component (`src/`, `src-tauri/`, or build/release pipeline).
- Steps to reproduce or a proof of concept.
- Any suggested remediation.

We will acknowledge reports as quickly as possible and work on a fix before any public disclosure.

## Security Model & Boundaries

Nocturne is designed with strict separation between public client builds, optional cloud sync, and self-hosted server credentials:

1. **Zero Private Data in Public Builds:** No personal server URLs, private API keys, `sb_secret_` service-role keys, or signing keystores are committed to this repository or bundled into releases.
2. **Local-Only Storage When Standalone:** When used without signing in, all library metadata, reading progress, bookmarks, and downloaded vault files remain strictly on your device.
3. **Supabase RLS Isolation:** When signed into a Power of Simple account, cloud-synced records (library, progress, bookmarks, source preferences, linked servers) are protected by Supabase Row-Level Security so users can only read and modify their own rows.
4. **Server-Side API Keys via Power of Simple Proxy:** Third-party media-stack credentials (Readarr, Prowlarr, Audiobookshelf, Kavita, Komga) remain on your self-hosted [`pos-agent`](https://github.com/ryandezall-afk/Power_of_simple) server and are accessed through authenticated proxy endpoints rather than shipped in the client.
5. **Sanitized Reader HTML & Restricted Native Capabilities:** Untrusted HTML from EPUB archives and web novel sources is sanitized with a DOM allowlist before rendering. Native file commands are scoped to the user's `Documents/Nocturne` directory with canonical path checks, and in-app update downloads strictly validate official `https://github.com/ryandezall-afk/nocturne/releases/download/` URLs.

## Self-Hosting & Usage Hardening Checklist

When connecting Nocturne to a self-hosted **Power of Simple** Home Server:
1. Never expose your `pos-agent` port directly to the public internet over plain HTTP — place it behind **Tailscale**, **WireGuard**, or a **TLS reverse proxy** (Caddy, Nginx, Traefik).
2. Protect your server API key and never paste it into public issues, logs, or screenshots.
3. Keep Nocturne updated to the latest release to receive reader sanitization, dependency, and Tauri runtime security fixes.
