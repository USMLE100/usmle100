import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ensureMigrated, statements } from '../src/lib/migrate';
import { sha256Hex } from '../src/lib/auth';
import { needsAgreement } from '../src/lib/gate';
import sql31 from '../migrations/0031_viewing_threshold_65.sql?raw';
import sql from '../migrations/0043_three_views_wording.sql';

// Owner, 18 Dec 2026: say "3" everywhere. Terms section 6 and the Student Agreement section 4; nobody re-signs.
describe('3-view wording in the Terms and the Student Agreement', () => {
  it('updates both texts, keeps the hash honest, and asks no one to sign again', async () => {
    const db = env.DB;
    await ensureMigrated(db);
    const m = /replace\('(Between USMLE100.*?)', '\\n', char\(10\)\)/s.exec(sql31 as unknown as string)!;
    const body = m[1].replace(/''/g, "'").replace(/\\n/g, '\n');
    await db.prepare('DELETE FROM agreement_signatures').run();
    await db.prepare('DELETE FROM agreements').run();
    const old = Number((await db.prepare("INSERT INTO agreements (title, body, body_hash, material) VALUES ('USMLE100 Student Content-Protection Agreement', ?, ?, 1)").bind(body, await sha256Hex(body)).run()).meta.last_row_id);
    const uid = Number((await db.prepare("INSERT INTO users (email, name, password_hash, password_salt, role) VALUES (?, 'S', 'x', 'x', 'student')").bind(`tv-${Date.now()}@example.com`).run()).meta.last_row_id);
    await db.prepare("INSERT INTO agreement_signatures (user_id, agreement_id, legal_name, email, birth_date, body_hash) VALUES (?, ?, 'S', 'e', '', 'h')").bind(uid, old).run();
    await db.prepare("INSERT INTO settings (key, value) VALUES ('terms_text', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
      .bind('• Each lecture can be watched twice per enrollment. A viewing is used…\n• Once both viewings of a paid lecture are used, you may ask…\n• Free lectures can be watched twice, on the same terms;').run();
    const run = () => db.batch(statements(sql).map((s) => db.prepare(s)));
    await run();
    await run();
    const terms = (await db.prepare("SELECT value FROM settings WHERE key = 'terms_text'").first<{ value: string }>())!.value;
    expect(terms).toContain('Each lecture can be watched 3 times per enrollment.');
    expect(terms).toContain('Once all 3 viewings of a paid lecture are used,');
    expect(terms).toContain('Free lectures can be watched twice'); // free lectures stay at 2
    const rows = (await db.prepare('SELECT id, body, body_hash, material FROM agreements ORDER BY id').all<any>()).results;
    expect(rows).toHaveLength(2);
    expect(rows[1].material).toBe(0);
    expect(rows[1].body).toContain('each lecture can be viewed 3 times per enrollment');
    expect(rows[1].body).not.toContain('viewed twice');
    expect(rows[1].body_hash).toBe(await sha256Hex(rows[1].body));
    expect(await needsAgreement(db, uid)).toBe(false);
  });
});
