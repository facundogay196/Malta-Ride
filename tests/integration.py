"""Run only in disposable containers. Does not read the app configuration or user credentials."""
import concurrent.futures
import json
import os
import pathlib
import subprocess
import time
from contextlib import contextmanager
from decimal import Decimal
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag

root = pathlib.Path(__file__).resolve().parents[1]
if not __debug__:
    raise RuntimeError("Tests require assertions")

def run(*args, data=None):
    proc = subprocess.run(args, input=data, capture_output=True, timeout=100, cwd=root)
    if proc.returncode:
        raise RuntimeError(proc.stderr.decode()[-1500:] + proc.stdout.decode(errors="replace")[-300:])
    return proc.stdout

def inside(db, *args, data=None):
    return run("docker", "exec", "-i", db, *args, data=data)

def sql(db, body, database="rides"):
    return inside(db,"psql","-XqAt","-U","postgres","-v","ON_ERROR_STOP=1","-d",database,
                  data=body.encode()).decode().strip()

def script(path):
    return (root/path).read_text() + "\n"

@contextmanager
def cluster():
    db=run("docker","run","--rm","-d","--platform","linux/amd64","--network","none",
        "--tmpfs","/var/lib/postgresql/data:rw,size=512m","-e","POSTGRES_HOST_AUTH_METHOD=trust",
        "malta-ride-qa:16","-c","shared_preload_libraries=pg_cron,pg_stat_statements",
        "-c","cron.database_name=rides","-c","cron.use_background_workers=on",
        "-c","log_min_error_statement=panic").decode().strip()
    try:
        # Wait for the final postgres process, not the bootstrap server.
        for _ in range(80):
            if inside(db,"cat","/proc/1/comm").strip()==b'postgres':
                try:
                    sql(db,"select 1","postgres")
                    break
                except RuntimeError:
                    pass
            time.sleep(.5)
        else:
            raise RuntimeError("Postgres startup timed out")
        sql(db,"create database rides template template0;","postgres")
        yield db
    finally:
        run("docker","stop","-t","2",db)

def race(db):
    ids=sql(db,"select lift_id,id from bookings where status='pending' order by id").splitlines()
    assert len(ids)==2
    when=sql(db,"select clock_timestamp()+interval '1.5 seconds'")
    def accept(record):
        ride,seat=record.split('|')
        # Both sessions wait for the same database clock. Hold the winning lock briefly.
        result=sql(db,f"""
        set role authenticated;
        set app.uid='10000000-0000-0000-0000-000000000001';
        begin;
        create temporary table attempt(started timestamptz,result text);
        select pg_sleep_until('{when}'::timestamptz);
        do $$
        declare t timestamptz:=clock_timestamp();
        begin
          perform ride_action('{ride}','accepted','{seat}');
          insert into attempt values(t,'accepted');
          perform pg_sleep(.08);
        exception when raise_exception then
          if sqlerrm<>'No quedan asientos disponibles' then raise; end if;
          insert into attempt values(t,'full');
        end $$;
        commit;
        select extract(epoch from started)*1000,result from attempt;
        """)
        return result.split('|')
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        a,b=pool.map(accept,ids)
    diff=abs(Decimal(a[0])-Decimal(b[0]))
    assert sorted([a[1],b[1]])==['accepted','full']
    assert sql(db,"select count(*) from bookings where status='accepted' and lift_id='"+ids[0].split('|')[0]+"'")=='1'
    print("race",a[1],b[1],"start delta ms",round(diff,3),flush=True)
    assert diff<80, 'Requests did not overlap'

def wait_for_cron(db):
    check="""select count(*) from cron.job_run_details d join cron.job j using(jobid)
       where j.jobname='malta-expire-rides' and j.active and d.status='succeeded'
       and exists(select from lifts where status='cancelled' and departure_at<now())
       and not exists(select from private.ride_presence where seen_at<now()-interval '60 seconds')"""
    for _ in range(45):
        if int(sql(db,check))>0:
            print('pg_cron executed, expired ride and purged stale location',flush=True)
            return
        time.sleep(2)
    raise RuntimeError(sql(db,'select status,return_message from cron.job_run_details order by start_time desc limit 3'))

