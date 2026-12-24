// ROVYM server: Hevy sign-in, a narrow proxy to the Hevy API, and static files.
// Runs on Cloudflare Workers. Workout data passes straight through to the
// browser, where it is analysed; nothing is stored on the server.

interface Env {
  ASSETS: Fetcher;
  HEVY_CLIENT_ID: string;
  HEVY_CLIENT_SECRET: string;
  SESSION_SECRET: string; // any long random string
  APP_URL: string;        // e.g. https://rovym.app or http://localhost:3000
}

interface Session {
  v?: 1;       // format version
  i?: number;  // first sign-in, ms epoch (sessions end 60 days after this, even with refreshes)
  a: string;   // access token
  r: string;   // refresh token (single use, rotates)
  x: number;   // access token expiry, ms epoch
  u?: string;  // Hevy username
  p?: string | null; // profile picture
}

const HEVY_AUTHORIZE = 'https://hevy.com/oauth/authorize';
const HEVY_TOKEN = 'https://hevy.com/api/token';
const HEVY_API = 'https://api.hevyapp.com';
const SESSION_COOKIE = 'rovym_s';
const STATE_COOKIE = 'rovym_state';
const SESSION_MAX_AGE = 60 * 60 * 24 * 60; // 60 days, in seconds
const MAX_BODY = 16 * 1024;

// Sent with every response, pages and API alike.
const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': [
    "default-src 'none'",
    // 'wasm-unsafe-eval' lets the in-browser form check run its WebAssembly pose model. It does not allow JavaScript eval.
    // The Cloudflare entries are its Web Analytics script, which reports back to this site's own /cdn-cgi/rum. Nothing else third-party may load.
    "script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com/beacon.min.js https://static.cloudflareinsights.com/beacon.min.js/",
    "style-src 'self'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    'upgrade-insecure-requests',
  ].join('; '),
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'x-permitted-cross-domain-policies': 'none',
};

// Only these Hevy reads are reachable through the proxy.
const READ_ALLOW = new Set(['workouts', 'exercise_templates', 'body_measurements', 'routines', 'user/info']);

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return secure(await route(req, env));
  },
} satisfies ExportedHandler<Env>;

async function route(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/auth/login' && req.method === 'GET') return login(env);
      if (url.pathname === '/auth/callback') return await callback(req, env, url);
      if (url.pathname === '/auth/logout' && req.method === 'POST') return logout(req, env);
      if (url.pathname === '/api/me') return await me(req, env);
      if (url.pathname === '/api/hevy/workout-media' && req.method === 'GET') return await workoutMedia(req, env, url);
      if (url.pathname.startsWith('/api/hevy/') && req.method === 'GET') return await proxyRead(req, env, url);
      if (url.pathname === '/api/routines' && req.method === 'POST') return await createRoutine(req, env);
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return json({ error: 'not_found' }, 404);
      if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405);
      return await asset(req, env, url);
    } catch (err) {
      console.error('rovym error', (err as Error).message);
      return json({ error: 'server_error' }, 500);
    }
}

// Unknown addresses get the app's page, which is right for /app but wrong for a missing script or font. While a new
// version rolls out, a new script can be missing for a moment; if the page were sent in its place, caches could keep
// that wrong copy and leave visitors with a blank screen. So a missing file is a plain 404 that is never cached.
async function asset(req: Request, env: Env, url: URL): Promise<Response> {
  const res = await env.ASSETS.fetch(req);
  const isFile = /\.[a-z0-9]+$/i.test(url.pathname) && !url.pathname.endsWith('.html');
  if (isFile && (res.headers.get('content-type') ?? '').startsWith('text/html')) {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
  }
  return res;
}

function secure(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  out.headers.delete('x-powered-by');
  return out;
}

// ---------- auth ----------
function login(env: Env): Response {
  const state = randomHex(24);
  const target = new URL(HEVY_AUTHORIZE);
  target.searchParams.set('client_id', env.HEVY_CLIENT_ID);
  target.searchParams.set('redirect_uri', `${env.APP_URL}/auth/callback`);
  target.searchParams.set('state', state);
  return redirect(target.toString(), [cookie(env, STATE_COOKIE, state, 600, 'Lax')]);
}

