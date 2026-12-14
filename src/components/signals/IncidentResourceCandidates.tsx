"use client";

import { useEffect, useState } from "react";
import { getSignalsClient, signalLocation, signalTitle, type Signal } from "@/lib/humanitarian-signals";

export default function IncidentResourceCandidates({ incidentId, searchOnOpen = false }: { incidentId: string; searchOnOpen?: boolean }) {
  const [result, setResult] = useState<{ rows: Signal[] } | { error: string }>();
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
      <p className="text-sm text-slate-300">Search registered offers in the same country by the linked request’s category. Confirm supply, quantity and delivery before assigning.</p>
      <button type="button" className="rounded-lg border border-teal-600 px-3 py-2 text-sm text-teal-200 disabled:opacity-50"
        disabled={Boolean(search && !result)} onClick={() => { setResult(undefined); setSearch(search + 1); }}>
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
              {offer.description && <p className="whitespace-pre-wrap break-words text-slate-200">{offer.description}</p>}
            </li>
          ))}
        </ul> : <p role="status" className="text-sm text-slate-300">No matching registered offers found.</p>
      )}
    </section>
  );
}