def restore(db):
    # No dump on disk. A per-test key lives only for this process.
    raw=inside(db,"pg_dump","-U","postgres","-Fc","--exclude-table-data=private.ride_presence",
               "--exclude-table-data=private.chat_devices","--exclude-table-data=public.chat_push_jobs","rides")
    cipher=AESGCM(AESGCM.generate_key(bit_length=256))
    nonce=os.urandom(12)
    protected=cipher.encrypt(nonce,raw,None)
    del raw
    try:
        cipher.decrypt(nonce,protected[:-1]+bytes([protected[-1]^1]),None)
        raise AssertionError("Corruption not detected")
    except InvalidTag:
        pass
    with cluster() as target:
        sql(target,"create role authenticated; create role anon; create role service_role;")
        started = time.monotonic()
        inside(target,"pg_restore","-U","postgres","--exit-on-error","-d","rides",
               data=cipher.decrypt(nonce,protected,None))
        print("pg_restore ms",round(1000*(time.monotonic()-started),1),flush=True)
        snapshot="""select (select count(*) from profiles),(select count(*) from lifts),
          (select count(*) from bookings),(select count(*) from vehicles),
          (select count(*) from pg_policies where schemaname='public'),
          (select count(*) from locations),(select count(*) from meeting_points)"""
        restored=sql(target,snapshot)
        assert sql(db,snapshot)==restored
        # Compare actual synthetic rows in memory, including policy definitions.
        compare = "\n".join(f"select to_jsonb(t) from {table} t order by 1;" for table in
             ["auth.users","profiles","private.portraits","lifts","bookings","vehicles","locations","meeting_points","messages","pg_policies"])
        if sql(db,compare)!=sql(target,compare):
            raise AssertionError("Restored data or access rules differ")
        assert sql(target,"set role authenticated; set app.uid='10000000-0000-0000-0000-000000000004'; select count(*) from profiles; select count(*) from vehicles; select count(*) from search_rides();")=="1\n0\n21"
        assert sql(target,'select count(*) from private.ride_presence; select count(*) from private.chat_devices; select count(*) from chat_push_jobs')=='0\n0\n0'
        print('restored profiles|rides|reservations|vehicles|policies|towns|points',restored,flush=True)
        assert sql(target,"select count(*) from cron.job where active and jobname='malta-expire-rides' and schedule='* * * * *'")=='1'
        print('Restored data, RLS, scheduled job and backup integrity OK',flush=True)

with cluster() as db:
    body=script("tests/bootstrap.sql")
    for path in sorted((root/"supabase").glob("0[1-4]_*.sql")):
        body+=script(path)
    sql(db,body)
    for path in sorted((root/"supabase/migrations").glob("*.sql")):
        checks=sql(db,script(path))
        if path.name.endswith('_chat_and_account_privacy.sql'):
            assert checks=='t|t|t|t|t|t',checks
        if path.name.endswith('_profiles_reviews_readonly_chat.sql'):
            assert checks=='t|t|t|t',checks
    print('Release checks OK. No push extension installed.',flush=True)
    assert sql(db,"select to_regclass('public.chat_push_jobs') is null")=='t'
    # Also test the optional prototype separately, only on the disposable cluster.
    sql(db,script('supabase/06_chat_push.sql'))
    for suite in ['rides','chat','passengers','fixture']:
        sql(db,script('tests/'+suite+'.sql'))
        print(suite,'OK',flush=True)
    race(db)
    print("query | samples | mean ms | p95 ms",sql(db,script('tests/bench.sql')),sep='\n',flush=True)
    wait_for_cron(db)
    health=json.loads(sql(db,script('scripts/health.sql')))
    print("health",health,flush=True)
    assert health.pop('cron_current') is True and all(value==0 for value in health.values())
    restore(db)
