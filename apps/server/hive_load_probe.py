"""Bounded disposable local HIVE benchmark. Never use a production URL."""
import asyncio
import collections
import json
import math
import os
import platform
import time
import uuid
from pathlib import Path
from urllib.parse import urlparse

import httpx
import socketio
from redis.asyncio import Redis
from sqlalchemy import text

from app.auth.security import create_access_token
from app.core.config import settings
from app.db.models import Channel, ChannelType, MemberRole, Message, Space, SpaceMember, SpaceType, User
from app.db.session import SessionLocal, engine, redis

BASE = "http://127.0.0.1:4876"
N = 120
STAGE_SEC = 8
PROFILE = os.environ.get("BENCH_PROFILE", "normal")
RESULTS = Path("hive-load-results.json")
FIXTURE = Path("hive-load-fixture.json")
assert urlparse(settings.database_url).hostname in {"localhost", "127.0.0.1"}
assert urlparse(settings.redis_url).hostname in {"localhost", "127.0.0.1"}
assert not settings.anthropic_api_key and not settings.openrouter_api_key and not settings.groq_api_key
assert settings.ai_provider == "disabled" and settings.storage_driver == "local"


async def seed():
    async with SessionLocal() as db:
        users = [User(username=f"perfuser{i:03}",email=f"perfuser{i:03}@hive.test",
                      password_hash="not-a-login-password") for i in range(N)]
        db.add_all(users)
        await db.flush()
        space = Space(type=SpaceType.community,name="Synthetic load QA",slug="load-qa",created_by=users[0].id)
        db.add(space)
        await db.flush()
        db.add_all([SpaceMember(space_id=space.id,user_id=u.id,role=MemberRole.owner if i==0 else MemberRole.member)
                    for i,u in enumerate(users)])
        hot = Channel(space_id=space.id,type=ChannelType.text,name="general")
        groups = [Channel(space_id=space.id,type=ChannelType.voice,name=f"huddle-{i:02d}") for i in range(math.ceil(N/6))]
        db.add_all([hot,*groups])
        await db.flush()
        db.add_all([Message(channel_id=hot.id,author_id=users[i%N].id,body=f"Synthetic message {i}",client_msg_id=str(uuid.uuid4())) for i in range(1000)])
        await db.commit()
        FIXTURE.write_text(json.dumps({"token":[create_access_token(u.id) for u in users],
                                       "space":space.id,"channel":hot.id,"groups":[x.id for x in groups]}))
    await engine.dispose()


class Stats:
    def __init__(self):
        self.lat = collections.defaultdict(list)
        self.err = collections.defaultdict(collections.Counter)
    def add(self, key, start, reason=None):
        self.lat[key].append((time.perf_counter()-start)*1000)
        if reason:
            self.err[key][reason] += 1
    def summary(self, duration):
        out={}
        for key, values in self.lat.items():
            vs=sorted(values); count=len(vs); errors=sum(self.err[key].values())
            def perc(p): return round(vs[max(0,math.ceil(p*count)-1)],2)
            out[key]={"attempts":count,"ok":count-errors,"errors":errors,"error_codes":dict(self.err[key]),
                      "p50_ms":perc(.50),"p95_ms":perc(.95),"p99_ms":perc(.99),"ok_per_sec":round((count-errors)/max(duration,.01),2)}
        return out


async def get(client, stats, name, path, token):
    start=time.perf_counter()
    try:
        r=await client.get(path,headers={"Authorization":f"Bearer {token}"})
        stats.add(name,start,None if r.status_code==200 else f"http_{r.status_code}")
        return r.status_code==200
    except Exception as e:
        stats.add(name,start,type(e).__name__)
        return False


async def call(sock, stats, name, event, data):
    start=time.perf_counter()
    try:
        r=await sock.call(event,data,timeout=5)
        stats.add(name,start,None if isinstance(r,dict) and r.get("ok") else str((r or {}).get("error",{}).get("code","invalid_ack")))
        return r
    except Exception as e:
        stats.add(name,start,type(e).__name__)
        return {}


class Resource:
    def __init__(self):
        self.pid=int(os.environ.get("BENCH_API_PID","0")); self.samples=[]; self.done=False
    async def run(self):
        prev=None
        while not self.done:
            t=time.monotonic()
            try:
                s=Path(f"/proc/{self.pid}/stat").read_text().rsplit(")",1)[1].split()
                cpu=(int(s[11])+int(s[12]))/os.sysconf("SC_CLK_TCK")
                rss=int(s[21])*os.sysconf("SC_PAGE_SIZE")/1024/1024
                usage=(cpu-prev[1])/(t-prev[0])*100 if prev else 0
                prev=(t,cpu)
                info=await redis.info("clients")
                mem=await redis.info("memory")
                stats=await redis.info("stats")
                async with SessionLocal() as db:
                    count, idle_tx, active=(await db.execute(text("SELECT count(*), count(*) FILTER (WHERE state='idle in transaction'), count(*) FILTER (WHERE state='active') FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend'"))).one()
                self.samples.append({"cpu_one_core_pct":round(usage,2),"rss_mb":round(rss,2),
                                     "redis_clients":info["connected_clients"],"redis_used_mb":round(mem["used_memory"]/1024/1024,3),
                                     "redis_rejected_total":stats["rejected_connections"],"redis_evicted_total":stats["evicted_keys"],"pg_clients_including_monitor":count,"pg_idle_in_transaction":idle_tx,"pg_active":active})
            except Exception as e:
                self.samples.append({"monitor_error":type(e).__name__})
            await asyncio.sleep(.75)
    def summary(self):
        vals=[s for s in self.samples if "monitor_error" not in s]
        return {k:max(v[k] for v in vals) for k in vals[0]} if vals else {"monitor_error":True}


