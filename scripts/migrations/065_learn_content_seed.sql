-- 065 (2026-12-14, owner): the paid Learn classes' text, moved out of the public site.
-- 2026-12-16: the 61 lesson rows were REMOVED from this file: the repository is public and the classes are
-- paid. Production already holds them (065 was applied with the rows); this file now seeds the class catalog
-- only. The full original is kept outside the repository (taxacq-courses/content/065_learn_content_seed.full.sql).
-- The text is still in the git history. New lessons and the quizzes are loaded by an administrator (068).
-- Generated once from public/learn.json and public/lang-es.js as they stood on origin/main
-- (512c0b01) when the classes were locked; this file is now the source of these lessons.
-- Requires 064 (learn_courses, learn_content). Idempotent: re-running updates every row.
-- body = the lesson as learn.js draws it (English); body_es = its Spanish strings, same keys.
-- A class with no rows here (the modules still being written) shows as locked and empty.

insert into public.learn_courses (id, sort, title, summary) values
  ('start-here', 1, 'Start here', 'The three ways to buy, what the site''s labels mean, the words you will meet, and your first ten minutes on TAXACQ.'),
  ('reading-a-record', 2, 'Reading a property record', 'How to read a TAXACQ property page: the card, the figure, how to acquire, where each fact came from, what a gap means, and the pictures.'),
  ('kinds-in-depth', 3, 'Each kind of sale, in depth', 'Checking before you commit and what happens after you buy, for Available, Auctions and Liens & Certificates.'),
  ('before-you-buy', 4, 'Before you buy', 'What beginners ask most before a first purchase: who can buy, what kind of sale it is, and what can survive it.'),
  ('check-from-home', 5, 'Check from home', 'Due diligence you can do before you commit: access, size, flood, zoning, liens, people living there, and the bid sheet.'),
  ('money', 6, 'Money', 'What a purchase really costs, how to set a limit before you bid, how buyers pay, and the taxes that follow.'),
  ('after-you-win', 7, 'After you win', 'What happens after the sale: recording, deed types, clearing the title, possession and insurance, selling, and surplus money.'),
  ('bidding-in-depth', 8, 'Bidding and certificates in depth', 'For buyers who want more: how bidding works, premiums and payouts, buying certificates after the sale, servicing them, and tracking many properties.'),
  ('using-taxacq-more', 9, 'Using TAXACQ, every feature', 'County Intelligence and the Buyer''s Guide, comparing properties, saved searches and alerts, My Research, the public pages, who can help you finish, and Spanish.'),
  ('myths', 10, 'Myth vs fact', 'Things beginners often hear, and what is actually true, each with a link to the Buyer''s Guide.'),
  ('state-deep-dives', 11, 'State deep dives', 'Every kind of sale in one state, lesson by lesson, built only from answers we have confirmed with official sources, each quoted and dated.'),
  ('case-studies', 12, 'Practice case studies', 'Walk through real public records from the list to the deed, one step at a time, with owner details left out.'),
  ('due-diligence-toolkit', 13, 'Due-diligence toolkit', 'A fillable checklist, the title questions to bring to a title company, and the red flags to stop at.'),
  ('budget-to-bid', 14, 'Budget to bid', 'A worksheet that adds every cost the office publishes, so you can set your limit before the sale.'),
  ('after-the-sale', 15, 'After the sale', 'Recording, deed types, quiet title and title insurance, possession and selling, with a post-sale checklist.'),
  ('certificates-in-depth', 16, 'Certificates in depth', 'Bidding types, premiums, servicing, later years'' taxes and expiry, with a certificate tracking sheet.'),
  ('otc-land-bank', 17, 'Over-the-counter and land-bank buying', 'Lists by state, applications, offers and committee approvals, with an application packet checklist.'),
  ('quizzes-certificate', 18, 'Quizzes and a certificate of completion', 'How the class quizzes work, what to do with a wrong answer, and the dated certificate that you completed a class. It is not a licence.'),
  ('rule-change-updates', 19, 'Rule-change updates', 'A note on each lesson when an official rule it depends on changes, with what changed and when.')
on conflict (id) do update set sort = excluded.sort, title = excluded.title, summary = excluded.summary;