async function callback(req: Request, env: Env, url: URL): Promise<Response> {
  const expected = readCookie(req, cookieName(env, STATE_COOKIE));
  const clearState = cookie(env, STATE_COOKIE, '', 0, 'Lax');
  if (url.searchParams.get('error')) return redirect('/?connect=declined', [clearState]);
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!expected || !state || !safeEqual(state, expected) || !code || code.length > 512) return redirect('/?connect=failed', [clearState]);

  const tokens = await tokenRequest(env, { grant_type: 'authorization_code', code });
  if (!tokens) return redirect('/?connect=failed', [clearState]);
  const session: Session = {
    v: 1, i: Date.now(),
    a: tokens.access_token, r: tokens.refresh_token, x: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    u: tokens.username, p: tokens.profile_pic ?? null,
  };
  return redirect('/app', [clearState, cookie(env, SESSION_COOKIE, await seal(env, session), SESSION_MAX_AGE)]);
}

function logout(req: Request, env: Env): Response {
  if (!sameOrigin(req, env)) return json({ error: 'forbidden' }, 403);
  const res = json({ ok: true }, 200, [cookie(env, SESSION_COOKIE, '', 0)]);
  res.headers.set('clear-site-data', '"cookies", "storage"');
  return res;
}

interface TokenResponse { access_token: string; refresh_token: string; expires_in?: number; username?: string; profile_pic?: string | null }

async function tokenRequest(env: Env, fields: Record<string, string>): Promise<TokenResponse | null> {
  const res = await fetch(HEVY_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ ...fields, client_id: env.HEVY_CLIENT_ID, client_secret: env.HEVY_CLIENT_SECRET }),
    redirect: 'manual',
  });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as TokenResponse | null;
  return body?.access_token && body?.refresh_token ? body : null;
}

// The only place that refreshes. The browser calls this before loading data,
// and again after any 401, so two refreshes never race (Hevy refresh tokens are single use).
async function me(req: Request, env: Env): Promise<Response> {
  const s = await readSession(req, env);
  if (!s) return json({ connected: false });
  if (s.x - Date.now() > 120_000 && !new URL(req.url).searchParams.has('force')) {
    return json({ connected: true, username: s.u ?? null, profile_pic: s.p ?? null, expires_at: s.x });
  }
  const t = await tokenRequest(env, { grant_type: 'refresh_token', refresh_token: s.r });
  if (!t) return json({ connected: false, reason: 'reconnect' }, 200, [cookie(env, SESSION_COOKIE, '', 0)]);
  const next: Session = { ...s, a: t.access_token, r: t.refresh_token, x: Date.now() + (t.expires_in ?? 3600) * 1000 };
  return json(
    { connected: true, username: next.u ?? null, profile_pic: next.p ?? null, expires_at: next.x },
    200,
    [cookie(env, SESSION_COOKIE, await seal(env, next), sessionCookieAge(next))],
  );
}

// ---------- Hevy API ----------
async function proxyRead(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.slice('/api/hevy/'.length);
  if (!READ_ALLOW.has(path)) return json({ error: 'not_allowed' }, 403);
  const s = await readSession(req, env);
  if (!s) return json({ error: 'not_connected' }, 401);
  if (s.x <= Date.now()) return json({ error: 'expired' }, 401);
  const target = new URL(`${HEVY_API}/v1/${path}`);
  for (const key of ['page', 'pageSize']) {
    const v = url.searchParams.get(key);
    if (v && /^\d{1,4}$/.test(v)) target.searchParams.set(key, v);
  }
  const res = await fetch(target, { headers: { authorization: `Bearer ${s.a}`, accept: 'application/json' } });
  if (res.status === 404 && path !== 'user/info') return json({ page: 1, page_count: 0 }); // empty collections
  return new Response(res.body, {
    status: res.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...(res.headers.get('retry-after') ? { 'retry-after': res.headers.get('retry-after')! } : {}) },
  });
}