async def make_peer(token, stats, messages, signals):
    sock=socketio.AsyncClient(reconnection=False)
    @sock.on("message:new")
    async def received(data):
        messages.add(data["id"])
    @sock.on("call:signal")
    async def signal(data):
        if "qa" in data.get("data",{}):
            signals.add(data["data"]["qa"])
    start=time.perf_counter()
    try:
        await sock.connect(BASE,auth={"token":token},transports=["websocket"],wait_timeout=8)
        stats.add("socket_connect",start)
        return sock
    except Exception as e:
        stats.add("socket_connect",start,type(e).__name__)
        return None


async def close_peers(socks):
    await asyncio.gather(*(s.disconnect() for s in socks if s is not None and s.connected),return_exceptions=True)


async def phase_http(fixture, n, client):
    stats=Stats(); deadline=time.perf_counter()+STAGE_SEC
    paths=[("history_50",f"/api/channels/{fixture['channel']}/messages?limit=50"),
           ("space_list","/api/me/spaces"),("notification_count","/api/notifications/unread-count")]
    async def worker(i):
        j=0
        while time.perf_counter()<deadline:
            name,path=paths[j%len(paths)]
            await get(client,stats,name,path,fixture["token"][i])
            j+=1
            await asyncio.sleep(.05)
    start=time.perf_counter()
    await asyncio.gather(*(worker(i) for i in range(n)))
    dur=time.perf_counter()-start
    return {"mode":"read_only","users":n,"seconds":round(dur,3),"ops":stats.summary(dur)}


async def phase_mixed(fixture,n,client):
    stats=Stats(); received=[set() for _ in range(n)]; signals=[set() for _ in range(n)]
    t=time.perf_counter()
    socks=await asyncio.gather(*(make_peer(fixture["token"][i],stats,received[i],signals[i]) for i in range(n)))
    connected=[]
    for i,s in enumerate(socks):
        if s is not None: connected.append(i)
    join=await asyncio.gather(*(call(socks[i],stats,"channel_join","channel:join",{"channelId":fixture["channel"]}) for i in connected))
    ready=[i for i,r in zip(connected,join) if r.get("ok")]
    setup_time=time.perf_counter()-t
    acked=set(); start=time.perf_counter(); deadline=start+STAGE_SEC
    async def worker(i):
        next_send=time.monotonic()+(i%5)*.15; j=0
        while time.perf_counter()<deadline:
            name,path=[("history_50",f"/api/channels/{fixture['channel']}/messages?limit=50"),
                       ("space_list","/api/me/spaces"),("notification_count","/api/notifications/unread-count")][j%3]
            await get(client,stats,name,path,fixture["token"][i]); j+=1
            if time.monotonic()>=next_send and time.perf_counter()<deadline:
                next_send=time.monotonic()+2.5
                r=await call(socks[i],stats,"message_send_ack","message:send",
                    {"channelId":fixture["channel"],"body":"Synthetic QA traffic","clientMsgId":str(uuid.uuid4())})
                if r.get("ok"): acked.add(r["message"]["id"])
            await asyncio.sleep(.10)
    await asyncio.gather(*(worker(i) for i in ready))
    dur=time.perf_counter()-start
    # Event delivery is verified independently of the message ACK. Give queued broadcasts up to 3s.
    event_deadline=time.perf_counter()+3
    expected=len(acked)*len(ready)
    while time.perf_counter()<event_deadline and sum(len(acked & received[i]) for i in ready)<expected:
        await asyncio.sleep(.05)
    delivered=sum(len(acked & received[i]) for i in ready)
    await close_peers(socks)
    metrics=stats.summary(dur)
    for op in ("socket_connect","channel_join"):
        if op in metrics:
            metrics[op]["ok_per_sec"]=round(metrics[op]["ok"]/max(setup_time,.01),2)
    return {"mode":"mixed_hot_channel","users":n,"joined":len(ready),"setup_seconds":round(setup_time,3),
            "seconds":round(dur,3),"ops":metrics,"messages_acknowledged":len(acked),
            "broadcast_expected":expected,"broadcast_received":delivered,"broadcast_missing":expected-delivered}


