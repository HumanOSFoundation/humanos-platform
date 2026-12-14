"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getSignalsClient, type DispatchStatus, type IncidentAssignment, type IncidentDispatchPlan } from "@/lib/humanitarian-signals";

export default function IncidentDispatchPlanning({ incidentId, assignments, assignmentLoadError }: {
  incidentId: string;
  assignments?: IncidentAssignment[];
  assignmentLoadError: boolean;
}) {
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
        const [list, tracking] = await Promise.all([
          db.rpc("humanos_incident_dispatch_plans", { p_incident_id: incidentId }).abortSignal(controller.signal),
          db.rpc("humanos_list_dispatch_statuses", { p_incident_id: incidentId }).abortSignal(controller.signal),
        ]);
        if (list.error || tracking.error) throw new Error();
        if (!controller.signal.aborted) {
          setPlans(list.data ?? []);
          setStatuses(Object.fromEntries((tracking.data ?? []).map((row) => [row.resource_reference, row.status])));
        }
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [incidentId]);

  async function savePlan(event: FormEvent<HTMLFormElement>, reference: string) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setSaveError("");
    try {
      const db = getSignalsClient();
      if (!db) throw new Error();
      const { data, error } = await db.rpc("humanos_incident_dispatch_plans", {
        p_incident_id: incidentId,
        p_resource_reference: reference,
        p_origin: String(fields.get("origin")).trim(),
        p_destination: String(fields.get("destination")).trim(),
        p_planned_date: String(fields.get("date")),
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
      <h2 className="text-lg font-semibold">Dispatch planning</h2>
      <p className="text-sm text-slate-300">Schedule pickup and delivery for resources assigned to this incident.</p>
      {(loadError || assignmentLoadError) && <p role="alert" className="text-rose-300">Could not load assigned resources or dispatch plans. Reload to try again.</p>}
      {(!plans || !assignments) && !loadError && !assignmentLoadError && <p role="status">Loading dispatch planning…</p>}
      {plans && assignments?.length === 0 && <p>No assigned resources. Assign a resource from Resources to plan its dispatch.</p>}
      {plans && assignments?.map((assignment) => {
        const reference = assignment.resource_reference;
        const plan = plans.find((item) => item.resource_reference === reference);
        const status = statuses[reference] ?? "Planned";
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
              {status !== "Delivered" && (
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
