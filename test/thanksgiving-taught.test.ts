import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ensureMigrated, statements } from '../src/lib/migrate';
import { currentCohort, dayDate, dayOfDate, fmtDate, ymdToUtc } from '../src/lib/content';
import sql18 from '../migrations/0038_nov18_day_off.sql';
import sql39 from '../migrations/0039_thanksgiving_days_off.sql';
import sql from '../migrations/0040_thanksgiving_taught.sql';

// Owner, 2 Dec 2026: taught Thanksgiving (26 Nov); off Fri 27 Nov and Mon 30 Nov. The live cohort still had 26 Nov as a holiday.
async function setup(thanksgivingOnDay13: boolean) {
  const db = env.DB;
  await ensureMigrated(db);
  await db.prepare("DELETE FROM cohorts WHERE start_date = '2026-11-09'").run();
  await db.prepare("DELETE FROM zoom_imports WHERE zoom_file_id LIKE 'tg-%'").run();
  const cid = Number((await db.prepare("INSERT INTO cohorts (name, start_date, lecture_days, total_days) VALUES ('Fall 2026', '2026-11-09', 90, 100)").run()).meta.last_row_id);
  await db.prepare("INSERT INTO cohort_days_off (cohort_id, date, label) VALUES (?, '2026-11-26', 'Thanksgiving')").bind(cid).run();
  await db.batch(statements(sql18).map((s) => db.prepare(s)));
  for (let d = 1; d <= 12; d++) await db.prepare("INSERT INTO lectures (cohort_id, day_number, title, status, bunny_video_id) VALUES (?, ?, ?, 'live', ?)").bind(cid, d, `rec ${d}`, `v${d}`).run();
  const lec = async (day: number, title: string, vid: string | null, start: string, file: string) => {
    const id = Number((await db.prepare("INSERT INTO lectures (cohort_id, day_number, title, status, bunny_video_id) VALUES (?, ?, ?, 'live', ?)").bind(cid, day, title, vid).run()).meta.last_row_id);
    await db.prepare("INSERT INTO zoom_imports (zoom_file_id, topic, start_time, lecture_id, bunny_video_id, status) VALUES (?, ?, ?, ?, ?, 'ready')").bind(file, title, start, id, vid).run();
  };
  if (thanksgivingOnDay13) await lec(13, 'Thanksgiving', 'vTG', '2026-11-26T13:31:00Z', 'tg-1');
  else await db.prepare("INSERT INTO zoom_imports (zoom_file_id, topic, start_time, bunny_video_id, status, note) VALUES ('tg-1', 'Thanksgiving', '2026-11-26T13:31:00Z', 'vTG', 'ready', 'Recorded outside the class days')").run();
  await lec(15, 'Dec 1', 'vD1', '2026-12-01T13:30:00Z', 'tg-2'); // Day 15 when 26 + 27 + 30 Nov were all off... as numbered before 0039
  await lec(16, 'Dec 2', null, '2026-12-02T13:30:00Z', 'tg-3'); // still processing at Bunny
  await db.batch(statements(sql39).map((s) => db.prepare(s)));
  return { db, cid };
}

describe('Thanksgiving taught, 27 + 30 Nov off', () => {
  for (const attached of [false, true]) {
    it(`puts every recording on its real date (Thanksgiving ${attached ? 'already on Day 13' : 'had no day'})`, async () => {
      const { db, cid } = await setup(attached);
      const run = () => db.batch(statements(sql).map((s) => db.prepare(s)));
      await run();
      await run(); // a second run changes nothing
      const rows = (await db.prepare('SELECT day_number d, title, status FROM lectures WHERE cohort_id = ? AND day_number >= 12 ORDER BY day_number').bind(cid).all<any>()).results;
      expect(rows.map((r: any) => `${r.d}:${r.title}`)).toEqual(['12:rec 12', '13:Thanksgiving', '14:Dec 1', '15:Dec 2']);
      if (!attached) expect(rows[1].status).toBe('processing'); // waits for the owner's approval
      const offs = (await db.prepare('SELECT date FROM cohort_days_off WHERE cohort_id = ? ORDER BY date').bind(cid).all<any>()).results.map((r: any) => r.date);
      expect(offs).toEqual(['2026-11-18', '2026-11-27', '2026-11-30']);
      const c = (await currentCohort(db, cid))!;
      const date = (d: number) => fmtDate(dayDate(c, d), { month: 'short', day: 'numeric' });
      expect([date(12), date(13), date(14), date(15)]).toEqual(['Nov 25', 'Nov 26', 'Dec 1', 'Dec 2']);
      expect(dayOfDate(c, ymdToUtc('2026-12-02'))).toBe(15);
      const imp = await db.prepare("SELECT l.day_number d FROM zoom_imports i JOIN lectures l ON l.id = i.lecture_id WHERE i.zoom_file_id = 'tg-1'").first<any>();
      expect(imp?.d).toBe(13);
      await db.prepare('DELETE FROM zoom_imports WHERE zoom_file_id LIKE ?').bind('tg-%').run();
      await db.prepare('DELETE FROM lectures WHERE cohort_id = ?').bind(cid).run();
      await db.prepare('DELETE FROM cohort_days_off WHERE cohort_id = ?').bind(cid).run();
      await db.prepare('DELETE FROM cohorts WHERE id = ?').bind(cid).run();
    });
  }
});
