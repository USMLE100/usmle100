import { env } from 'cloudflare:workers';
import { describe, it, expect } from 'vitest';
import { ensureMigrated, statements } from '../src/lib/migrate';
import sql from '../migrations/0044_neha_payment_note.sql';

// Owner, 18 Dec 2026: correct one enrollment's payment note by appending; amounts and other rows untouched.
describe('0044 payment note correction', () => {
  it('appends to the matching note only, once, and changes nothing else', async () => {
    const db = env.DB;
    await ensureMigrated(db);
    const mk = async (email: string) => Number((await db.prepare("INSERT INTO users (email, name, password_hash, password_salt, role) VALUES (?, 'S', 'x', 'x', 'student')").bind(email).run()).meta.last_row_id);
    const uid = (await db.prepare("SELECT id FROM users WHERE email = 'nehaamjad55@gmail.com'").first<{ id: number }>())?.id ?? await mk('nehaamjad55@gmail.com');
    const other = await mk(`other-${Date.now()}@example.com`);
    const pkg = (await db.prepare('SELECT id FROM packages LIMIT 1').first<{ id: string }>())!.id;
    const add = (u: number) => db.prepare("INSERT INTO enrollments (user_id, package_id, status, amount_cents, note) VALUES (?, ?, 'active', 0, 'Given by the owner: Zelle 1300')").bind(u, pkg).run();
    await add(uid); await add(other);
    const run = () => db.batch(statements(sql).map((s) => db.prepare(s)));
    await run(); await run();
    const mine = await db.prepare('SELECT note, amount_cents FROM enrollments WHERE user_id = ?').bind(uid).first<{ note: string; amount_cents: number }>();
    expect(mine!.note).toBe('Given by the owner: Zelle 1300 · Corrected by the owner, Dec 18 2026: paid $1,700 by Zelle for 45 tutoring credits, then $150 for 3 credits at conversion (total $1,850)');
    expect(mine!.amount_cents).toBe(0);
    const theirs = await db.prepare('SELECT note FROM enrollments WHERE user_id = ?').bind(other).first<{ note: string }>();
    expect(theirs!.note).toBe('Given by the owner: Zelle 1300');
  });
});
