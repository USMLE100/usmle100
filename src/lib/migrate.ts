import m0001 from '../../migrations/0001_init.sql';
import m0002 from '../../migrations/0002_seed.sql';
import m0003 from '../../migrations/0003_settings.sql';
import m0004 from '../../migrations/0004_days_off.sql';
import m0005 from '../../migrations/0005_zoom_imports.sql';
import m0006 from '../../migrations/0006_evening.sql';
import m0007 from '../../migrations/0007_evening_periods.sql';
import m0008 from '../../migrations/0008_evening_classes.sql';
import m0009 from '../../migrations/0009_lecture_access.sql';
import m0010 from '../../migrations/0010_login_limits_and_resets.sql';
import m0011 from '../../migrations/0011_phase2.sql';
import m0012 from '../../migrations/0012_book_purchases.sql';
import m0013 from '../../migrations/0013_refunds.sql';
import m0014 from '../../migrations/0014_owner_security.sql';
import m0015 from '../../migrations/0015_viewing.sql';
import m0016 from '../../migrations/0016_accounts.sql';
import m0017 from '../../migrations/0017_recording_approval.sql';
import m0018 from '../../migrations/0018_webinars.sql';
import m0019 from '../../migrations/0019_payments_ops.sql';
import m0021 from '../../migrations/0021_passkeys.sql';
import m0022 from '../../migrations/0022_cases.sql';
import m0023 from '../../migrations/0023_view_failures.sql';
import m0020 from '../../migrations/0020_messaging.sql';
import m0024 from '../../migrations/0024_terms_acceptances.sql';
import m0025 from '../../migrations/0025_launch_content.sql';
import m0026 from '../../migrations/0026_detach_declined.sql';
import m0027 from '../../migrations/0027_qa_test_cohort.sql';
import m0029 from '../../migrations/0029_view_diag.sql';
import m0030 from '../../migrations/0030_agreement_viewing_limit.sql';
import m0031 from '../../migrations/0031_viewing_threshold_65.sql';
import m0032 from '../../migrations/0032_separate_access.sql';
import m0033 from '../../migrations/0033_course_access_end.sql';
import m0034 from '../../migrations/0034_november_start_and_hide_tests.sql';
import m0035 from '../../migrations/0035_tutoring_price.sql';
import m0036 from '../../migrations/0036_terms_exam_list.sql';
import m0037 from '../../migrations/0037_video_length_follows_video.sql';
import m0038 from '../../migrations/0038_nov18_day_off.sql';
import m0039 from '../../migrations/0039_thanksgiving_days_off.sql';
import m0040 from '../../migrations/0040_thanksgiving_taught.sql';
import m0041 from '../../migrations/0041_read_only_assistant.sql';
import m0042 from '../../migrations/0042_dec9_dec14_off.sql';
import m0043 from '../../migrations/0043_three_views_wording.sql';
import m0044 from '../../migrations/0044_neha_payment_note.sql';

/**
 * Database migrations run by the Worker itself on first request, so deploys
 * need no extra database permissions. Add new files to the end of this list.
 */
const MIGRATIONS: [string, string][] = [
  ['0001_init', m0001],
  ['0002_seed', m0002],
  ['0003_settings', m0003],
  ['0004_days_off', m0004],
  ['0005_zoom_imports', m0005],
  ['0006_evening', m0006],
  ['0007_evening_periods', m0007],
  ['0008_evening_classes', m0008],
  ['0009_lecture_access', m0009],
  ['0010_login_limits_and_resets', m0010],
  ['0011_phase2', m0011],
  ['0012_book_purchases', m0012],
  ['0013_refunds', m0013],
  ['0014_owner_security', m0014],
  ['0015_viewing', m0015],
  ['0016_accounts', m0016],
  ['0017_recording_approval', m0017],
  ['0018_webinars', m0018],
  ['0019_payments_ops', m0019],
  ['0020_messaging', m0020],
  ['0021_passkeys', m0021],
  ['0022_cases', m0022],
  ['0023_view_failures', m0023],
  ['0024_terms_acceptances', m0024],
  ['0025_launch_content', m0025],
  ['0026_detach_declined', m0026],
  ['0027_qa_test_cohort', m0027],
  ['0029_view_diag', m0029],
  ['0030_agreement_viewing_limit', m0030],
  ['0031_viewing_threshold_65', m0031],
  ['0032_separate_access', m0032],
  ['0033_course_access_end', m0033],
  ['0034_november_start_and_hide_tests', m0034],
  ['0035_tutoring_price', m0035],
  ['0036_terms_exam_list', m0036],
  ['0037_video_length_follows_video', m0037],
  ['0038_nov18_day_off', m0038],
  ['0039_thanksgiving_days_off', m0039],
  ['0040_thanksgiving_taught', m0040],
  ['0041_read_only_assistant', m0041],
  ['0042_dec9_dec14_off', m0042],
  ['0043_three_views_wording', m0043],
  ['0044_neha_payment_note', m0044],
];

export function statements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

let done: Promise<void> | null = null;

export function ensureMigrated(db: D1Database): Promise<void> {
  if (!done) {
    done = run(db).catch((e) => {
      done = null;
      throw e;
    });
  }
  return done;
}

async function run(db: D1Database) {
  await db.prepare('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime(\'now\')))').run();
  const applied = new Set((await db.prepare('SELECT name FROM _migrations').all<{ name: string }>()).results.map((r) => r.name));
  for (const [name, sql] of MIGRATIONS) {
    if (applied.has(name)) continue;
    try {
      // One transaction: the migration's statements plus its record. A concurrent run fails and rolls back.
      await db.batch([...statements(sql).map((s) => db.prepare(s)), db.prepare('INSERT INTO _migrations (name) VALUES (?)').bind(name)]);
    } catch (e) {
      const now = await db.prepare('SELECT 1 FROM _migrations WHERE name = ?').bind(name).first();
      if (!now) throw e;
    }
  }
}
