.mode list
create temp table dd as
with t as (select channel, agent, date(created_at,'-8 hours') d, role, via from turns),
 first as (select channel, agent, min(date(created_at,'-8 hours')) d0, count(*) n from turns group by 1,2)
select t.channel, t.agent, t.d,
  sum(role in ('user','context') and via is null) u, sum(role='error' and via is null) e, count(*) rows_
from t join first f using(channel,agent)
where not (f.n>=400 and t.d=f.d0)   -- a desk at the 400-row tail: its first day is cut
group by 1,2,3;
create temp table asks as select channel, target agent, date(created_at,'-8 hours') d, count(*) a from admin_events where action in ('permission.answered','permission.allow','permission.choice','permission.cancel','permission.clarified') group by 1,2,3;
create temp table s as select dd.*, coalesce(a,0) a, u+2*coalesce(a,0)+e spans from dd left join asks using(channel,agent,d) where u>0 or coalesce(a,0)>0 or e>0;
select 'desks with turns', (select count(*) from (select 1 from turns group by channel,agent));
select 'desks in active desk-days', count(distinct channel||'/'||agent), 'active desk-days', count(*), 'days', min(d), max(d), count(distinct d) from s;
select 'sum u,a,e,spans', sum(u), sum(a), sum(e), sum(spans) from s;
select 'spans/desk-day: median', (select spans from s order by spans limit 1 offset (select count(*)/2 from s)),
 'p95', (select spans from s order by spans limit 1 offset (select cast(count(*)*0.95 as int) from s)),
 'max', (select max(spans) from s), 'mean', round((select avg(spans) from s),1);
select 'user turns/desk-day: median', (select u from s order by u limit 1 offset (select count(*)/2 from s)),
 'p95', (select u from s order by u limit 1 offset (select cast(count(*)*0.95 as int) from s)), 'max', (select max(u) from s);
select 'top', channel, agent, d, u, a, e, spans from s order by spans desc limit 8;
-- share of calendar days a desk is active, inside its own covered window
select 'active share of calendar days', round(1.0*sum(ad)/sum(cal),3), sum(ad), sum(cal) from (select count(*) ad, julianday(max(d))-julianday(min(d))+1 cal from s group by channel,agent);
-- asks alone, whole history of admin_events (not cut by the turns tail)
select 'asks per desk-day (admin_events, all history): desk-days', count(*), 'median', (select a from asks order by a limit 1 offset (select count(*)/2 from asks)), 'p95', (select a from asks order by a limit 1 offset (select cast(count(*)*0.95 as int) from asks)), 'max', max(a), 'from', min(d), 'to', max(d) from asks;
