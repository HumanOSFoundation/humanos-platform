"use client";
import TransportRoute from "./TransportRoute";

import { useEffect, useState, type FormEvent } from "react";
import { getSignalsClient, type DispatchStatus, type DispatchReport as Report, type IncidentAssignment, type IncidentDispatchPlan } from "@/lib/humanitarian-signals";

export default function IncidentDispatchPlanning({ incidentId, assignments, assignmentLoadError, requestLocation, requestDescription }: {
  incidentId: string;
  requestLocation: string;
  requestDescription: string;
  assignments?: IncidentAssignment[];
  assignmentLoadError: boolean;
}) {
  const [reports,setReports] = useState<Report[]>([]);
  const [version,setVersion]=useState(0);
  const [finished,setFinished]=useState<Record<string,boolean>>({});
  const [plans, setPlans] = useState<IncidentDispatchPlan[]>();
  const [statuses, setStatuses] = useState<Record<string, DispatchStatus>>({});
  const [selected, setSelected] = useState<string>();
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const db = getSignalsClient();
        if (!db) throw new Error();
        const [list, tracking, records] = await Promise.all([
          db.rpc("humanos_dispatch_plans_with_notes", { p_incident_id: incidentId }).abortSignal(controller.signal),
          db.rpc("humanos_list_dispatch_statuses", { p_incident_id: incidentId }).abortSignal(controller.signal),
          db.rpc("humanos_dispatch_reports", { p_incident_id: incidentId }).abortSignal(controller.signal),
        ]);
        if (list.error || tracking.error || records.error) throw new Error();
        if (!controller.signal.aborted) {
          setReports(records.data ?? []);
          setPlans(list.data ?? []);
          setStatuses(Object.fromEntries((tracking.data ?? []).map((row) => [row.resource_reference, row.status])));
        }
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [incidentId,version]);

  async function savePlan(event: FormEvent<HTMLFormElement>, reference: string) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setSaveError("");
    try {
      const db = getSignalsClient();
      if (!db) throw new Error();
      const { data, error } = await db.rpc("humanos_dispatch_plans_with_notes", {
        p_incident_id: incidentId,
        p_resource_reference: reference,
        p_origin: String(fields.get("origin")).trim(),
        p_destination: String(fields.get("destination")).trim(),
        p_planned_date: String(fields.get("date")),
        p_note: String(fields.get("note") ?? "").trim(),
      });
      if (error) throw error;
      setPlans(data ?? []);
      setSelected(undefined);
    } catch {
      setSaveError("Could not confirm the dispatch plan. Try again or reload.");
    } finally {
      setPending(false);
    }
  }

  async function addNote(event: FormEvent<HTMLFormElement>, plan: IncidentDispatchPlan) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const note = String(new FormData(form).get("note") ?? "").trim();
    setSelected(plan.resource_reference);
    if (!note) return setSaveError("Enter a dispatch note.");
    setPending(true);
    setSaveError("");
    try {
      const db = getSignalsClient();
      if (!db) throw new Error();
      const { data, error } = await db.rpc("humanos_dispatch_plans_with_notes", {
        p_incident_id: incidentId, p_resource_reference: plan.resource_reference,
        p_expected_at: plan.planned_at, p_append: true, p_note: note,
      });
      if (error || !data) throw error;
      setPlans(data);
      form.reset();
      setSelected(undefined);
    } catch {
      setSaveError("Note not confirmed. Copy your text and reload to check the plan before retrying.");
    } finally {
      setPending(false);
    }
  }

  async function advance(reference: string, status: DispatchStatus) {
    const label = status === "Planned" ? "in transit" : "delivered";
    if (pending || !window.confirm(`Mark this dispatch as ${label}?`)) return;
    setPending(true);
    setSaveError("");
    setSelected(reference);
    try {
      const db = getSignalsClient();
      if (!db) throw new Error();
      const { data, error } = await db.rpc("humanos_advance_dispatch_plan", {
        p_incident_id: incidentId, p_resource_reference: reference, p_expected_status: status,
      });
      if (error || !data) throw new Error();
      setStatuses((previous) => ({ ...previous, [reference]: data }));
    } catch {
      setSaveError("Could not confirm the dispatch status. Reload to check the recorded status.");
    } finally {
      setPending(false);
    }
  }

  const inputStyle = "rounded border border-[#315469] bg-[#0a2031] p-2";
  return (
    <section className="space-y-3 rounded-xl border border-[#203b50] bg-[#091d2c] p-4">
      <h2 className="text-lg font-semibold">Dispatch &amp; receipt</h2>
      <p className="text-sm text-slate-300">Original request: {requestLocation} · {requestDescription}</p>
      {(loadError || assignmentLoadError) && <p role="alert" className="text-rose-300">Could not load assigned resources or dispatch plans. Reload to try again.</p>}
      {(!plans || !assignments) && !loadError && !assignmentLoadError && <p role="status">Loading dispatch planning…</p>}
      {plans && assignments?.length === 0 && <p>No assigned resources. Assign a resource from Resources to plan its dispatch.</p>}
      {plans && assignments?.map((assignment) => {
        const reference = assignment.resource_reference;
        const plan = plans.find((item) => item.resource_reference === reference);
        const status = statuses[reference] ?? "Planned";
        const history = reports.filter(r => r.resource_reference === reference);
        const sent = history.find(r => r.kind === "dispatch");
        const received = history.find(r => r.kind === "receipt");
        return (
          <article key={reference} className="space-y-2 rounded-lg border border-[#315469] p-3">
            <h3 className="font-semibold">{reference} · {assignment.assigned_quantity} {assignment.unit}</h3>
            {plan ? (
              <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm text-slate-300">
                <dt>Status</dt><dd>{status}</dd>
                <dt>Pickup location</dt><dd>{plan.origin}</dd>
                <dt>Delivery destination</dt><dd>{plan.destination}</dd>
                <dt>Planned date</dt><dd>{plan.planned_date}</dd>
              </dl>
              <section className="space-y-2 rounded border border-[#315469] p-3 text-sm">
                <h4 className="font-semibold text-teal-200">Dispatch notes</h4>
                <div aria-live="polite">
                  {plan.plan_notes?.map(note => <div key={note.at} className="mb-2">
                    <time className="text-xs text-slate-400" dateTime={note.at}>{new Date(note.at).toLocaleString()}</time>
                    <p className="whitespace-pre-wrap break-words">{note.text}</p>
                  </div>)}
                </div>
                {status !== "Delivered" && <form onSubmit={event => void addNote(event, plan)}>
                  <fieldset disabled={pending} className="grid gap-2">
                    <label className="grid gap-1">New note
                      <textarea required rows={2} name="note" maxLength={1200} className={inputStyle} placeholder="Operational details only. Omit IDs and patient information." />
                    </label>
                    <button type="submit" className="justify-self-start rounded border border-teal-600 px-3 py-2 text-teal-200">Add note</button>
                  </fieldset>
                </form>}
              </section>
              {status==="Delivered" && <p className={received?.confirmed ? "text-teal-200" : "text-amber-200"}>
                {received?.confirmed ? "Receipt confirmed" : received ? "Receipt requires review" : "Pending receipt confirmation"}
              </p>}
              {history.map(r=><details key={r.report_id} className="rounded border border-[#315469] p-3 text-sm">
                <summary className="cursor-pointer">{r.kind==="dispatch" ? "Dispatch" : r.confirmed ? "Confirmed receipt" : "Pending receipt"} · {r.quantity} {assignment.unit} · {new Date(r.occurred_at).toLocaleString()}</summary>
                <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                  {Object.entries(labels).map(([key,label])=>r.details[key] && <div key={key} className="break-words">
                    <dt className="text-slate-400">{key==="person" ? r.kind==="dispatch" ? "Collected by" : "Received by" : label}</dt><dd>{r.details[key]}</dd>
                  </div>)}
                  <div><dt className="text-slate-400">Recorded</dt><dd>{new Date(r.recorded_at).toLocaleString()}</dd></div>
                </dl>
              </details>)}
              <TransportRoute incident={incidentId} reference={reference} origin={plan.origin} destination={plan.destination}
                status={status} refresh={()=>setVersion(x=>x+1)}
                ready={value=>setFinished(old=>old[reference]===value?old:{...old,[reference]:value})}/>
              {!sent && status!=="Planned" && <p className="text-sm text-amber-200">Provide actual dispatch details before continuing. Check the destination and units against the original request.</p>}
              {((!sent && status!=="Planned") || (sent && status==="Delivered" && !received?.confirmed)) &&
                <ReportForm key={history[0]?.report_id ?? 0} incidentId={incidentId} assignment={assignment}
                  kind={sent ? "receipt" : "dispatch"} previous={history[0]?.report_id ?? 0} saved={setReports} />}
              {sent && finished[reference] && status !== "Delivered" && (
                <button type="button" disabled={pending} onClick={() => void advance(reference, status)}
                  className="rounded border border-teal-600 px-3 py-2 text-sm text-teal-200 disabled:opacity-50">
                  {status === "Planned" ? "Mark in transit" : "Mark delivered"}
                </button>
              )}
              {selected === reference && saveError && <p role="alert" className="text-rose-300">{saveError}</p>}
              </>
            ) : (
              <>
                <button type="button" className="text-sm text-teal-300 underline" disabled={pending}
                  aria-expanded={selected === reference} onClick={() => { setSaveError(""); setSelected(selected === reference ? undefined : reference); }}>
                  {selected === reference ? "Close dispatch plan" : "Create dispatch plan"}
                </button>
                {selected === reference && (
                  <form onSubmit={(event) => void savePlan(event, reference)}>
                    <fieldset disabled={pending} className="mt-2 grid gap-2 text-sm">
                      <label className="grid gap-1">Pickup location<input name="origin" maxLength={300} required className={inputStyle} /></label>
                      <label className="grid gap-1">Delivery destination<input name="destination" maxLength={300} required className={inputStyle} /></label>
                      <label className="grid gap-1">Planned date<input name="date" type="date" required className={inputStyle} /></label>
                      <label className="grid gap-1">Dispatch notes (optional)
                        <textarea name="note" rows={3} maxLength={1200} className={inputStyle} placeholder="Handling instructions, pickup details or delivery requirements" />
                      </label>
                      <button type="submit" className="w-fit rounded border border-teal-600 px-3 py-2 text-teal-200">
                        {pending ? "Saving…" : "Save dispatch plan"}
                      </button>
                      {saveError && <p role="alert" className="text-rose-300">{saveError}</p>}
                    </fieldset>
                  </form>
                )}
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}

const labels: Record<string,string> = {
  releasedBy: "Released by", person: "Name", organization: "Organization or role",
  contact: "Work contact", vehicle: "Vehicle / plate", tracking: "Tracking or waybill",
  place: "Location", notes: "Notes", condition: "Condition", proof: "Receipt or evidence reference"
};

function ReportForm({ incidentId, assignment, kind, previous, saved }: {
  incidentId: string; assignment: IncidentAssignment; kind: Report["kind"];
  previous: number; saved: (rows: Report[]) => void;
}) {
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const pickup = kind === "dispatch";
  const input = "min-w-0 rounded border border-[#315469] bg-[#0a2031] p-2";
  function field(name: string, title: string, required=true) {
    return <label className="grid gap-1">{title}{required ? " *" : " (optional)"}
      <input name={name} required={required} maxLength={160} className={input} />
    </label>;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const details: Record<string,string> = {};
    new FormData(event.currentTarget).forEach((value,key) => { details[key]=String(value).trim(); });
    const when=new Date(details.time);
    if (!Number.isFinite(when.getTime()) || when.getTime()>Date.now()) return setError("Actual date and time cannot be in the future.");
    details.time=when.toISOString();
    if (pickup && !details.vehicle && !details.tracking) return setError("Enter a vehicle or tracking reference.");
    const complete = !pickup && Number(details.quantity)===Number(assignment.assigned_quantity)
      && details.condition==="Good" && details.verified==="yes";
    if (!pickup && !complete && !details.notes) return setError("Describe the issue or outstanding verification in Notes.");
    if (!window.confirm(pickup ? "Save the actual dispatch record? Check the carrier, quantity and time first."
      : complete ? "Confirm complete receipt and lock this record?" : "Save a pending receipt for review?")) return;
    setBusy(true); setError("");
    try {
      const db=getSignalsClient();
      if (!db) throw new Error();
      const {data,error: failure}=await db.rpc("humanos_dispatch_reports",{
        p_incident_id:incidentId, p_reference:assignment.resource_reference,
        p_kind:kind, p_details:details, p_previous:previous
      });
      if (failure || !data) {
        setError(failure?.code==="P0001" ? failure.message : "Could not save. Reload to check the record.");
        return;
      }
      saved(data);
    } catch { setError("Save not confirmed. Reload before retrying."); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="rounded-lg border border-teal-900 bg-[#071926] p-4 text-sm">
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <legend className="mb-2 font-semibold text-teal-200">{pickup ? "Record dispatch" : "Record receipt"}</legend>
      <p className="sm:col-span-2 text-slate-300">* Required. Use business details only. Do not enter patient information or identity documents.</p>
      {pickup && field("releasedBy","Released by")}
      {field("person",pickup ? "Driver or person collecting" : "Received by")}
      {field("organization",pickup ? "Carrier or team" : "Receiving organization or role")}
      {field("contact","Work contact",false)}
      {pickup && field("vehicle","Vehicle / plate",false)}
      {pickup && field("tracking","Tracking or waybill",false)}
      {pickup && <p className="sm:col-span-2 text-slate-300">Provide a vehicle or tracking reference.</p>}
      {field("place",pickup ? "Actual pickup location" : "Actual receiving location")}
      <label className="grid gap-1">{pickup ? "Departure" : "Receipt"} * ({Intl.DateTimeFormat().resolvedOptions().timeZone})
        <input type="datetime-local" name="time" required className={input} />{error.startsWith("Actual date")&&<span className="text-rose-300">{error}</span>}</label>
      <label className="grid gap-1">{pickup ? "Dispatched" : "Total received to date"} ({assignment.unit}) *
        <input name="quantity" type="number" step="0.001" required min="0" max={assignment.assigned_quantity}
          defaultValue={pickup ? assignment.assigned_quantity : undefined} readOnly={pickup} className={input} /></label>
      {!pickup && <>
        <label className="grid gap-1">Condition *<select required name="condition" defaultValue="" className={input}>
          <option value="">Select condition</option>{["Good","Damaged","Missing","Other"].map(c=><option key={c}>{c}</option>)}
        </select></label>
        {field("proof","Signed receipt or evidence reference")}
        <label className="flex items-start gap-2 sm:col-span-2"><input type="checkbox" name="verified" value="yes" />
          I checked the evidence, destination, contents and units against the request. No issues remain.</label>
        <p className="sm:col-span-2 text-slate-300">Partial, damaged or unverified receipts stay pending. Describe any issues below.</p>
      </>}
      <label className="grid gap-1 sm:col-span-2">Notes<textarea name="notes" maxLength={600} className={input} /></label>
      <button type="submit" className="rounded bg-teal-300 px-3 py-2 font-semibold text-slate-950">
        {busy ? "Saving…" : pickup ? "Save dispatch details" : "Save receipt report"}</button>
      {error && !error.startsWith("Actual date") && <p role="alert" className="text-rose-300">{error}</p>}
    </fieldset>
  </form>;
}
