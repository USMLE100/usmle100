-- Owner, 16 Dec 2026: no class Wed 9 Dec (cancelled) and Mon 14 Dec (NBME day). Mark both days off, set aside the
-- accidental 4-second recording of 14 Dec, and put each class recording on the day of the date it was recorded
-- (10 Dec = Day 20, 11 Dec = Day 21, 15 Dec = Day 22, 16 Dec = Day 23). Nothing is deleted from Zoom or Bunny.
INSERT INTO cohort_days_off (cohort_id, date, label) SELECT id, '2026-12-09', 'No class' FROM cohorts WHERE start_date = '2026-11-09' ON CONFLICT (cohort_id, date) DO NOTHING;
INSERT INTO cohort_days_off (cohort_id, date, label) SELECT id, '2026-12-14', 'NBME day' FROM cohorts WHERE start_date = '2026-11-09' ON CONFLICT (cohort_id, date) DO NOTHING;
-- The 14 Dec recording (never approved) is declined, as the Decline button would, and its empty, never-published slot removed.
UPDATE zoom_imports SET declined_at = datetime('now'), approved_at = NULL, note = 'NBME day (no class): accidental short recording', updated_at = datetime('now')
 WHERE date(start_time, '-5 hours') = '2026-12-14' AND approved_at IS NULL AND evening_session_id IS NULL
   AND lecture_id IN (SELECT l.id FROM lectures l JOIN cohorts c ON c.id = l.cohort_id WHERE c.start_date = '2026-11-09' AND l.status <> 'live');
UPDATE lectures SET status = 'processing', bunny_video_id = NULL
 WHERE status <> 'live' AND id IN (SELECT lecture_id FROM zoom_imports WHERE date(start_time, '-5 hours') = '2026-12-14' AND declined_at IS NOT NULL AND lecture_id IS NOT NULL);
DELETE FROM lectures
 WHERE status <> 'live' AND bunny_video_id IS NULL
   AND id IN (SELECT lecture_id FROM zoom_imports WHERE date(start_time, '-5 hours') = '2026-12-14' AND declined_at IS NOT NULL AND lecture_id IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.lecture_id = lectures.id)
   AND NOT EXISTS (SELECT 1 FROM zoom_imports z WHERE z.lecture_id = lectures.id AND date(z.start_time, '-5 hours') <> '2026-12-14');
-- Renumber by recording date, guarded so it never collides with another lecture.
CREATE TABLE IF NOT EXISTS _fix_dec (lecture_id INTEGER PRIMARY KEY, target INTEGER NOT NULL);
INSERT OR IGNORE INTO _fix_dec (lecture_id, target)
SELECT id, CASE d WHEN '2026-12-10' THEN 20 WHEN '2026-12-11' THEN 21 WHEN '2026-12-15' THEN 22 WHEN '2026-12-16' THEN 23 END FROM (
  SELECT l.id, (SELECT date(i.start_time, '-5 hours') FROM zoom_imports i
                 WHERE (i.lecture_id = l.id AND i.declined_at IS NULL) OR (l.bunny_video_id IS NOT NULL AND i.bunny_video_id = l.bunny_video_id)
                 ORDER BY i.id DESC LIMIT 1) AS d
    FROM lectures l WHERE l.day_number >= 20 AND l.cohort_id IN (SELECT id FROM cohorts WHERE start_date = '2026-11-09'))
 WHERE d IN ('2026-12-10', '2026-12-11', '2026-12-15', '2026-12-16');
DELETE FROM _fix_dec WHERE (SELECT COUNT(*) - COUNT(DISTINCT target) FROM _fix_dec) > 0
   OR EXISTS (SELECT 1 FROM lectures l WHERE l.cohort_id IN (SELECT id FROM cohorts WHERE start_date = '2026-11-09')
                AND l.day_number IN (20, 21, 22, 23) AND l.id NOT IN (SELECT lecture_id FROM _fix_dec));
UPDATE lectures SET day_number = -2000 - (SELECT target FROM _fix_dec WHERE lecture_id = lectures.id) WHERE id IN (SELECT lecture_id FROM _fix_dec);
UPDATE lectures SET day_number = -(day_number + 2000) WHERE day_number <= -2000;
DROP TABLE _fix_dec;