// Streams a video (or its thumbnail) that Hevy lists on one of the signed-in user's own workouts.
// The URL is never taken from the browser: ROVYM asks Hevy for the workout and uses the media it returns,
// so this can't be used to fetch anything else.
async function workoutMedia(req: Request, env: Env, url: URL): Promise<Response> {
  const workout = url.searchParams.get('workout') ?? '';
  const index = Number(url.searchParams.get('i') ?? '0');
  const thumb = url.searchParams.get('thumb') === '1';
  if (!/^[A-Za-z0-9-]{8,64}$/.test(workout) || !Number.isInteger(index) || index < 0 || index > 9) return json({ error: 'bad_request' }, 400);
  const s = await readSession(req, env);
  if (!s) return json({ error: 'not_connected' }, 401);
  if (s.x <= Date.now()) return json({ error: 'expired' }, 401);

  const w = await fetch(`${HEVY_API}/v1/workouts/${workout}`, { headers: { authorization: `Bearer ${s.a}`, accept: 'application/json' } });
  if (!w.ok) return json({ error: 'not_found' }, w.status === 401 ? 401 : 404);
  const body = (await w.json().catch(() => null)) as { media?: { type?: string; url?: string; thumbnail_url?: string }[] } | null;
  const media = body?.media?.[index];
  const target = thumb ? media?.thumbnail_url : media?.url;
  if (!media || media.type !== 'video' || !target) return json({ error: 'not_found' }, 404);
  let mediaUrl: URL;
  try { mediaUrl = new URL(target); } catch { return json({ error: 'not_found' }, 404); }
  if (mediaUrl.protocol !== 'https:') return json({ error: 'not_found' }, 404);

  // Pass through byte ranges so the video can seek.
  const range = req.headers.get('range');
  const upstream = await fetch(mediaUrl.toString(), { headers: range && /^bytes=\d*-\d*$/.test(range) ? { range } : {}, redirect: 'follow' });
  if (!(upstream.ok || upstream.status === 206)) return json({ error: 'media_unavailable' }, 502);
  const type = upstream.headers.get('content-type') ?? '';
  const allowed = thumb ? /^image\/(jpeg|png|webp)$/ : /^(video\/(mp4|quicktime|webm)|application\/octet-stream)$/;
  if (!allowed.test(type.split(';')[0].trim())) return json({ error: 'unsupported_media' }, 415);
  const h = new Headers({ 'content-type': thumb ? type : type.startsWith('video/') ? type : 'video/mp4', 'cache-control': 'private, no-store' });
  for (const k of ['content-length', 'content-range', 'accept-ranges']) { const v = upstream.headers.get(k); if (v) h.set(k, v); }
  return new Response(upstream.body, { status: upstream.status, headers: h });
}

