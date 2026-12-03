-- Owner, 2 Dec 2026: taught Thu 26 Nov (Thanksgiving); no class Fri 27 Nov or Mon 30 Nov.
-- Mark both days off and move lectures from Day 16 on back two day numbers so each keeps its real date
-- (Tue 1 Dec = Day 14, Wed 2 Dec = Day 15). Guarded: changes nothing unless the numbering is what we expect.
UPDATE lectures SET day_number = -(day_number - 2)
 WHERE day_number >= 16
   AND cohort_id IN (
     SELECT c.id FROM cohorts c WHERE c.start_date = '2026-11-09'
       AND NOT EXISTS (SELECT 1 FROM cohort_days_off o WHERE o.cohort_id = c.id AND o.date IN ('2026-11-27', '2026-11-30'))
       AND NOT EXISTS (SELECT 1 FROM lectures l WHERE l.cohort_id = c.id AND l.day_number IN (14, 15))
       AND EXISTS (SELECT 1 FROM lectures l WHERE l.cohort_id = c.id AND l.day_number = 16));
UPDATE lectures SET day_number = -day_number WHERE day_number < 0;
INSERT INTO cohort_days_off (cohort_id, date, label)
SELECT c.id, '2026-11-27', 'No class' FROM cohorts c WHERE c.start_date = '2026-11-09'
ON CONFLICT (cohort_id, date) DO NOTHING;
INSERT INTO cohort_days_off (cohort_id, date, label)
SELECT c.id, '2026-11-30', 'No class' FROM cohorts c WHERE c.start_date = '2026-11-09'
ON CONFLICT (cohort_id, date) DO NOTHING;