async def phase_huddle(fixture,n):
    stats=Stats(); events=[set() for _ in range(n)]; messages=[set() for _ in range(n)]
    t=time.perf_counter()
    socks=await asyncio.gather(*(make_peer(fixture["token"][i],stats,messages[i],events[i]) for i in range(n)))
    connected=[i for i,s in enumerate(socks) if s is not None]
    join=await asyncio.gather(*(call(socks[i],stats,"huddle_join","call:join",{"channelId":fixture["groups"][i//6]}) for i in connected))
    ready=[i for i,r in zip(connected,join) if r.get("ok")]
    ready_set=set(ready); expected=collections.defaultdict(set)
    async def relay(i):
        # Send at most 2 synthetic signaling packets per socket, to peers in the same room.
        peers=[j for j in ready if j!=i and j//6==i//6][:2]
        for j in peers:
            tag=uuid.uuid4().hex
            r=await call(socks[i],stats,"huddle_signal_ack","call:signal",
                         {"channelId":fixture["groups"][i//6],"to":socks[j].get_sid(),
                          "data":{"type":"offer","sdp":"v=0","qa":tag}})
            if r.get("ok"): expected[j].add(tag)
    await asyncio.gather(*(relay(i) for i in ready))
    deadline=time.perf_counter()+3
    while time.perf_counter()<deadline and any(not tags.issubset(events[i]) for i,tags in expected.items()):
        await asyncio.sleep(.05)
    signals=sum(len(tags & events[i]) for i,tags in expected.items())
    count=sum(len(tags) for tags in expected.values())
    await asyncio.gather(*(call(socks[i],stats,"huddle_leave","call:leave",{"channelId":fixture["groups"][i//6]}) for i in ready))
    await close_peers(socks)
    dur=time.perf_counter()-t
    return {"mode":"huddle_signaling","users":n,"joined":len(ready_set),"rooms":math.ceil(n/6),"seconds":round(dur,3),
            "ops":stats.summary(dur),"relay_expected":count,"relay_received":signals,"relay_missing":count-signals}


def threshold(row):
    # Stop after a clear saturation stage, rather than piling more work onto an overloaded API.
    reasons=[]
    for name,m in row["ops"].items():
        if m["errors"]/max(m["attempts"],1)>.02:
            reasons.append(f"{name}: >2% errors")
        if m["p95_ms"]>2000:
            reasons.append(f"{name}: p95 >2s")
    if row.get("joined",row["users"])<row["users"]: reasons.append("not all connected")
    if row.get("broadcast_missing",0) or row.get("relay_missing",0): reasons.append("missing broadcast/relay")
    return reasons


async def run():
    fixture=json.loads(FIXTURE.read_text()); resource=Resource()
    # Approximate the Render free Key Value service limits, in CI disposable Redis only.
    await redis.config_set("maxmemory",25*1024*1024)
    await redis.config_set("maxmemory-policy","allkeys-lru")
    await redis.config_set("maxclients",50)
    result={"profile":PROFILE,"cpu_count":os.cpu_count(),"platform":platform.platform(),"api_pid":resource.pid,
            "db_pool":settings.db_pool_size,"db_overflow":settings.db_max_overflow,
            "redis_max_clients":50,"redis_max_memory_mb":25,"records_seeded":1000,"phases":[]}
    print("BENCH_ENV "+json.dumps({k:v for k,v in result.items() if k!="phases"}),flush=True)
    limits=httpx.Limits(max_connections=150,max_keepalive_connections=130)
    async with httpx.AsyncClient(base_url=BASE,timeout=6,limits=limits) as client:
        for mode in (os.environ.get("BENCH_MODE","mixed"),):
            sizes=[5,10,20,40,80,120] if mode!="huddle" else [6,12,24,48,96]
            for n in sizes:
                resource.samples=[]; resource.done=False
                monitor=asyncio.create_task(resource.run())
                try:
                    if mode=="http": row=await phase_http(fixture,n,client)
                    elif mode=="mixed": row=await phase_mixed(fixture,n,client)
                    else: row=await phase_huddle(fixture,n)
                finally:
                    resource.done=True
                    await monitor
                row["resource_peak"]=resource.summary()
                row["stop_reason"]=threshold(row)
                result["phases"].append(row); RESULTS.write_text(json.dumps(result,indent=2))
                print("BENCH_PHASE "+json.dumps(row),flush=True)
                await asyncio.sleep(2)
                if row["stop_reason"]: break
            # Separate phases; allow socket teardown and message rate buckets to expire.
            await asyncio.sleep(10)
    result["complete"]=True; RESULTS.write_text(json.dumps(result,indent=2))
    await engine.dispose(); await redis.aclose()
    print("BENCH_COMPLETE "+json.dumps({"profile":PROFILE,"phases":len(result["phases"])}),flush=True)


if __name__=="__main__":
    import sys
    asyncio.run(seed() if len(sys.argv)>1 and sys.argv[1]=="seed" else run())
