import { afterEach, describe, expect, test, vi } from 'vitest';
import worker from '../worker/index';

const env = {
  ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
  HEVY_CLIENT_ID: 'cid', HEVY_CLIENT_SECRET: 'secret', SESSION_SECRET: 'test-session-secret', APP_URL: 'https://rovym.app',
};
const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://rovym.app${path}`, init), env as never);
const cookieFrom = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(name + '='))!.split(';')[0];

afterEach(() => vi.unstubAllGlobals());

describe('sign-in and proxy', () => {
  test('full flow: login, callback, me, proxied read, routine create, logout', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u === 'https://hevy.com/api/token') {
        const body = new URLSearchParams(String(init!.body));
        expect(body.get('client_secret')).toBe('secret');
        return Response.json({ access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 3600, username: 'jane', profile_pic: null });
      }
      if (u.startsWith('https://api.hevyapp.com/v1/workouts')) return Response.json({ page: 1, page_count: 1, workouts: [] });
      if (u === 'https://api.hevyapp.com/v1/routines') return Response.json({ routine: [{ id: 'new' }] }, { status: 201 });
      return new Response('nope', { status: 500 });
    });

    const login = await call('/auth/login');
    expect(login.status).toBe(302);
    const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
    const stateCookie = cookieFrom(login, '__Host-rovym_state');

    const cb = await call(`/auth/callback?code=abc&state=${state}`, { headers: { cookie: stateCookie } });
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('/app');
    const session = cookieFrom(cb, '__Host-rovym_s');
    expect(session).not.toContain('acc-1'); // encrypted, not readable

    const me = await (await call('/api/me', { headers: { cookie: session } })).json() as { connected: boolean; username: string };
    expect(me).toMatchObject({ connected: true, username: 'jane' });

    const read = await call('/api/hevy/workouts?page=2&pageSize=10&evil=1', { headers: { cookie: session } });
    expect(read.status).toBe(200);
    const last = calls[calls.length - 1];
    expect(last.url).toBe('https://api.hevyapp.com/v1/workouts?page=2&pageSize=10');
    expect((last.init!.headers as Record<string, string>).authorization).toBe('Bearer acc-1');

    const routine = { title: 'ROVYM · Light Bench Day', notes: 'n', exercises: [{ exercise_template_id: '79D0BB3A', rest_seconds: 120, pinned_notes: [{ content: 'x' }], sets: [{ type: 'normal', weight_kg: 61.2, reps: 8 }] }] };
    const bad = await call('/api/routines', { method: 'POST', headers: { cookie: session, origin: 'https://evil.example', 'x-rovym': '1', 'content-type': 'application/json' }, body: JSON.stringify({ routine }) });
    expect(bad.status).toBe(403);
    const notOurs = await call('/api/routines', { method: 'POST', headers: { cookie: session, origin: 'https://rovym.app', 'x-rovym': '1', 'content-type': 'application/json' }, body: JSON.stringify({ routine: { ...routine, title: 'Something else' } }) });
    expect(notOurs.status).toBe(400);
    const ok = await call('/api/routines', { method: 'POST', headers: { cookie: session, origin: 'https://rovym.app', 'x-rovym': '1', 'content-type': 'application/json' }, body: JSON.stringify({ routine }) });
    expect(ok.status).toBe(201);
    const sent = JSON.parse(String(calls[calls.length - 1].init!.body));
    expect(sent.routine.folder_id).toBeNull();

    const out = await call('/auth/logout', { method: 'POST', headers: { cookie: session, origin: 'https://rovym.app' } });
    expect(out.headers.getSetCookie()[0]).toContain('Max-Age=0');
  });

  test('refresh happens only in /api/me, and rotates the token', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
      if (String(url) === 'https://hevy.com/api/token') {
        const body = new URLSearchParams(String(init!.body));
        n++;
        if (body.get('grant_type') === 'authorization_code') return Response.json({ access_token: 'a1', refresh_token: 'r1', expires_in: 60 });
        expect(body.get('refresh_token')).toBe('r1');
        return Response.json({ access_token: 'a2', refresh_token: 'r2', expires_in: 3600 });
      }
      return new Response('x', { status: 500 });
    });
    const login = await call('/auth/login');
    const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
    const cb = await call(`/auth/callback?code=c&state=${state}`, { headers: { cookie: cookieFrom(login, '__Host-rovym_state') } });
    const s1 = cookieFrom(cb, '__Host-rovym_s');
    const me = await call('/api/me', { headers: { cookie: s1 } }); // expires in 60s -> refreshes
    expect(n).toBe(2);
    expect(cookieFrom(me, '__Host-rovym_s')).not.toBe(s1);
  });

  test('declined consent and forged cookies are handled', async () => {
    const declined = await call('/auth/callback?error=access_denied&state=x');
    expect(declined.headers.get('location')).toBe('/?connect=declined');
    const me = await (await call('/api/me', { headers: { cookie: '__Host-rovym_s=forged' } })).json();
    expect(me).toEqual({ connected: false });
  });

  test('every response carries security headers; cookies are __Host-, HttpOnly, Secure, Strict', async () => {
    const page = await call('/');
    const csp = page.headers.get('content-security-policy')!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(page.headers.get('strict-transport-security')).toContain('max-age=63072000');
    expect(page.headers.get('x-frame-options')).toBe('DENY');
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    const login = await call('/auth/login');
    const state = login.headers.getSetCookie()[0];
    expect(state).toMatch(/^__Host-rovym_state=.*HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
    expect(login.headers.get('content-security-policy')).toBeTruthy();
  });

  test('state-changing requests without a same-origin signal are refused', async () => {
    const noOrigin = await call('/auth/logout', { method: 'POST' });
    expect(noOrigin.status).toBe(403);
    const crossSite = await call('/auth/logout', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } });
    expect(crossSite.status).toBe(403);
    const sameSite = await call('/auth/logout', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } });
    expect(sameSite.status).toBe(200);
    expect(sameSite.headers.get('clear-site-data')).toContain('cookies');
    const put = await call('/', { method: 'PUT' });
    expect(put.status).toBe(405);
  });

  test('sessions end 60 days after sign-in, even when refreshed', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600, username: 'jane' }));
    const login = await call('/auth/login');
    const state = new URL(login.headers.get('location')!).searchParams.get('state');
    const cb = await call(`/auth/callback?code=c&state=${state}`, { headers: { cookie: cookieFrom(login, '__Host-rovym_state') } });
    const session = cookieFrom(cb, '__Host-rovym_s');
    expect(cb.headers.getSetCookie().find((c) => c.startsWith('__Host-rovym_s='))).toContain('SameSite=Strict');
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 61 * 24 * 3600 * 1000);
    const me = await (await call('/api/me', { headers: { cookie: session } })).json();
    expect(me).toEqual({ connected: false });
    vi.restoreAllMocks();
  });

  test('oversized or non-JSON routine requests are refused', async () => {
    const h = { origin: 'https://rovym.app', 'x-rovym': '1' };
    expect((await call('/api/routines', { method: 'POST', headers: h, body: '{}' })).status).toBe(415);
    const big = JSON.stringify({ routine: { title: 'ROVYM', notes: 'x'.repeat(20000) } });
    expect((await call('/api/routines', { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: big })).status).toBe(413);
  });
});

