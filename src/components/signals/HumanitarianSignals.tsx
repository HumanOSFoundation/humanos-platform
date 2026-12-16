"use client";
import { OperationsBoard, Inventory, Balance, useOperations } from "./OperationsBoard";

import SignalMedia from "./SignalMedia";
import PrioritySuggestion from "./PrioritySuggestion";
import { createPortal } from "react-dom";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  advanceSignal,
  getSignalsClient,
  incidentPath,
  incidentStageNames,
  readSignals,
  readSignalMedia,
  type SignalMediaFile,
  readFullSubmission,
  refreshInterval,
  signalLocation,
  signalTitle,
  signalAction,
  type Signal,
  type MapIncident,
  type IncidentProgress,
  type AiPriority,
  type FullSubmission,
  type SubmissionValue,
  type SignalsClient,
} from "@/lib/humanitarian-signals";

const HumanitarianMap = dynamic(() => import("@/components/map/HumanitarianMap"), { ssr: false });

const buttonStyle = "rounded-md border border-[#315469] px-3 py-2 text-sm disabled:opacity-40";

export default function HumanitarianSignals({ resources = false, prioritiesTarget }: { resources?: boolean; prioritiesTarget?: HTMLDivElement | null }) {
  const [db, setDb] = useState<SignalsClient>();
  const [userId, setUserId] = useState<string | null>();
  const configError = !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  useEffect(() => {
    const client = getSignalsClient();
    if (!client) return;
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "SIGNED_OUT") {
        setDb(client);
        setUserId(session?.user.id ?? null);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  return (
    <section aria-label={resources ? "Resources" : "Humanitarian Signals"} className="mt-[18px] rounded-xl border border-[#203b50] bg-[#0d2639] p-[18px] text-slate-50">
      <h2 className="mb-4 text-lg font-semibold">{resources ? "Registered Offers" : prioritiesTarget ? "Operations overview" : "Signals and incident follow-up"}</h2>
      {configError && <p role="alert">Supabase is unavailable. Check the app configuration.</p>}
      {!configError && (!db || userId === undefined) && <p role="status">Checking session…</p>}
      {db && userId === null && <OperatorSignIn db={db} />}
      {prioritiesTarget && !userId && createPortal(
        <OperationalPriorities message={configError ? "Signals unavailable." : userId === null ? "Sign in to see operational priorities." : "Checking session…"} />,
        prioritiesTarget,
      )}
      {db && userId && <SignalInbox key={userId} db={db} resources={resources} prioritiesTarget={prioritiesTarget} />}
    </section>
  );
}

function OperatorSignIn({ db }: { db: SignalsClient }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const credentials = new FormData(form);
    setPending(true);
    setError("");
    try {
      const { error } = await db.auth.signInWithPassword({
        email: String(credentials.get("email")),
        password: String(credentials.get("password")),
      });
      if (error) throw error;
    } catch {
      setError("Sign-in failed. Check your credentials and try again.");
    } finally {
      form.reset();
      setPending(false);
    }
  }

  return (
    <form onSubmit={signIn} className="grid max-w-sm gap-3">
      <p className="text-sm text-slate-300">Sign in with your HumanOS operator account.</p>
      <label className="grid gap-1 text-sm">
        Email
        <input name="email" type="email" autoComplete="username" required className={buttonStyle} />
      </label>
      <label className="grid gap-1 text-sm">
        Password
        <input name="password" type="password" autoComplete="current-password" required className={buttonStyle} />
      </label>
      <button type="submit" disabled={pending} className={buttonStyle}>Sign in</button>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </form>
  );
}

function SignalInbox({ db, resources, prioritiesTarget }: { db: SignalsClient; resources: boolean; prioritiesTarget?: HTMLDivElement | null }) {
  const router = useRouter();
  const detailsRef = useRef<HTMLElement>(null);
  const showDashboard = Boolean(prioritiesTarget);
  const [filter, setFilter] = useState<"all" | "review" | "resources">("all");
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const operations = useOperations(db,showDashboard||resources,refresh);
  const [result, setResult] = useState<{ page: number; rows: Signal[]; hasNext: boolean }>();
  const [selectedReference, setSelectedReference] = useState<string>();
  const [submissionReference, setSubmissionReference] = useState<string>();
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (pending) return;

    const controller = new AbortController();
    let inFlight = false;
    async function load() {
      if (inFlight) return;
      inFlight = true;
      try {
        const next = await readSignals(db, page, controller.signal, resources, showDashboard);
        if (controller.signal.aborted) return;

        setLoadError("");
        if (!next.rows.length && page > 0) {
          setPage(page - 1);
          return;
        }
        setResult({ page, ...next });
      } catch (error) {
        if (controller.signal.aborted) return;

        const code = (error as { code?: string }).code;
        if (code === "42501" || code === "PGRST301") {
          setResult(undefined);
          setSubmissionReference(undefined);
        }
        setLoadError(code === "42501" ? "Your account does not have access to the inbox." : "Could not load signals.");
      } finally {
        inFlight = false;
      }
    }

    void load();
    const interval = window.setInterval(load, refreshInterval);
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", load);
    };
  }, [db, page, pending, refresh, resources, showDashboard]);

  const [mapIncidents, setMapIncidents] = useState<MapIncident[]>();
  const [aiPriorities, setAiPriorities] = useState<AiPriority[]>();
  const [incidentProgress, setIncidentProgress] = useState<IncidentProgress[]>();
  const [progressError, setProgressError] = useState(false);
  const [mapError, setMapError] = useState("");
  const [prioritiesError, setPrioritiesError] = useState("");

  useEffect(() => {
    if (!showDashboard) return;
    const controller = new AbortController();
    let loading = false;
    async function loadDashboard() {
      if (loading) return;
      loading = true;
      const [map, priorities, progress] = await Promise.allSettled([
        db.rpc("humanos_list_map_incidents", {}).abortSignal(controller.signal),
        db.rpc("humanos_list_ai_priorities", {}).abortSignal(controller.signal),
        db.rpc("humanos_list_incident_progress", {}).abortSignal(controller.signal),
      ]);
      loading = false;
      if (controller.signal.aborted) return;
      if (progress.status === "fulfilled" && !progress.value.error) {
        setIncidentProgress(progress.value.data ?? []);
        setProgressError(false);
      } else {
        setIncidentProgress(undefined);
        setProgressError(true);
      }
      if (map.status === "fulfilled" && !map.value.error) {
        setMapIncidents(map.value.data ?? []);
        setMapError("");
      } else {
        setMapIncidents(undefined);
        setMapError("Could not load verified incidents.");
      }
      if (priorities.status === "fulfilled" && !priorities.value.error) {
        setAiPriorities(priorities.value.data ?? []);
        setPrioritiesError("");
      } else {
        setAiPriorities(undefined);
        setPrioritiesError("Could not load saved AI suggestions.");
      }
    }
    void loadDashboard();
    const interval = window.setInterval(loadDashboard, refreshInterval);
    window.addEventListener("focus", loadDashboard);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", loadDashboard);
    };
  }, [db, refresh, showDashboard]);

  const current = result?.page === page ? result : undefined;
  const rows = current?.rows ?? [];
  const [media, setMedia] = useState<Map<string, SignalMediaFile[]> | null>();
  useEffect(() => {
    if (!current) return;
    const controller = new AbortController();
    const signal = controller.signal;
    readSignalMedia(db, current.rows, signal).then(
      files => { if (!signal.aborted) setMedia(files); },
      () => { if (!signal.aborted) setMedia(null); },
    );
    return () => controller.abort();
  }, [current, db]);
  const needsReview = (row: Signal) => row.status === "New" || row.status === "Under Review";
  const groups = {
    all: rows,
    review: rows.filter(needsReview),
    resources: rows.filter((row) => row.resource_reference),
  };
  const visible = groups[filter];
  const selected = visible.find((row) => row.reference === selectedReference) ?? visible[0];
  const action = !resources && selected && signalAction(selected);

  function selectSignal(reference: string) {
    if (selected?.reference !== reference) setSubmissionReference(undefined);
    setSelectedReference(reference);
    setActionError("");
  }

  function changePage(nextPage: number) {
    setLoadError("");
    setActionError("");
    setSelectedReference(undefined);
    setSubmissionReference(undefined);
    setPage(nextPage);
  }

  async function advance(row: Signal) {
    setPending(true);
    setActionError("");
    try {
      const updated = await advanceSignal(db, row);
      setResult((previous) => previous && {
        ...previous,
        rows: previous.rows.map((item) => item.reference === updated.reference ? updated : item),
      });
      if (updated.incident_id) router.push(incidentPath(updated.incident_id));
    } catch {
      setActionError("Could not update the signal. Its current status will be reloaded.");
    } finally {
      setPending(false);
      setRefresh((value) => value + 1);
    }
  }

  async function archive(row: Signal) {
    if (!window.confirm(`Archive ${row.reference}? It will be removed from the active inbox.`)) return;
    setPending(true);
    setActionError("");
    try {
      const { error } = await db.rpc("humanos_archive_unverified_signal", { p_reference: row.reference });
      if (error) throw error;
      setResult((old) => old && { ...old, rows: old.rows.filter((item) => item.reference !== row.reference) });
      setSubmissionReference(undefined);
      setSelectedReference(undefined);
    } catch {
      setActionError("Could not archive this signal. Check its current review status and try again.");
    } finally {
      setPending(false);
      setRefresh((value) => value + 1);
    }
  }

  async function signOut() {
    setActionError("");
    try {
      const { error } = await db.auth.signOut({ scope: "local" });
      if (error) throw error;
    } catch {
      setActionError("Could not sign out. Try again.");
    }
  }

  return (
    <>
      {showDashboard && <OperationsBoard db={db} data={operations}/>}
      {prioritiesTarget && createPortal(
        <OperationalPriorities
          suggestions={aiPriorities}
          visibleReferences={rows.map((row) => row.reference)}
          message={prioritiesError || (!aiPriorities ? "Loading AI suggestions…" : undefined)}
          pending={pending}
          onSelect={(reference) => {
            setFilter("all");
            selectSignal(reference);
            detailsRef.current?.focus();
          }}
        />,
        prioritiesTarget,
      )}
      {showDashboard && (
        mapIncidents ? <HumanitarianMap incidents={mapIncidents} /> :
          <p className="mb-4 text-sm text-slate-300" role="status">{mapError || "Loading verified incidents…"}</p>
      )}
      {showDashboard && (
        <section aria-label="Incident progress" className="mb-5 space-y-3">
          <h3 className="text-lg font-semibold">Incident progress</h3>
          {progressError && <p role="alert" className="text-sm text-rose-300">Could not load incident progress.</p>}
          {!incidentProgress && !progressError && <p role="status" className="text-sm">Loading incident progress…</p>}
          {incidentProgress?.length === 0 && <p className="text-sm text-slate-300">No verified incidents yet.</p>}
          <div className="grid gap-3 lg:grid-cols-2">
            {incidentProgress?.map((incident) => (
              <article key={incident.incident_id} className="space-y-3 rounded-xl border border-[#315469] bg-[#091d2c] p-4">
                <p className="text-xs text-teal-200">{incidentStageNames[incident.completed_stages] ?? "Workflow completed"} · {incident.completed_stages}/{incidentStageNames.length} steps</p>
                <h4 className="font-semibold">
                  <Link href={incidentPath(incident.incident_id)} className="text-teal-200 underline">{incident.title || incident.reference}</Link>
                </h4>
                <p className="text-xs text-slate-400">{[incident.reference, incident.location_text].filter(Boolean).join(" · ")}</p>
                {incident.required_quantity !== null && !incident.unit ? <p>Multiple products or units · See Resources for individual quantities.</p> : incident.required_quantity === null ? (
                  <p className="text-sm text-slate-300">Required quantity has not been confirmed.</p>
                ) : (
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    {[
                      ["Required", incident.required_quantity],
                      ["Assigned", incident.assigned_quantity],
                      ["Planned", incident.planned_quantity],
                      ["In transit", incident.in_transit_quantity],
                      ["Delivered", incident.delivered_quantity],
                      ["Remaining to assign", Number((incident.required_quantity - incident.assigned_quantity).toFixed(3))],
                    ].map(([label, value]) => (
                      <div key={label} className="flex flex-col">
                        <dt className="text-xs text-slate-400">{label}</dt>
                        <dd>{value} {incident.unit}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <button type="button" className={buttonStyle} onClick={() => setRefresh((value) => value + 1)} disabled={pending}>Refresh</button>
        <button type="button" className={buttonStyle} onClick={() => void signOut()} disabled={pending}>Sign out</button>
      </div>
      {loadError && <p role="alert" className="mb-3 text-sm text-rose-300">{loadError}</p>}
      {actionError && <p role="alert" className="mb-3 text-sm text-rose-300">{actionError}</p>}
      {!current && !loadError && <p role="status">{resources ? "Loading resources…" : "Loading signals…"}</p>}
      {current?.rows.length === 0 && <p role="status">{resources ? "No offers registered as resources." : showDashboard ? "No open signals in the operations inbox." : "No humanitarian signals received."}</p>}
      {prioritiesTarget && current && !loadError && (
        <div className="mb-4">
          <p className="mb-2 text-xs text-slate-400">Signals on this page</p>
          <div className="flex flex-wrap gap-2" aria-label="Filter signals">
            {([["all", "Open signals"], ["review", "Needs review"], ["resources", "Unassigned registered offers"]] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={filter === value}
                className={`${buttonStyle} aria-pressed:border-teal-300 aria-pressed:text-teal-200`}
                onClick={() => { setFilter(value); setSubmissionReference(undefined); }}>
                {label} · {groups[value].length}
              </button>
            ))}
          </div>
          {filter !== "all" && !visible.length && <p className="mt-3 text-sm text-slate-300">No matching signals on this page.</p>}
        </div>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <ul className="grid gap-2">
          {visible.map((row) => (
            <li key={row.reference}>
              <button
                type="button"
                aria-pressed={selected?.reference === row.reference}
                disabled={pending}
                onClick={() => selectSignal(row.reference)}
                className="grid w-full gap-1 break-words rounded-lg border border-[#203b50] bg-[#0a2031] p-3 text-left aria-pressed:border-teal-300 aria-pressed:bg-[#0f2d42]"
              >
                <span className="flex flex-wrap gap-x-2 text-sm">
                  <span className={row.kind === "Need" ? "font-bold text-amber-300" : "font-bold text-teal-300"}>{row.kind}</span>
                  <strong>{signalTitle(row)}</strong>
                  {resources && <Balance stock={operations?.inventory[row.reference]}/>} 
                  <span className="text-slate-300">{row.resource_reference ? "Added to Resources" : row.status}</span>
                </span>
                {!!media?.get(row.reference)?.length && (
                  <span className="block text-xs font-semibold text-teal-300">
                    Photos &amp; videos ({media.get(row.reference)?.length})
                  </span>
                )}
                {row.description && <span className="line-clamp-2 text-sm text-slate-300">{row.description}</span>}
                <span className="text-xs text-slate-400">{[row.reference, signalLocation(row)].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
        {selected && (
          <aside ref={detailsRef} tabIndex={-1} className="min-w-0 break-words rounded-lg border border-[#203b50] bg-[#091d2c] p-4">
            <h3 className="text-lg font-semibold">{signalTitle(selected)}</h3>
            {resources && <Inventory stock={operations?.inventory[selected.reference]}/>}
            <SignalMedia key={`media:${selected.reference}`} db={db} files={media === null ? null : media?.get(selected.reference)} />
            {selected.description && <p className="my-3 whitespace-pre-wrap text-sm text-slate-300">{selected.description}</p>}
            <dl className="my-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm text-slate-300">
              <dt>Reference</dt><dd>{selected.reference}</dd>
              <dt>Form</dt><dd>{selected.kind === "Need" ? "I Need Help" : "I Can Help"}</dd>
              <dt>Source</dt><dd>{selected.intake_source || "—"}</dd>
              <dt>Help type</dt><dd>{selected.help_type || "—"}</dd>
              <dt>Location</dt><dd>{signalLocation(selected) || "—"}</dd>
              <dt>Submitted</dt><dd>{selected.submitted_at ? new Date(selected.submitted_at).toLocaleString() : "—"}</dd>
              <dt>Priority</dt><dd>{selected.priority || "—"}</dd>
              <dt>Registry status</dt><dd>{selected.registry_status || "—"}</dd>
              <dt>Operational status</dt><dd>{selected.intake_status || "—"}</dd>
              <dt>Intake verification</dt><dd>{selected.verification_status || "—"}</dd>
              {Object.entries(selected.registered_details).map(([label, value]) => (
                <div key={label} className="contents">
                  <dt>{label}</dt>
                  <dd className="whitespace-pre-wrap">{Array.isArray(value) ? value.join(", ") : value}</dd>
                </div>
              ))}
              <dt>Review status</dt><dd>{selected.status}</dd>
            </dl>
            {!resources && selected.kind === "Need" && selected.status !== "Converted to Incident" && (
              <PrioritySuggestion key={`priority:${selected.reference}`} db={db} reference={selected.reference} onSuggested={() => setRefresh((value) => value + 1)} />
            )}
            {action && <button type="button" className="rounded-md bg-teal-300 px-3 py-2 text-sm font-semibold text-[#06202b] disabled:opacity-50" disabled={pending} onClick={() => void advance(selected)}>{pending ? "Saving…" : action.label}</button>}
            {!resources && needsReview(selected) && (
              <button type="button" className="ml-2 rounded-md border border-rose-300/40 px-3 py-2 text-sm text-rose-200 disabled:opacity-50"
                disabled={pending} onClick={() => void archive(selected)}>
                Archive unverified signal
              </button>
            )}
            {selected.resource_reference && !resources && (
              <Link className="text-sm text-teal-300 underline" href="/resources">
                Open Resources · {selected.resource_reference}
              </Link>
            )}
            {selected.incident_id && <Link className="text-sm text-teal-300 underline" href={incidentPath(selected.incident_id)}>Open incident {selected.incident_id}</Link>}
            <div className="mt-3">
              <button
                type="button"
                className={buttonStyle}
                aria-expanded={submissionReference === selected.reference}
                onClick={() => setSubmissionReference((open) => open === selected.reference ? undefined : selected.reference)}
              >
                {submissionReference === selected.reference ? "Hide Full Submission" : "View Full Submission"}
              </button>
              {submissionReference === selected.reference && (
                <SubmissionDetails key={selected.reference} db={db} reference={selected.reference} />
              )}
            </div>
          </aside>
        )}
      </div>
      {(page > 0 || current?.hasNext) && (
        <nav aria-label="Signal pages" className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className={buttonStyle} disabled={page === 0 || pending} onClick={() => changePage(page - 1)}>Previous</button>
          <span className="text-sm" aria-live="polite">Page {page + 1}</span>
          <button type="button" className={buttonStyle} disabled={!current?.hasNext || pending} onClick={() => changePage(page + 1)}>Next</button>
        </nav>
      )}
    </>
  );
}

function formatSubmissionValue(value: SubmissionValue) {
  if (value === null || value === "" || (Array.isArray(value) && !value.length)) return "Not recorded";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return Array.isArray(value) ? value.join(", ") : String(value);
}

function SubmissionDetails({ db, reference }: { db: SignalsClient; reference: string }) {
  const [submission, setSubmission] = useState<FullSubmission>();
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const detail = await readFullSubmission(db, reference, controller.signal);
        if (!controller.signal.aborted) setSubmission(detail);
      } catch (error) {
        if (controller.signal.aborted) return;
        const code = (error as { code?: string }).code;
        setErrorMessage(code === "42501"
          ? "Your account does not have access to this submission."
          : "Could not load the full submission. Close and reopen it to retry.");
      }
    }

    void load();
    return () => controller.abort();
  }, [db, reference]);

  if (errorMessage) return <p role="alert" className="mt-3 text-sm text-rose-300">{errorMessage}</p>;
  if (!submission) return <p role="status" className="mt-3 text-sm">Loading full submission…</p>;

  return (
    <div aria-label="Full submission" role="region" className="mt-4 space-y-4 border-t border-[#315469] pt-4">
      {submission.sections.map((section) => (
        <section key={section.title}>
          <h4 className="font-semibold">{section.title}</h4>
          <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm text-slate-300">
            {section.fields.map(({ label, value }) => (
              <div key={label} className="contents">
                <dt>{label}</dt>
                <dd className="whitespace-pre-wrap">{formatSubmissionValue(value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

function OperationalPriorities({ suggestions = [], visibleReferences = [], message, pending, onSelect }: {
  suggestions?: AiPriority[];
  visibleReferences?: string[];
  message?: string;
  pending?: boolean;
  onSelect?: (reference: string) => void;
}) {
  return (
    <section aria-label="Operational priorities" className="break-words text-slate-100">
      <h2 className="text-xs tracking-widest text-slate-400">OPERATIONAL PRIORITIES</h2>
      {message && <p className="mt-3 text-sm text-slate-300" role="status">{message}</p>}
      {!message && !suggestions.length && <p className="mt-3 text-sm text-slate-300">No saved AI suggestions. Open a request and select AI priority suggestion.</p>}
      {suggestions.map((item) => (
        <article key={item.reference} className="mt-3 space-y-2 rounded-xl border border-[#203b50] bg-[#0d2639] p-4">
          <p className="text-xs font-bold text-amber-300">{item.priority.replaceAll("_", " ")} · AI SUGGESTION</p>
          <h3 className="font-semibold">{item.title || item.reference}</h3>
          <p className="text-xs text-slate-400">{[item.reference, item.location_text].filter(Boolean).join(" · ")}</p>
          <p className="text-sm text-slate-300">{item.reason}</p>
          <p className="text-sm text-slate-300"><strong>To verify</strong> {item.verify}</p>
          {item.incident_id ? <Link href={incidentPath(item.incident_id)} className="text-sm text-teal-300 underline">Open incident</Link> :
            visibleReferences.includes(item.reference) && (
              <button type="button" disabled={pending} className="text-sm text-teal-300 underline" onClick={() => onSelect?.(item.reference)}>
                Open request
              </button>
            )}
        </article>
      ))}
    </section>
  );
}
