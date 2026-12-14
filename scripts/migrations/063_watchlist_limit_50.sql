-- Migration 063: watchlist (bid_list) holds up to 50 properties, not 10.
--
-- STATUS: APPLIED to production 2026-12-14 (owner: "watchlist bigger than 10"),
-- Supabase migration 063_watchlist_limit_50. Same function, same trigger, only
-- the number and the message change. The app's BID_LIST_MAX in app.js matches.

create or replace function public.enforce_bid_list_limit()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
if (select count(*) from public.bid_list where user_id = new.user_id) >= 50 then
raise exception 'Watchlist is full (50 max) - remove one before adding another.';
end if;
return new;
end;
$function$;

-- Rollback: the same function with 10 and the old message
-- ('Bid list is full (10 max) - remove one before adding another.').
