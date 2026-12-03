import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ensureMigrated, statements } from '../src/lib/migrate';
import { currentCohort, dayDate, dayOfDate, fmtDate, ymdToUtc } from '../src/lib/content';
import sql18 from '../migrations/0038_nov18_day_off.sql';
import sql from '../migrations/0039_thanksgiving_days_off.sql';

// Owner, 2 Dec 2026: taught Thanksgiving (26 Nov), off Fri 27 Nov and Mon 30 Nov.
describe('Thanksgiving week days off', () => {
  it('moves Days 16-17 to 14-15 with their real dates, and runs only once', async () => {
    const db = env.DB;
    await ensureMigrated(db);
    await db.prepare("DELETE FROM cohorts WHERE start_date = '2026-11-09'").run();
    const cid = Number((await db.prepare("INSERT INTO cohorts (name, start_date, lecture_days, total_days) VALUES ('Fall 2026', '2026-11-09', 90, 100)").run()).meta.last_row_id);
    await db.batch(statements(sql18).map((s) => db.prepare(s))); // Nov 18 already off
    for (const d of [...Array(13).keys()].map((i) => i + 1).concat([16, 17])) await db.prepare("INSERT INTO lectures (cohort_id, day_number, title, status) VALUES (?, ?, ?, 'live')").bind(cid, d, `rec ${d}`).run();
    const run = () => db.batch(statements(sql).map((s) => db.prepare(s)));
    await run();
    const rows = (await db.prepare('SELECT day_number d, title FROM lectures WHERE cohort_id = ? ORDER BY day_number').bind(cid).all<any>()).results;
    expect(rows.slice(-3).map((r: any) => `${r.d}:${r.title}`)).toEqual(['13:rec 13', '14:rec 16', '15:rec 17']);
    const c = (await currentCohort(db, cid))!;
    const date = (d: number) => fmtDate(dayDate(c, d), { month: 'short', day: 'numeric' });
    expect([date(12), date(13), date(14), date(15)]).toEqual(['Nov 25', 'Nov 26', 'Dec 1', 'Dec 2']);
    expect(dayOfDate(c, ymdToUtc('2026-12-02'))).toBe(15);
    await run();
    const again = (await db.prepare('SELECT day_number d FROM lectures WHERE cohort_id = ? ORDER BY day_number').bind(cid).all<any>()).results.map((r: any) => r.d);
    expect(again).toEqual([...Array(15).keys()].map((i) => i + 1));
    await db.prepare('DELETE FROM lectures WHERE cohort_id = ?').bind(cid).run();
    await db.prepare('DELETE FROM cohort_days_off WHERE cohort_id = ?').bind(cid).run();
    await db.prepare('DELETE FROM cohorts WHERE id = ?').bind(cid).run();
  });
});