async function createRoutine(req: Request, env: Env): Promise<Response> {
  if (!sameOrigin(req, env) || req.headers.get('x-rovym') !== '1') return json({ error: 'forbidden' }, 403);
  if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return json({ error: 'unsupported_media_type' }, 415);
  if (Number(req.headers.get('content-length') ?? '0') > MAX_BODY) return json({ error: 'too_large' }, 413);
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json({ error: 'too_large' }, 413);
  const s = await readSession(req, env);
  if (!s || s.x <= Date.now()) return json({ error: 'not_connected' }, 401);
  let body: { routine?: unknown } | null = null;
  try { body = JSON.parse(raw); } catch { body = null; }
  const routine = validateRoutine(body?.routine);
  if (!routine) return json({ error: 'invalid_routine' }, 400);
  const res = await fetch(`${HEVY_API}/v1/routines`, {
    method: 'POST',
    headers: { authorization: `Bearer ${s.a}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ routine: { ...routine, folder_id: null } }),
  });
  const out = await res.text();
  return new Response(res.ok ? out : JSON.stringify({ error: 'hevy_error', status: res.status }), { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

// Accept only the shape ROVYM creates, so the endpoint cannot be used for anything else.
function validateRoutine(r: unknown) {
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  if (typeof o.title !== 'string' || !o.title.startsWith('ROVYM') || o.title.length > 100) return null;
  if (typeof o.notes !== 'string' || o.notes.length > 500) return null;
  if (!Array.isArray(o.exercises) || o.exercises.length < 1 || o.exercises.length > 6) return null;
  const exercises = [];
  for (const e of o.exercises as Record<string, unknown>[]) {
    if (typeof e.exercise_template_id !== 'string' || !/^[A-Za-z0-9-]{4,64}$/.test(e.exercise_template_id)) return null;
    if (!Array.isArray(e.sets) || e.sets.length < 1 || e.sets.length > 10) return null;
    const sets = [];
    for (const st of e.sets as Record<string, unknown>[]) {
      const w = Number(st.weight_kg), reps = Number(st.reps);
      if (!(w > 0 && w < 1000) || !(Number.isInteger(reps) && reps > 0 && reps <= 50)) return null;
      sets.push({ type: 'normal', weight_kg: w, reps });
    }
    const notes = Array.isArray(e.pinned_notes) ? (e.pinned_notes as { content?: unknown }[]).filter((n) => typeof n.content === 'string' && n.content.length <= 500).slice(0, 3).map((n) => ({ content: n.content as string })) : [];
    exercises.push({ exercise_template_id: e.exercise_template_id, rest_seconds: Math.min(600, Math.max(0, Number(e.rest_seconds) || 90)), pinned_notes: notes, sets });
  }
  return { title: o.title, notes: o.notes, exercises };
}

// ---------- sessions (AES-GCM encrypted cookie) ----------
async function key(env: Env): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(env: Env, s: Session): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), new TextEncoder().encode(JSON.stringify(s))));
  const all = new Uint8Array(iv.length + ct.length);
  all.set(iv);
  all.set(ct, iv.length);
  return b64url(all);
}

async function readSession(req: Request, env: Env): Promise<Session | null> {
  const v = readCookie(req, cookieName(env, SESSION_COOKIE));
  if (!v || v.length > 4096) return null;
  try {
    const all = unb64url(v);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, await key(env), all.slice(12));
    const s = JSON.parse(new TextDecoder().decode(pt)) as Session;
    if (typeof s.a !== 'string' || typeof s.r !== 'string' || typeof s.x !== 'number') return null;
    if (s.i !== undefined && Date.now() - s.i > SESSION_MAX_AGE * 1000) return null; // hard 60-day limit
    return s;
  } catch {
    return null;
  }
}

// ---------- helpers ----------
// On https the cookies use the __Host- prefix: Secure, host-only, Path=/, so no subdomain can set or read them.
// The session cookie is SameSite=Strict, so no other site can make requests that carry it.
// The short-lived state cookie is Lax because it must survive the redirect back from Hevy.
function cookieName(env: Env, name: string): string {
  return env.APP_URL.startsWith('https://') ? `__Host-${name}` : name;
}

function cookie(env: Env, name: string, value: string, maxAge: number, sameSite: 'Strict' | 'Lax' = 'Strict'): string {
  const secure = env.APP_URL.startsWith('https://') ? '; Secure' : '';
  return `${cookieName(env, name)}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure}`;
}

function sessionCookieAge(s: Session): number {
  if (!s.i) return SESSION_MAX_AGE;
  return Math.max(0, Math.floor((s.i + SESSION_MAX_AGE * 1000 - Date.now()) / 1000));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie') ?? '';
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

// State-changing requests must come from ROVYM's own pages.
function sameOrigin(req: Request, env: Env): boolean {
  const origin = req.headers.get('origin');
  if (origin) return origin === new URL(env.APP_URL).origin;
  return req.headers.get('sec-fetch-site') === 'same-origin';
}

function redirect(location: string, cookies: string[] = []): Response {
  const h = new Headers({ location, 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 302, headers: h });
}

function json(data: unknown, status = 200, cookies: string[] = []): Response {
  const h = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(JSON.stringify(data), { status, headers: h });
}

function randomHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
