# Security

Please report security problems privately through [GitHub security advisories](https://github.com/dpo76/rovym/security/advisories/new), not in public issues. I'll reply within a few days.

## How ROVYM protects your Hevy account

- **No database.** Workouts are fetched through ROVYM's server and analysed in your browser. Nothing is stored server-side.
- **Encrypted sign-in cookie.** Hevy tokens live only in an AES-GCM encrypted cookie that is `HttpOnly`, `Secure`, `SameSite=Strict` and uses the `__Host-` prefix, so scripts, other sites and subdomains can't read or set it.
- **Sessions expire.** A sign-in lasts at most 60 days, even when tokens refresh. Disconnecting clears cookies and site storage.
- **OAuth done server-side.** The client secret never reaches the browser. The sign-in uses a random `state` value checked in constant time.
- **Narrow API surface.** The proxy reaches five Hevy read endpoints only. The one write endpoint creates routines titled "ROVYM …" in the exact shape the app builds, checks same-origin, requires a custom header and JSON, and caps body size.
- **Strict browser policy.** Every response sends a Content Security Policy that allows one third party, Cloudflare Web Analytics (its script and its reporting address), and no other outside scripts, styles, fonts or connections (fonts are self-hosted), plus HSTS (preload), `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy, a locked-down permissions policy and cross-origin isolation headers.
- **Secrets.** `HEVY_CLIENT_SECRET` and `SESSION_SECRET` are Cloudflare encrypted secrets and are never committed.
