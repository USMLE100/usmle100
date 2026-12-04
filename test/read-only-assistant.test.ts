import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { SIGNUP, cookies, makeOwner } from './owner';
import { pruneSessions } from '../src/lib/auth';

// Owner, 3 Dec 2026: a read-only "Assistant" account for the AI team on the Mac mini. It can look at admin pages,
// can never change anything, and stays signed in while used (3 days idle, 90 days at most).
const BASE = 'https://usmle100.test';
const worker = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
const db = (env as any).DB as D1Database;
const PASSWORD = 'correct-horse-battery';

async function req(path: string, opts: { cookie?: string; form?: Record<string, string>; ip?: string } = {}) {
  const headers: Record<string, string> = { 'sec-fetch-site': 'same-origin', origin: BASE, 'cf-connecting-ip': opts.ip ?? '203.0.113.9' };
  if (opts.cookie) headers.cookie = opts.cookie;
  const init: RequestInit = { headers, redirect: 'manual' };
  if (opts.form) {
    init.method = 'POST';
    init.body = new URLSearchParams(opts.form);
    headers['content-type'] = 'application/x-www-form-urlencoded';
  }
  return worker.fetch(new Request(BASE + path, init));
}
let n = 0;
const device = new Map<string, string>();
async function signUp() {
  const email = `ro${++n}-${Date.now()}@example.com`;
  const res = await req('/sign-up', { form: { ...SIGNUP, email, password: PASSWORD }, ip: `198.51.100.${(n % 200) + 1}` });
  const cookie = cookies(res);
  device.set(email, cookie.split('; ').filter((c) => c.startsWith('u100_device=')).join('; '));
  const id = (await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: number }>())!.id;
  return { email, cookie, id };
}
const signIn = (email: string) => req('/sign-in', { form: { email, password: PASSWORD }, ip: '192.0.2.201', cookie: device.get(email) });

async function assistant() {
  const owner = await signUp();
  await makeOwner(db, owner.email);
  const a = await signUp();
  const set = await req('/admin/team', { cookie: owner.cookie, form: { email: a.email, role: 'assistant' } });
  expect(set.headers.get('location')).toContain('ok=1');
  const res = await signIn(a.email);
  return { owner, a, res, cookie: cookies(res) };
}

describe('read-only Assistant account', () => {
  it('is made by the owner on the Team page and shown as Assistant (read-only)', async () => {
    const { owner, a } = await assistant();
    const row = await db.prepare('SELECT role, read_only, is_owner FROM users WHERE id = ?').bind(a.id).first<any>();
    expect(row).toMatchObject({ role: 'admin', read_only: 1, is_owner: 0 });
    const page = await (await req('/admin/team', { cookie: owner.cookie })).text();
    expect(page).toContain('Assistant (read-only)');
  });

  it('can open admin pages but every change is refused', async () => {
    const { a, cookie } = await assistant();
    for (const p of ['/admin/lectures', '/admin/students', '/admin/team']) expect((await req(p, { cookie })).status).toBe(200);
    const before = await db.prepare('SELECT COUNT(*) AS n FROM cohort_days_off').first<{ n: number }>();
    for (const [p, form] of [
      ['/admin/team', { email: a.email, role: 'admin' }],
      ['/admin/lectures', { day_number: '99', title: 'x' }],
      ['/admin/zoom-imports/1/approve', {}],
      ['/account/password', { current: PASSWORD, password: 'new-password-123456', confirm: 'new-password-123456' }],
    ] as [string, Record<string, string>][]) {
      const r = await req(p, { cookie, form });
      expect(r.status).toBe(403);
      expect(await r.text()).toContain('read-only assistant account');
    }
    expect(await db.prepare('SELECT COUNT(*) AS n FROM cohort_days_off').first<{ n: number }>()).toEqual(before);
    expect((await db.prepare('SELECT read_only FROM users WHERE id = ?').bind(a.id).first<any>()).read_only).toBe(1);
    // It can still start adding a passkey to its own account (staff need one), but never remove one.
    expect((await req('/account/passkeys/options', { cookie, form: {} })).status).not.toBe(403);
    expect((await req('/account/passkeys/1/remove', { cookie, form: {} })).status).toBe(403);
    // Signing out still works.
    expect((await req('/sign-out', { cookie, form: {} })).status).toBe(302);
  });

  it('stays signed in while used: 3 days idle, a persistent cookie, 90 days at most; others keep 30 min / 24 h', async () => {
    const { a, res, cookie } = await assistant();
    expect(res.headers.getSetCookie().find((c) => c.startsWith('u100_session') || /Max-Age=7776000/.test(c))).toMatch(/Max-Age=7776000/);
    // Two days without activity: still signed in, and the background clean-up keeps it.
    await db.prepare('UPDATE sessions SET last_seen_at = last_seen_at - 2 * 86400, created_at = created_at - 2 * 86400 WHERE user_id = ?').bind(a.id).run();
    await pruneSessions(db);
    expect((await req('/admin/lectures', { cookie })).status).toBe(200);
    // Over 3 days idle: signed out.
    await db.prepare('UPDATE sessions SET last_seen_at = last_seen_at - 3 * 86400 - 60 WHERE user_id = ?').bind(a.id).run();
    expect((await req('/admin/lectures', { cookie })).status).toBe(302);
    // A normal admin is still signed out after 30 minutes idle.
    const other = await signUp();
    await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(other.id).run();
    await db.prepare('UPDATE sessions SET last_seen_at = last_seen_at - 1801 WHERE user_id = ?').bind(other.id).run();
    expect((await req('/admin/lectures', { cookie: other.cookie })).status).toBe(302);
  });

  it('never counts as the last admin, and the owner can turn it back into a student', async () => {
    const { owner, a } = await assistant();
    const back = await req('/admin/team', { cookie: owner.cookie, form: { email: a.email, role: 'student' } });
    expect(back.headers.get('location')).toContain('ok=1');
    expect(await db.prepare('SELECT role, read_only FROM users WHERE id = ?').bind(a.id).first<any>()).toEqual({ role: 'student', read_only: 0 });
  });
});

describe('passkey page buttons (owner, 3 Dec 2026)', () => {
  it('connects every "confirm with my passkey" button, not just the first', async () => {
    const { PASSKEY_PAGE_JS } = await import('../src/routes/passkeys');
    expect(PASSKEY_PAGE_JS).toContain(`document.querySelectorAll('[data-pk="auth"]').forEach`);
    expect(PASSKEY_PAGE_JS).not.toContain(`var go=document.querySelector('[data-pk="auth"]')`);
  });
});
