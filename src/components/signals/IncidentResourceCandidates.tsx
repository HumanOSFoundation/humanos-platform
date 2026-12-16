"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getSignalsClient, signalLocation, signalTitle, type Signal, type IncidentAssignment } from "@/lib/humanitarian-signals";

export default function IncidentResourceCandidates({ incidentId, searchOnOpen = false, assignments, onAssigned }: {
  incidentId: string;
  searchOnOpen?: boolean;
  assignments?: IncidentAssignment[];
  onAssigned: (assignments: IncidentAssignment[]) => void;
}) {
  const [result, setResult] = useState<{ rows: Signal[] } | { error: string }>();
  const [selectedReference, setSelectedReference] = useState<string>();
  const [search, setSearch] = useState(searchOnOpen ? 1 : 0);

  useEffect(() => {
    if (!search) return;
    const controller = new AbortController();

    async function load() {
      try {
        const db = getSignalsClient();
        if (!db) throw new Error();
        const { data, error } = await db.rpc("humanos_find_incident_resource_candidates", {
          p_incident_id: incidentId,
        }).abortSignal(controller.signal);
        if (error) throw error;
        if (!controller.signal.aborted) setResult({ rows: data ?? [] });
      } catch {
        if (!controller.signal.aborted) setResult({ error: "Could not search registered offers. Try again." });
      }
    }

    void load();
    return () => controller.abort();
  }, [incidentId, search]);

  return (
    <section aria-label="Potential resources" className="space-y-3 rounded-xl border border-[#203b50] bg-[#091d2c] p-4">
      <h3 className="font-semibold text-slate-50">Potential resources</h3>
      <p className="text-sm text-slate-300">Search verified offers by product across countries. Local category matches are also shown. Confirm packaging, quantities and delivery before assigning.</p>
      <button type="button" className="rounded-lg border border-teal-600 px-3 py-2 text-sm text-teal-200 disabled:opacity-50"
        disabled={Boolean(search && !result)} onClick={() => { setResult(undefined); setSelectedReference(undefined); setSearch(search + 1); }}>
        Find registered offers
      </button>
      {search > 0 && !result && <p role="status" className="text-sm">Searching…</p>}
      {result && "error" in result && <p role="alert" className="text-sm text-rose-300">{result.error}</p>}
      {result && "rows" in result && (
        result.rows.length ? <ul className="grid gap-3">
          {result.rows.map((offer) => (
            <li key={offer.reference} className="space-y-1 rounded-lg border border-[#203b50] p-3 text-sm">
              <h4 className="font-semibold text-slate-50">{signalTitle(offer)}</h4>
              <p className="text-slate-300">{[offer.reference, signalLocation(offer)].filter(Boolean).join(" · ")}</p>
              {offer.registered_details?.Route && (
                <p className="text-teal-200">{offer.registered_details.Route} · {offer.registered_details.Match}</p>
              )}
              <button type="button" aria-expanded={selectedReference === offer.reference}
                className="text-teal-300 underline"
                onClick={() => setSelectedReference(selectedReference === offer.reference ? undefined : offer.reference)}>
                {selectedReference === offer.reference ? "Close offer details" : "Review offer"}
              </button>
              {selectedReference === offer.reference && (
                <div className="space-y-2 border-t border-[#203b50] pt-2">
                  <p className="text-slate-200">{offer.description || "No offer description provided."}</p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-slate-300">
                    <dt>Help type</dt><dd>{offer.help_type || "Not specified"}</dd>
                    {Object.entries(offer.registered_details ?? {}).map(([label, value]) => (
                      <div key={label} className="contents">
                        <dt>{label}</dt><dd>{Array.isArray(value) ? value.join(", ") : value}</dd>
                      </div>
                    ))}
                  </dl>
                  {assignments && (assignments.some((item) => item.resource_reference === offer.reference)
                    ? <p role="status" className="text-teal-200">Assigned to this incident.</p>
                    : <AssignOffer key={offer.reference} incidentId={incidentId} reference={offer.reference}
                        existing={assignments[0]} onAssigned={onAssigned} />)}
                </div>
              )}
            </li>
          ))}
        </ul> : <p role="status" className="text-sm text-slate-300">No matching registered offers found.</p>
      )}
    </section>
  );
}

function AssignOffer({ incidentId, reference, existing, onAssigned }: {
  incidentId: string;
  reference: string;
  existing?: IncidentAssignment;
  onAssigned: (assignments: IncidentAssignment[]) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const db = getSignalsClient();
    if (!db) return;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const { data, error } = await db.rpc("humanos_incident_assignments", {
        p_incident_id: incidentId,
        p_resource_reference: reference,
        p_required: Number(fields.get("required")),
        p_offered: Number(fields.get("offered")),
        p_assigned: Number(fields.get("assigned")),
        p_unit: String(fields.get("unit")),
      });
      if (error) {
        setError(error.code === "P0001" ? error.message : "Could not save the assignment. Try again.");
        return;
      }
      onAssigned(data ?? []);
    } catch {
      setError("Could not confirm the assignment. Try again or reload.");
    } finally {
      setPending(false);
    }
  }

  const inputStyle = "rounded border border-[#315469] bg-[#0a2031] p-2";
  return (
    <form onSubmit={assign}>
      <fieldset disabled={pending} className="grid gap-2">
        <legend className="mb-2 font-semibold">Confirm allocation</legend>
        {[
          { name: "required", label: "Required quantity", value: existing?.required_quantity },
          { name: "offered", label: "Confirmed offer quantity" },
          { name: "assigned", label: "Quantity to assign" },
        ].map(({ name, label, value }) => (
          <label key={name} className="grid gap-1">
            {label}
            <input name={name} type="number" min="0.001" step="0.001" required defaultValue={value}
              readOnly={value !== undefined} className={inputStyle} />
          </label>
        ))}
        <label className="grid gap-1">
          Common unit (e.g., liters)
          <input name="unit" required maxLength={30} defaultValue={existing?.unit} readOnly={Boolean(existing)} className={inputStyle} />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" required className="mt-1" />
          I confirmed that all three quantities use the same unit, including any package conversion.
        </label>
        <button className="w-fit rounded border border-teal-600 px-3 py-2 text-teal-200" type="submit">
          {pending ? "Saving…" : "Assign resource"}
        </button>
        {error && <p role="alert" className="text-rose-300">{error}</p>}
      </fieldset>
    </form>
  );
}
