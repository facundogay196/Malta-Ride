-- Read-only counters only, never raw messages, user identifiers or GPS coordinates.
with runs as (
  select max(d.end_time) filter(where d.status='succeeded') last_success,
         count(*) filter(where d.status='failed') failures
  from cron.job j left join cron.job_run_details d
    on d.jobid=j.jobid and d.start_time>=now()-interval '24 hours'
  where j.jobname='malta-expire-rides' and j.active
)
select json_build_object(
 'deadlocks_since_reset',s.deadlocks,'conflicts_since_reset',s.conflicts,
 'fatal_sessions_since_reset',s.sessions_fatal,
 'blocked_now',(select count(*) from pg_stat_activity where datname=current_database() and wait_event_type='Lock'),
 'slow_now',(select count(*) from pg_stat_activity where datname=current_database()
      and state='active' and query_start<now()-interval '30 seconds'),
 'failed_jobs_24h',runs.failures,
 'cron_current',coalesce(runs.last_success>now()-interval '2 minutes',false),
 'stale_positions',(select count(*) from private.ride_presence where seen_at<now()-interval '2 minutes'),
 'overbooked',(select count(*) from (
    select l.id from public.lifts l join public.bookings b on b.lift_id=l.id
    where b.status='accepted' group by l.id having count(*)>l.seats
 ) full_rides),
 'overdue',(select count(*) from public.lifts where
    (status='published' and departure_at<now()-interval '17 minutes')
    or (status='in_progress' and coalesce(started_at,departure_at)<now()-interval '6 hours 2 minutes')),
 'overdue_archive',(select count(*) from public.bookings
    where status='completed' and archived_at<now()-interval '72 hours 2 minutes')
) from pg_stat_database s cross join runs where s.datname=current_database();
