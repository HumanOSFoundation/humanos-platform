import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type IncidentEvent = {at:string|null; actor:string|null; title:string; details:Record<string,string|number>};

export type SignalStatus = "New" | "Under Review" | "Verified" | "Converted to Incident";

export type Signal = {
  reference: string;
  kind: "Need" | "Offer";
  help_type: string | null;
  title: string | null;
  description: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  location_text: string | null;
  priority: string | null;
  intake_source: string | null;
  registry_status: string | null;
  intake_status: string | null;
  verification_status: string | null;
  submitted_at: string | null;
  status: SignalStatus;
  incident_id: string | null;
  resource_reference: string | null;
  registered_details: Record<string, string | string[]>;
};

export type SubmissionValue = string | number | boolean | null | (string | number | boolean)[];

export type FullSubmission = {
  reference: string;
  kind: Signal["kind"];
  sections: {
    title: string;
    fields: { label: string; value: SubmissionValue }[];
  }[];
};

export const pageSize = 10;
export const refreshInterval = 30_000;

export const workflow = {
  New: { label: "Start Review", next: "Under Review" },
  "Under Review": { label: "Verify Signal", next: "Verified" },
  Verified: { label: "Convert to Incident", next: "Converted to Incident" },
  "Converted to Incident": null,
} as const;

const addResourceAction = { label: "Add to Resources", next: "resource" } as const;

export function signalAction(row: Signal) {
  if (row.kind === "Offer" && row.status === "Verified") {
    return row.resource_reference ? null : addResourceAction;
  }
  return workflow[row.status];
}

export type IncidentStageCompletion = { stage_index: number; completed_at: string };

export type IncidentAssignment = {
  resource_reference: string;
  required_quantity: number;
  offered_quantity: number;
  assigned_quantity: number;
  unit: string;
};

export type MapIncident = {
  incident_id: string; reference: string; title: string | null; location_text: string | null;
  latitude: number | null; longitude: number | null;
};

export type AiPriority = {
  reference: string; title: string | null; location_text: string | null;
  priority: string; reason: string; verify: string; incident_id: string | null;
};

export type IncidentDispatchPlan = {
  plan_notes?: {text:string;at:string;by:string}[];
  resource_reference: string; origin: string; destination: string; planned_date: string; planned_at: string;
};

export const incidentStageNames = [
  "Signal Received", "Signal Verified", "Incident Created", "Initial Assessment", "Needs Assessment",
  "Resource Allocation", "Organizations Assigned", "Logistics Activated", "Field Deployment", "Monitoring", "Closure",
] as const;

export type DispatchReport = {
  report_id: number; resource_reference: string; kind: "dispatch" | "receipt";
  details: Record<string,string>; recorded_at: string; occurred_at: string;
  confirmed: boolean; quantity: number;
};

export type DispatchStatus = "Planned" | "In Transit" | "Delivered";
export type IncidentProgress = {
  incident_id: string; reference: string; title: string | null; location_text: string | null;
  completed_stages: number; unit: string | null; required_quantity: number | null;
  assigned_quantity: number; planned_quantity: number; in_transit_quantity: number; delivered_quantity: number;
};

