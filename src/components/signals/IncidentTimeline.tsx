"use client";

import { useEffect, useState } from "react";
import { getSignalsClient, incidentStageNames, type IncidentEvent } from "@/lib/humanitarian-signals";

const control = "rounded-lg border border-[#315469] bg-[#091d2c] px-3 py-2 text-sm text-slate-100";
const timestamp = new Intl.DateTimeFormat("en-US", {
  year: "numeric", month: "short", day: "numeric", hour: "numeric",
  minute: "2-digit", second: "2-digit", timeZoneName: "short",
});
function format(key: string, value: string | number) {
  if (key === "Stage") return incidentStageNames[Number(value)] ?? String(value);
  if (["Recorded at","Estimated departure","ETA","Superseded at"].includes(key)) {
    return timestamp.format(new Date(value));
  }
  return String(value);
}

export default function IncidentTimeline({id}: {id:string}) {
  const [events, setEvents] = useState<IncidentEvent[]>();
  const [failed, setFailed] = useState(false);
  const [revision, reload] = useState(0);
  const [search, setSearch] = useState("");
  const [activity, setActivity] = useState("");
  const [oldest, setOldest] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setFailed(false);
      setEvents(undefined);
      try {
        const client = getSignalsClient();
        if (!client) throw new Error();
        const { data, error } = await client.rpc("humanos_incident_timeline", {p_id:id}).abortSignal(controller.signal);
        if (error || !data) throw new Error();
        if (!controller.signal.aborted) setEvents(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [id,revision]);

  const query = search.trim().toLowerCase();
  const matches = (events ?? []).filter(e => (!activity || e.title === activity) &&
    [e.title,e.actor,e.at,e.at && timestamp.format(new Date(e.at)),...Object.entries(e.details).map(([k,v])=>format(k,v))]
      .join(" ").toLowerCase().includes(query));
  const dated = matches.filter(e=>e.at);
  const undated = matches.filter(e=>!e.at);
  if (oldest) dated.reverse();

  return <section className="space-y-4 rounded-2xl border border-[#203b50] bg-[#0d2639] p-5 text-slate-100">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-2xl font-semibold">Operational Timeline</h2>
      <button className={control} onClick={()=>reload(v=>v+1)}>Refresh timeline</button>
    </div>
    <p className="text-sm text-slate-300">Times shown in {timestamp.resolvedOptions().timeZone}. Estimates are listed separately from actual movements. Older records may lack timestamps or operator IDs.</p>
    {failed ? <p role="alert" className="text-rose-300">Unable to load incident history. Refresh to retry.</p> :
      !events ? <p role="status">Loading incident history…</p> : <>
      <div className="flex flex-wrap gap-2">
        <input className={control+" min-w-0 flex-1"} type="search" aria-label="Search incident events" placeholder="Offer, operator, note or date" value={search} onChange={e=>setSearch(e.target.value)} />
        <select className={control+" max-w-full"} value={activity} aria-label="Activity" onChange={e=>setActivity(e.target.value)}>
          <option value="">All activities</option>
          {Array.from(new Set(events.map(e=>e.title))).sort().map(t=><option key={t}>{t}</option>)}
        </select>
        <button className={control} onClick={()=>setOldest(v=>!v)}>{oldest?"Oldest first ↑":"Newest first ↓"}</button>
      </div>
      <p role="status" className="text-sm text-teal-200">{matches.length} of {events.length} events · {undated.length} without a timestamp</p>
      {[dated,undated].map((group,i)=>group.length>0 && <div key={i}>
        {i===1 && <h3 className="mb-3 font-semibold text-amber-200">Time not recorded</h3>}
        <ol className="ml-1 space-y-3 border-l border-teal-700 pl-4">
          {group.map((event,j)=><li key={j} className="relative rounded-xl border border-[#27495d] bg-[#091d2c] p-4">
            <span className="absolute -left-[22px] top-5 h-2.5 w-2.5 rounded-full bg-teal-300" />
            <div className="flex flex-wrap justify-between gap-2">
              <strong>{event.title}</strong>
              {event.at && <time className="text-sm text-teal-200" dateTime={event.at}>{timestamp.format(new Date(event.at))}</time>}
            </div>
            <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {Object.entries(event.details).filter(([,v])=>v!=="").map(([k,v])=>
                <div key={k} className={String(v).length>48?"sm:col-span-2":""}>
                  <dt className="text-xs text-slate-400">{k}</dt>
                  <dd className="whitespace-pre-wrap break-words">{format(k,v)}</dd>
                </div>)}
            </dl>
            <p className="mt-3 break-all text-xs text-slate-400">{event.actor?"Operator ID · "+event.actor:"No operator ID recorded"}</p>
          </li>)}
        </ol>
      </div>)}
    </>}
  </section>;
}
