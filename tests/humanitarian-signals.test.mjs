import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import {
  advanceSignal,
  incidentPath,
  readIncidentSignal,
  readFullSubmission,
  readSignals,
  signalAction,
  signalLocation,
  signalTitle,
  workflow,
} from "../src/lib/humanitarian-signals.ts";

function example(reference, kind) {
  return {
    reference,
    kind,
    help_type: kind === "Need" ? "Drinking water" : "Transport",
    title: null,
    description: "Fictional record",
    city: "Example City",
    region: null,
    country: "Example Country",
    location_text: null,
    priority: null,
    intake_source: "WEBSITE",
    registry_status: "RECEIVED",
    intake_status: "Registered",
    verification_status: "Pending",
    submitted_at: "2026-12-10T11:00:00Z",
    status: "New",
    incident_id: null,
    resource_reference: null,
    registered_details: {},
  };
}

function mockClient(handle) {
  return createClient("https://example.supabase.co", "mock-publishable-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (url, init) => {
        const rpc = new URL(url).pathname.split("/").at(-1);
        assert.equal(init.method, "POST");
        return Response.json(await handle(rpc, JSON.parse(init.body)));
      },
    },
  });
}

test("loads Need and Offer examples, pages them and reads a newly submitted reference", async () => {
  const rows = Array.from({ length: 12 }, (_, index) =>
    example(`DEMO-${index}`, index % 2 === 0 ? "Need" : "Offer"),
  );
  const db = mockClient((rpc, args) => {
    assert.equal(rpc, "humanos_list_signals");
    assert.equal(args.p_limit, 11);
    return rows.slice(args.p_offset, args.p_offset + args.p_limit);
  });
  const signal = new AbortController().signal;
  const first = await readSignals(db, 0, signal);
  const second = await readSignals(db, 1, signal);
  assert.equal(first.rows.length, 10);
  assert.equal(first.hasNext, true);
  assert.equal(second.rows.length, 2);
  assert.equal(second.hasNext, false);
  assert.equal(new Set([...first.rows, ...second.rows].map((row) => row.reference)).size, 12);
  assert.deepEqual(first.rows.slice(0, 2).map(signalTitle), ["Drinking water", "Transport"]);
  assert.equal(signalLocation(first.rows[0]), "Example City, Example Country");

  rows.unshift(example("DEMO-NEW", "Offer"));
  const refreshed = await readSignals(db, 0, signal);
  assert.equal(refreshed.rows[0].reference, "DEMO-NEW");
});

test("uses the saved transition state and the incident ID returned by Supabase", async () => {
  let current = example("DEMO-NEED-1", "Need");
  const db = mockClient((rpc, args) => {
    if (rpc === "humanos_get_incident_signal") {
      assert.equal(args.p_incident_id, current.incident_id);
      return current;
    }
    assert.equal(rpc, "humanos_advance_signal");
    assert.equal(args.p_reference, current.reference);
    assert.equal(args.p_expected_status, current.status);
    assert.equal(args.p_next_status, workflow[current.status].next);
    current = { ...current, status: args.p_next_status };
    if (current.status === "Converted to Incident") current.incident_id = "INC-DEMO-1";
    return current;
  });
  const reviewed = await advanceSignal(db, current);
  assert.equal(reviewed.status, "Under Review");
  const verified = await advanceSignal(db, reviewed);
  assert.equal(verified.status, "Verified");
  const converted = await advanceSignal(db, verified);
  assert.equal(converted.status, "Converted to Incident");
  assert.equal(incidentPath(converted.incident_id), "/incidents/INC-DEMO-1?source=signals");
  assert.deepEqual(await readIncidentSignal(db, converted.incident_id, new AbortController().signal), converted);
});

test("offers share review actions and register in Resources after verification", async () => {
  const offer = example("HOS-C-DEMO", "Offer");
  assert.equal(signalAction(offer).label, "Start Review");
  assert.equal(signalAction({ ...offer, status: "Under Review" }).label, "Verify Signal");
  const verified = { ...offer, status: "Verified" };
  assert.equal(signalAction(verified).label, "Add to Resources");
  assert.equal(signalAction({ ...verified, kind: "Need" }).label, "Convert to Incident");

  const registered = { ...verified, resource_reference: offer.reference };
  const db = mockClient((rpc, args) => {
    if (rpc === "humanos_add_offer_to_resources") {
      assert.deepEqual(args, { p_reference: offer.reference });
      return registered;
    }
    assert.equal(rpc, "humanos_list_registered_resources");
    return [registered];
  });
  assert.deepEqual(await advanceSignal(db, verified), registered);
  assert.equal(signalAction(registered), null);
  const listed = await readSignals(db, 0, new AbortController().signal, true);
  assert.deepEqual(listed.rows, [registered]);
});

test("requests the full submission independently by reference", async () => {
  const reference = "HOS-C-DEMO";
  const detail = {
    reference,
    kind: "Offer",
    sections: [{ title: "Contact", fields: [
      { label: "Email", value: "test@example.com" },
      { label: "Phone", value: "+12025550101" },
    ] }],
  };
  const calls = [];
  const db = mockClient((rpc, args) => {
    calls.push(rpc);
    if (rpc === "humanos_list_registered_resources") return [example(reference, "Offer")];
    assert.equal(rpc, "humanos_get_full_submission");
    assert.deepEqual(args, { p_reference: reference });
    return detail;
  });
  const abort = new AbortController();
  await readSignals(db, 0, abort.signal, true);
  assert.deepEqual(calls, ["humanos_list_registered_resources"]);
  assert.deepEqual(await readFullSubmission(db, reference, abort.signal), detail);
  assert.deepEqual(calls, ["humanos_list_registered_resources", "humanos_get_full_submission"]);
});
