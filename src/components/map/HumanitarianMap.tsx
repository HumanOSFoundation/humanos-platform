"use client";

import Link from "next/link";
import { useEffect } from "react";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";
import { incidentPath, type MapIncident } from "@/lib/humanitarian-signals";
import "leaflet/dist/leaflet.css";

type LocatedIncident = MapIncident & { latitude: number; longitude: number };

function FitIncidents({ incidents }: { incidents: LocatedIncident[] }) {
  const map = useMap();
  useEffect(() => {
    if (incidents.length) map.fitBounds(incidents.map((item) => [item.latitude, item.longitude]), {
      padding: [32, 32],
      maxZoom: 12,
    });
  }, [incidents, map]);
  return null;
}

export default function HumanitarianMap({ incidents }: { incidents: MapIncident[] }) {
  const located = incidents.filter((item): item is LocatedIncident => item.latitude !== null && item.longitude !== null);

  return (
    <section aria-label="Verified incident map" className="mb-4 space-y-2">
      <h3 className="text-lg font-semibold">Verified incident map</h3>
      <p className="text-sm text-slate-300">{located.length} mapped · {incidents.length - located.length} awaiting confirmed coordinates</p>
      <MapContainer center={[17, -70]} zoom={3} minZoom={2} scrollWheelZoom={false}
        className="h-[360px] w-full rounded-xl">
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19}
          referrerPolicy="strict-origin-when-cross-origin" />
        <FitIncidents incidents={located} />
        {located.map((item) => (
          <CircleMarker key={item.incident_id} center={[item.latitude, item.longitude]} radius={8}
            pathOptions={{ color: "#073c37", fillColor: "#2dd4bf", fillOpacity: 1 }}>
            <Popup>
              <strong>{item.title || item.reference}</strong>
              <div>{item.location_text}</div>
              <Link href={incidentPath(item.incident_id)}>Open incident {item.reference}</Link>
            </Popup>
          </CircleMarker>
        ))}
      </MapContainer>
      {incidents.some((item) => item.latitude === null || item.longitude === null) && (
        <details className="text-sm text-slate-300">
          <summary className="cursor-pointer">Incidents awaiting map coordinates</summary>
          <ul className="mt-2 grid gap-1">
            {incidents.filter((item) => item.latitude === null || item.longitude === null).map((item) => (
              <li key={item.incident_id}><Link className="text-teal-300 underline" href={incidentPath(item.incident_id)}>{item.title || item.reference} · {item.reference}</Link></li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
