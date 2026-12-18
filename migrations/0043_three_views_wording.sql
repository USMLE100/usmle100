-- Owner, 18 Dec 2026: paid lectures can be watched 3 times (was 2). Say "3" everywhere: the Terms (section 6) and
-- the Student Agreement (section 4). The agreement change only gives students more, so it is published as a
-- non-material version: students who already signed are not asked to sign again; new students sign this version.
UPDATE settings SET value = replace(replace(value,
    'Each lecture can be watched twice per enrollment.', 'Each lecture can be watched 3 times per enrollment.'),
    'Once both viewings of a paid lecture are used,', 'Once all 3 viewings of a paid lecture are used,')
 WHERE key = 'terms_text' AND instr(value, 'Each lecture can be watched twice per enrollment.') > 0;
INSERT INTO agreements (title, body, body_hash, material, published_by)
SELECT a.title, replace(a.body, 'each lecture can be viewed twice per enrollment', 'each lecture can be viewed 3 times per enrollment'),
       'd2d617dafb4768ea963e1598f07553774fea3ab41283de685baa30da2a34f8b3', 0, (SELECT id FROM users WHERE is_owner = 1 ORDER BY id LIMIT 1)
  FROM agreements a
 WHERE a.id = (SELECT MAX(id) FROM agreements) AND a.body_hash = '72ab8293ed3098ecac4d11acc088b88ee0f78b7dffa5a6580374ea9c44e32f76'
   AND NOT EXISTS (SELECT 1 FROM agreements WHERE body_hash = 'd2d617dafb4768ea963e1598f07553774fea3ab41283de685baa30da2a34f8b3');