export type CatalogOffer=Signal & {category:string|null;products:string|null;original:number|null;stock_unit:string|null;available:number|null;suggested:boolean;required:number|null};
export type ReviewData={step:number;blocker:string|null;total:number;planned:number;moved:number;delivered:number;confirmed:number;history:{step:number;recorded:string;verified:string|null;detail:string|null;source:string|null;reason:string|null}[]};
export type IncidentFile=SignalMediaFile & {stage:number;note:string;at:string;operator:string};
export type AssignmentBalance={original:number;assigned:number;before:number|null;available:number;other:number;maximum:number};
export type ChangeEventRow={id:number;incident:string;ref:string;title:string|null;status:string;action:string;before:number;after:number;unit:string;actor:string;at:string;reason:string;proof:string|null;reported:number|null};
type SignalsDatabase = {
  public: {
    Tables: Record<never, never>;
    Views: Record<never, never>;
    Functions: {
      humanos_incident_timeline: {Args:{p_id:string}; Returns:IncidentEvent[]};
      humanos_assignment_balances: {Args:{p_id:string}; Returns:Record<string,AssignmentBalance>};
      humanos_assignment_changes: {
        Args:{p_id?:string;p_ref?:string;p_action?:string;p_version?:number;p_qty?:number;p_reason?:string;p_proof?:string;p_status?:string};
        Returns:ChangeEventRow[];
      };
      humanos_incident_files: {
        Args:{p_id:string;p_stage?:number;p_note?:string;p_mime?:string;p_size?:number};
        Returns:{path?:string;files?:IncidentFile[]};
      };
      humanos_operations_summary: {
        Args: Record<never,never>;
        Returns: import("@/components/signals/OperationsBoard").OperationsData;
      };
      humanos_transport: {
        Args:{p_incident:string;p_ref:string;p_action?:string;p_leg?:number;p_data?:Record<string,string>};
        Returns: import("@/components/signals/TransportRoute").Leg[];
      };
      humanos_signal_media: {
        Args: { p_references: string[] };
        Returns: SignalMediaFile[];
      };
      humanos_get_full_submission: {
        Args: { p_reference: string };
        Returns: FullSubmission[];
      };
      humanos_list_operations_inbox: {
        Args: { p_offset: number; p_limit: number };
        Returns: Signal[];
      };
      humanos_list_signals: {
        Args: { p_offset: number; p_limit: number };
        Returns: Signal[];
      };
      humanos_list_registered_resources: {
        Args: { p_offset: number; p_limit: number };
        Returns: Signal[];
      };
      humanos_add_offer_to_resources: {
        Args: { p_reference: string };
        Returns: Signal[];
      };
      humanos_advance_signal: {
        Args: { p_reference: string; p_expected_status: SignalStatus; p_next_status: SignalStatus };
        Returns: Signal[];
      };
      humanos_find_incident_resource_candidates: {
        Args: { p_incident_id: string };
        Returns: Signal[];
      };
      humanos_archive_unverified_signal: {
        Args: { p_reference: string };
        Returns: undefined;
      };
      humanos_incident_location: {
        Args: { p_incident_id: string; p_latitude?: number; p_longitude?: number };
        Returns: { latitude: number; longitude: number }[];
      };
      humanos_list_map_incidents: { Args: Record<never, never>; Returns: MapIncident[] };
      humanos_list_ai_priorities: { Args: Record<never, never>; Returns: AiPriority[] };
      humanos_list_incident_progress: { Args: Record<never, never>; Returns: IncidentProgress[] };
      humanos_dispatch_reports: {
        Args: { p_incident_id: string; p_reference?: string; p_kind?: DispatchReport["kind"]; p_details?: Record<string,string>; p_previous?: number };
        Returns: DispatchReport[];
      };
      humanos_list_dispatch_statuses: {
        Args: { p_incident_id: string };
        Returns: { resource_reference: string; status: DispatchStatus }[];
      };
      humanos_advance_dispatch_plan: {
        Args: { p_incident_id: string; p_resource_reference: string; p_expected_status: DispatchStatus };
        Returns: DispatchStatus;
      };
      humanos_dispatch_plans_with_notes: {
        Args: { p_incident_id: string; p_resource_reference?: string; p_origin?: string; p_destination?: string; p_planned_date?: string; p_note?: string; p_append?: boolean; p_expected_at?: string };
        Returns: IncidentDispatchPlan[];
      };
      humanos_incident_dispatch_plans: {
        Args: { p_incident_id: string; p_resource_reference?: string; p_origin?: string; p_destination?: string; p_planned_date?: string };
        Returns: IncidentDispatchPlan[];
      };
      humanos_incident_assignments: {
        Args: { p_incident_id: string; p_resource_reference?: string; p_required?: number; p_offered?: number; p_assigned?: number; p_unit?: string };
        Returns: IncidentAssignment[];
      };
      humanos_resource_catalog: { Args:{p_id:string};Returns:CatalogOffer[] };
      humanos_stage_review: { Args:{p_id:string;p_step?:number;p_detail?:string;p_source?:string};Returns:ReviewData };
      humanos_incident_workflow: {
        Args: { p_incident_id: string; p_complete_stage: number | null };
        Returns: IncidentStageCompletion[];
      };
      humanos_get_incident_signal: {
        Args: { p_incident_id: string };
        Returns: Signal[];
      };
    };
  };
};