describe('workout videos', () => {
  async function signIn() {
    const login = await call('/auth/login');
    const state = new URL(login.headers.get('location')!).searchParams.get('state');
    const cb = await call(`/auth/callback?code=c&state=${state}`, { headers: { cookie: cookieFrom(login, '__Host-rovym_state') } });
    return cookieFrom(cb, '__Host-rovym_s');
  }
  const hevy = (media: unknown[], seen: string[] = []) => async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    seen.push(u + (init?.headers && (init.headers as Record<string, string>).range ? ` range=${(init.headers as Record<string, string>).range}` : ''));
    if (u === 'https://hevy.com/api/token') return Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600, username: 'jane' });
    if (u === 'https://api.hevyapp.com/v1/workouts/abc12345-0000') return Response.json({ id: 'abc12345-0000', media });
    if (u === 'https://cdn.example.com/workout-videos/v.mp4') return new Response('VIDEO', { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-4/100', 'accept-ranges': 'bytes', 'content-length': '5' } });
    if (u === 'https://cdn.example.com/workout-videos/v.jpg') return new Response('JPG', { headers: { 'content-type': 'image/jpeg' } });
    if (u === 'https://cdn.example.com/page.html') return new Response('<html>', { headers: { 'content-type': 'text/html' } });
    return new Response('nope', { status: 404 });
  };

  test('streams only the video Hevy lists on your own workout, with byte ranges', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', hevy([{ type: 'image', url: 'https://cdn.example.com/x.jpg' }, { type: 'video', url: 'https://cdn.example.com/workout-videos/v.mp4', thumbnail_url: 'https://cdn.example.com/workout-videos/v.jpg' }], seen));
    const s = await signIn();
    const res = await call('/api/hevy/workout-media?workout=abc12345-0000&i=1', { headers: { cookie: s, range: 'bytes=0-4' } });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('content-range')).toBe('bytes 0-4/100');
    expect(await res.text()).toBe('VIDEO');
    expect(seen).toContain('https://cdn.example.com/workout-videos/v.mp4 range=bytes=0-4');
    const thumb = await call('/api/hevy/workout-media?workout=abc12345-0000&i=1&thumb=1', { headers: { cookie: s } });
    expect(thumb.headers.get('content-type')).toBe('image/jpeg');
  });

  test('refuses anything else', async () => {
    vi.stubGlobal('fetch', hevy([
      { type: 'image', url: 'https://cdn.example.com/workout-videos/v.jpg' },
      { type: 'video', url: 'http://cdn.example.com/workout-videos/v.mp4' },
      { type: 'video', url: 'https://cdn.example.com/page.html' },
    ]));
    expect((await call('/api/hevy/workout-media?workout=abc12345-0000&i=0')).status).toBe(401); // not signed in
    const s = await signIn();
    const get = async (q: string) => (await call(`/api/hevy/workout-media?${q}`, { headers: { cookie: s } })).status;
    expect(await get('workout=../../evil&i=0')).toBe(400);
    expect(await get('workout=abc12345-0000&i=-1')).toBe(400);
    expect(await get('workout=abc12345-0000&url=https://evil.example')).toBe(404); // a URL from the browser is ignored; media 0 is an image
    expect(await get('workout=abc12345-0000&i=1')).toBe(404); // not https
    expect(await get('workout=abc12345-0000&i=2')).toBe(415); // not a video
    expect(await get('workout=other-000000&i=0')).toBe(404); // not found at Hevy
  });

  test('the security policy allows the pose model and local videos, nothing more', async () => {
    const csp = (await call('/')).headers.get('content-security-policy')!;
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("media-src 'self' blob:");
    expect(csp).toContain("connect-src 'self';");
    // Cloudflare Web Analytics is the only third party allowed anywhere in the policy.
    const hosts = [...csp.matchAll(/https:\/\/([^/\s;]+)/g)].map((m) => m[1]);
    expect(new Set(hosts)).toEqual(new Set(['static.cloudflareinsights.com']));
  });
});

test('a missing script is an uncached 404, never the app page', async () => {
  const page = { fetch: async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }) };
  const get = (path: string) => worker.fetch(new Request(`https://rovym.app${path}`), { ...env, ASSETS: page } as never);
  const missing = await get('/static/index-abc123.js');
  expect(missing.status).toBe(404);
  expect(missing.headers.get('cache-control')).toBe('no-store');
  for (const path of ['/', '/app', '/form', '/privacy', '/privacy.html']) expect((await get(path)).status).toBe(200);
});
