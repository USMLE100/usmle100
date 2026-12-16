import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ensureMigrated, statements } from '../src/lib/migrate';
import { currentCohort, dayDate, fmtDate } from '../src/lib/content';
import sql from '../migrations/0042_dec9_dec14_off.sql';

// Owner, 16 Dec 2026: no class Wed 9 Dec (cancelled) and Mon 14 Dec (NBME day, a 4-second accidental recording).
describe('Dec 9 and Dec 14 days off', () => {
  it('moves each recording to its real date and sets the 4-second clip aside', async () => {
    const db = env.DB;
    await ensureMigrated(db);
    await db.prepare("DELETE FROM cohorts WHERE start_date = '2026-11-09'").run();
    await db.prepare("DELETE FROM zoom_imports WHERE zoom_file_id LIKE 'dx-%'").run();
    const cid = Number((await db.prepare("INSERT INTO cohorts (name, start_date, lecture_days, total_days) VALUES ('Fall 2026', '2026-11-09', 90, 100)").run()).meta.last_row_id);
    for (const d of ['2026-11-18', '2026-11-27', '2026-11-30', '2026-12-24', '2026-12-25']) await db.prepare('INSERT INTO cohort_days_off (cohort_id, date, label) VALUES (?, ?, ?)').bind(cid, d, 'x').run();
    for (let d = 1; d <= 19; d++) await db.prepare("INSERT INTO lectures (cohort_id, day_number, title, status, bunny_video_id) VALUES (?, ?, ?, 'live', ?)").bind(cid, d, `rec ${d}`, `v${d}`).run();
    const lec = async (day: number, title: string, start: string, status: string) => {
      const id = Number((await db.prepare('INSERT INTO lectures (cohort_id, day_number, title, status, bunny_video_id) VALUES (?, ?, ?, ?, ?)').bind(cid, day, title, status, `v-${title}`).run()).meta.last_row_id);
      await db.prepare("INSERT INTO zoom_imports (zoom_file_id, topic, start_time, lecture_id, bunny_video_id, status, approved_at) VALUES (?, ?, ?, ?, ?, 'ready', ?)")
        .bind(`dx-${title}`, title, start, id, `v-${title}`, status === 'live' ? '2026-12-10' : null).run();
    };
    await lec(21, 'Dec 10', '2026-12-10T13:31:00Z', 'live');
    await lec(22, 'Dec 11', '2026-12-11T13:32:00Z', 'processing');
    await lec(23, 'Dec 14', '2026-12-14T13:32:00Z', 'processing');
    await lec(24, 'Dec 15', '2026-12-15T13:34:00Z', 'processing');
    await lec(25, 'Dec 16', '2026-12-16T14:15:00Z', 'processing');
    const run = () => db.batch(statements(sql).map((s) => db.prepare(s)));
    await run();
    await run();
    const rows = (await db.prepare('SELECT day_number d, title, status FROM lectures WHERE cohort_id = ? AND day_number >= 19 ORDER BY day_number').bind(cid).all<any>()).results;
    expect(rows.map((r: any) => `${r.d}:${r.title}:${r.status}`)).toEqual(['19:rec 19:live', '20:Dec 10:live', '21:Dec 11:processing', '22:Dec 15:processing', '23:Dec 16:processing']);
    const clip = await db.prepare("SELECT declined_at, lecture_id, bunny_video_id FROM zoom_imports WHERE zoom_file_id = 'dx-Dec 14'").first<any>();
    expect(clip.declined_at).toBeTruthy();
    expect(clip.lecture_id).toBeNull();
    expect(clip.bunny_video_id).toBe('v-Dec 14'); // the video itself is kept
    const c = (await currentCohort(db, cid))!;
    const date = (d: number) => fmtDate(dayDate(c, d), { month: 'short', day: 'numeric' });
    expect([date(19), date(20), date(21), date(22), date(23)]).toEqual(['Dec 8', 'Dec 10', 'Dec 11', 'Dec 15', 'Dec 16']);
    await db.prepare("DELETE FROM zoom_imports WHERE zoom_file_id LIKE 'dx-%'").run();
    await db.prepare('DELETE FROM lectures WHERE cohort_id = ?').bind(cid).run();
    await db.prepare('DELETE FROM cohort_days_off WHERE cohort_id = ?').bind(cid).run();
    await db.prepare('DELETE FROM cohorts WHERE id = ?').bind(cid).run();
  });
});