export type SignalsClient = SupabaseClient<SignalsDatabase>;

let client: SignalsClient | undefined;

export function getSignalsClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return undefined;

  // Keep credentials in this document only. Never import sessions from a URL or another tab.
  client ??= createClient<SignalsDatabase>(url, key, {
    auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: true },
  });
  return client;
}

export async function readSignals(db: SignalsClient, page: number, signal: AbortSignal, resources = false, operationsInbox = false) {
  const rpc = resources ? "humanos_list_registered_resources" : operationsInbox ? "humanos_list_operations_inbox" : "humanos_list_signals";
  const { data, error } = await db.rpc(rpc, {
    p_offset: page * pageSize,
    p_limit: pageSize + 1,
  }).abortSignal(signal);
  if (error) throw error;

  const rows = data ?? [];
  return { rows: rows.slice(0, pageSize), hasNext: rows.length > pageSize };
}

export async function advanceSignal(db: SignalsClient, row: Signal) {
  const action = signalAction(row);
  if (!action) return row;

  const request = action.next === "resource"
    ? db.rpc("humanos_add_offer_to_resources", { p_reference: row.reference })
    : db.rpc("humanos_advance_signal", {
      p_reference: row.reference,
      p_expected_status: row.status,
      p_next_status: action.next,
    });
  const { data, error } = await request.single();
  if (error) throw error;

  return data;
}

export async function readFullSubmission(db: SignalsClient, reference: string, signal: AbortSignal) {
  const { data, error } = await db.rpc("humanos_get_full_submission", {
    p_reference: reference,
  }).abortSignal(signal).single();
  if (error) throw error;
  return data;
}

export async function readIncidentSignal(db: SignalsClient, incidentId: string, signal: AbortSignal) {
  const { data, error } = await db.rpc("humanos_get_incident_signal", {
    p_incident_id: incidentId,
  }).abortSignal(signal).single();
  if (error) throw error;
  return data;
}

export function signalLocation(signal: Signal) {
  const place = signal.location_text || [signal.city, signal.region].filter(Boolean).join(", ");
  return [...new Set([place, signal.country].filter(Boolean))].join(", ");
}

export function signalTitle(signal: Signal) {
  return signal.title || signal.help_type || (signal.kind === "Need" ? "Request for Help" : "Offer of Help");
}

export function incidentPath(incidentId: string) {
  return `/incidents/${encodeURIComponent(incidentId)}?source=signals`;
}

export type SignalMediaFile = {
  reference: string;
  bucket: "need-evidence" | "capability-evidence";
  object_path: string;
  mime: string;
  bytes: number;
};

export const mediaFormats = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/heic", "heic"],
  ["video/mp4", "mp4"], ["video/quicktime", "mov"],
]);

export async function readSignalMedia(db: SignalsClient, rows: Signal[], signal: AbortSignal) {
  const grouped = new Map<string, SignalMediaFile[]>(rows.map(row => [row.reference, []]));
  if (!rows.length) return grouped;
  const { data, error } = await db.rpc("humanos_signal_media", {
    p_references: Array.from(grouped.keys()),
  }).abortSignal(signal);
  if (error) throw error;
  for (const file of data ?? []) {
    const row = rows.find(item => item.reference === file.reference);
    if (!row || file.bucket !== (row.kind === "Need" ? "need-evidence" : "capability-evidence")) continue;
    if (!mediaFormats.has(file.mime) || !file.object_path || file.bytes <= 0 || file.bytes > 52428800) continue;
    grouped.get(file.reference)?.push(file);
  }
  return grouped;
}
