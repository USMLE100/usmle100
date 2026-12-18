-- Owner, Dec 18 2026: correct the payment note on one enrollment. Appends only; nothing is overwritten.
-- The student paid $1,700 (45 tutoring credits) by Zelle, then $150 for 3 credits at conversion.
UPDATE enrollments
   SET note = note || ' · Corrected by the owner, Dec 18 2026: paid $1,700 by Zelle for 45 tutoring credits, then $150 for 3 credits at conversion (total $1,850)'
 WHERE user_id = (SELECT id FROM users WHERE email = 'nehaamjad55@gmail.com')
   AND status = 'active'
   AND note = 'Given by the owner: Zelle 1300';
