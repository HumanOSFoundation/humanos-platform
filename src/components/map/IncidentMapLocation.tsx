"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getSignalsClient } from "@/lib/humanitarian-signals";

export default function IncidentMapLocation({ id }: { id: string }) {
  const [coordinates, setCoordinates] = useState({ latitude: "", longitude: "" });
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    const db = getSignalsClient();
    if (!db) return;
    const controller = new AbortController();
    void db.rpc("humanos_incident_location", { p_incident_id: id }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error) {
        setStatus("Could not load map coordinates. Reload to try again.");
        return;
      }
      if (data?.[0]) setCoordinates({ latitude: String(data[0].latitude), longitude: String(data[0].longitude) });
      setReady(true);
    });
    return () => controller.abort();
  }, [id]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const db = getSignalsClient();
    if (!db || pending || !ready) return;
    setPending(true);
    setStatus("");
    try {
      const { error } = await db.rpc("humanos_incident_location", {
        p_incident_id: id, p_latitude: Number(coordinates.latitude), p_longitude: Number(coordinates.longitude),
      });
      setStatus(error ? "Could not save map coordinates." : "Map coordinates saved.");
    } catch {
      setStatus("Could not save map coordinates.");
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="mb-4 rounded-xl border border-[#203b50] bg-[#091d2c] p-4">
      <summary className="cursor-pointer font-semibold">Incident map location</summary>
      <form onSubmit={save} className="mt-3 grid gap-3">
        <p className="text-sm text-slate-300">Use confirmed coordinates for the affected area.</p>
        <fieldset disabled={!ready || pending} className="flex flex-wrap items-end gap-3">
          {(["latitude", "longitude"] as const).map((field) => {
            const max = field === "latitude" ? 90 : 180;
            return <label key={field} className="grid gap-1 capitalize">
              {field}
              <input type="number" required min={-max} max={max} step="any"
                className="rounded border border-[#315469] bg-[#0a2031] p-2" value={coordinates[field]}
                onChange={(event) => setCoordinates((previous) => ({ ...previous, [field]: event.target.value }))} />
            </label>;
          })}
          <button className="rounded border border-teal-600 px-3 py-2 text-sm text-teal-200" type="submit">Save map location</button>
        </fieldset>
        {status && <p role="status" className="text-sm">{status}</p>}
      </form>
    </details>
  );
}
