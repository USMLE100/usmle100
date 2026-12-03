-- Owner, 2 Dec 2026: she TAUGHT Thanksgiving (Thu 26 Nov); the days off were Fri 27 Nov and Mon 30 Nov.
-- The cohort still had Thanksgiving as a holiday from launch, so: remove that holiday, keep 27 + 30 off,
-- and put each recording on the day of the date it was recorded (26 Nov = Day 13, 1 Dec = Day 14, 2 Dec = Day 15).
-- Nothing is deleted except the wrong holiday row. Guarded so it never collides with another lecture.
DELETE FROM cohort_days_off WHERE date = '2026-11-26' AND cohort_id IN (SELECT id FROM cohorts WHERE start_date = '2026-11-09');
INSERT INTO cohort_days_off (cohort_id, date, label) SELECT id, '2026-11-27', 'No class' FROM cohorts WHERE start_date = '2026-11-09' ON CONFLICT (cohort_id, date) DO NOTHING;
INSERT INTO cohort_days_off (cohort_id, date, label) SELECT id, '2026-11-30', 'No class' FROM cohorts WHERE start_date = '2026-11-09' ON CONFLICT (cohort_id, date) DO NOTHING;
CREATE TABLE IF NOT EXISTS _fix_tg (lecture_id INTEGER PRIMARY KEY, target INTEGER NOT NULL);
INSERT OR IGNORE INTO _fix_tg (lecture_id, target)
SELECT id, CASE d WHEN '2026-11-26' THEN 13 WHEN '2026-12-01' THEN 14 WHEN '2026-12-02' THEN 15 END FROM (
  SELECT l.id, (SELECT date(i.start_time, '-5 hours') FROM zoom_imports i
                 WHERE (i.lecture_id = l.id AND i.declined_at IS NULL) OR (l.bunny_video_id IS NOT NULL AND i.bunny_video_id = l.bunny_video_id)
                 ORDER BY i.id DESC LIMIT 1) AS d
    FROM lectures l WHERE l.day_number >= 13 AND l.cohort_id IN (SELECT id FROM cohorts WHERE start_date = '2026-11-09'))
 WHERE d IN ('2026-11-26', '2026-12-01', '2026-12-02');
DELETE FROM _fix_tg WHERE (SELECT COUNT(*) - COUNT(DISTINCT target) FROM _fix_tg) > 0
   OR EXISTS (SELECT 1 FROM lectures l WHERE l.cohort_id IN (SELECT id FROM cohorts WHERE start_date = '2026-11-09')
                AND l.day_number IN (13, 14, 15) AND l.id NOT IN (SELECT lecture_id FROM _fix_tg));
UPDATE lectures SET day_number = -1000 - (SELECT target FROM _fix_tg WHERE lecture_id = lectures.id) WHERE id IN (SELECT lecture_id FROM _fix_tg);
UPDATE lectures SET day_number = -(day_number + 1000) WHERE day_number <= -1000;
DROP TABLE _fix_tg;
-- Thanksgiving recording that never got a day (the site thought it was a holiday): put it on Day 13 for approval,
-- only when there is exactly one such recording and Day 13 is empty. It is NOT published until the owner approves it.
INSERT INTO lectures (cohort_id, day_number, title, zoom_url, bunny_video_id, status)
SELECT c.id, 13, COALESCE(i.topic, 'Day 13 lecture'), i.share_url, i.bunny_video_id, 'processing'
  FROM cohorts c JOIN zoom_imports i ON date(i.start_time, '-5 hours') = '2026-11-26'
 WHERE c.start_date = '2026-11-09' AND i.lecture_id IS NULL AND i.evening_session_id IS NULL AND i.declined_at IS NULL AND i.bunny_video_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM lectures l WHERE l.cohort_id = c.id AND l.day_number = 13)
   AND (SELECT COUNT(*) FROM zoom_imports j WHERE date(j.start_time, '-5 hours') = '2026-11-26' AND j.lecture_id IS NULL AND j.evening_session_id IS NULL AND j.declined_at IS NULL AND j.bunny_video_id IS NOT NULL) = 1;
UPDATE zoom_imports SET lecture_id = (SELECT l.id FROM lectures l JOIN cohorts c ON c.id = l.cohort_id WHERE c.start_date = '2026-11-09' AND l.day_number = 13 AND l.bunny_video_id = zoom_imports.bunny_video_id),
       approved_at = NULL, approved_by = NULL, note = NULL, updated_at = datetime('now')
 WHERE date(start_time, '-5 hours') = '2026-11-26' AND lecture_id IS NULL AND evening_session_id IS NULL AND declined_at IS NULL AND bunny_video_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM lectures l JOIN cohorts c ON c.id = l.cohort_id WHERE c.start_date = '2026-11-09' AND l.day_number = 13 AND l.bunny_video_id = zoom_imports.bunny_video_id);
