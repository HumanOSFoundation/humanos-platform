import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const needReference = "QA-SIGNALS-NEED-02";
const offerReference = "HOS-C-QA-SIGNALS-02";
const projectRef = process.env.SIGNALS_STAGING_PROJECT_REF;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

assert.match(projectRef ?? "", /^[a-z0-9]+$/, "Set the staging project ref explicitly.");
assert.equal(url, `https://${projectRef}.supabase.co`, "Use the staging project URL.");
assert.ok(key?.startsWith("sb_publishable_"), "Use the staging publishable key.");
assert.notEqual(
  process.env.SIGNALS_STAGING_OPERATOR_EMAIL,
  process.env.SIGNALS_STAGING_BLOCKED_EMAIL,
  "Provide two distinct test accounts.",
);

function client() {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function login(db, account) {
  const email = process.env[`SIGNALS_STAGING_${account}_EMAIL`];
  const password = process.env[`SIGNALS_STAGING_${account}_PASSWORD`];
  assert.ok(email && password, `Set the ${account} test account credentials.`);
  const { data, error } = await db.auth.signInWithPassword({ email, password });
  assert.ok(!error && data.user, `Sign-in failed for ${account}.`);
  return data.user.id;
}

async function fixtures(db) {
  const pageSize = 100;
  const matches = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.rpc("humanos_list_signals", {
      p_offset: offset,
      p_limit: pageSize,
    });
    assert.ok(!error, `Operator inbox failed (${error?.code ?? "unknown"}).`);
    matches.push(...data.filter(({ reference }) => reference === needReference || reference === offerReference));
    if (data.length < pageSize) break;
  }

  assert.deepEqual(
    matches.map(({ reference, kind }) => [reference, kind]).sort(),
    [[offerReference, "Offer"], [needReference, "Need"]],
    "The staging Need and Offer must appear exactly once each.",
  );
  return matches.find(({ reference }) => reference === needReference);
}

const operator = client();
const blocked = client();
const anonymous = client();

async function verifyFullSubmissions() {
  for (const [kind, prefix] of [["Need", "NEED"], ["Offer", "OFFER"]]) {
    const reference = process.env[`SIGNALS_STAGING_${prefix}_SUBMISSION_REF`];
    const email = process.env[`SIGNALS_STAGING_${prefix}_SUBMISSION_EMAIL`];
    const phone = process.env[`SIGNALS_STAGING_${prefix}_SUBMISSION_PHONE`];
    assert.ok(reference && email && phone, `Configure the synthetic ${kind} reference, email and phone.`);

    const args = { p_reference: reference };
    const { data, error } = await operator.rpc("humanos_get_full_submission", args).single();
    assert.ok(!error, `Operator detail lookup failed (${error?.code ?? "unknown"}).`);
    assert.equal(data.reference, reference);
    assert.equal(data.kind, kind);
    const contact = data.sections.find(({ title }) => title === "Contact");
    assert.ok(contact?.fields.some((field) => field.label === "Email" && field.value === email),
      `The ${kind} submission must contain the expected saved email.`);
    assert.ok(contact?.fields.some((field) => field.label === "Phone" && field.value === phone),
      `The ${kind} submission must contain the expected saved phone.`);

    for (const [session, db] of [["blocked", blocked], ["anonymous", anonymous]]) {
      for (const p_reference of [reference, "QA-FULL-SUBMISSION-NONEXISTENT"]) {
        const denied = await db.rpc("humanos_get_full_submission", { p_reference }).single();
        assert.ok(denied.data === null, `${session} must receive no submission data.`);
        assert.equal(denied.error?.code, "42501", `${session} must be blocked before reference lookup.`);
      }
    }
  }

  console.log("PASS — both synthetic submissions include saved contacts; unauthorized reference lookups are denied.");
}

async function verifyWorkflow() {
  const before = await fixtures(operator);
  assert.equal(before.status, "Converted to Incident", "Complete the browser workflow and reload first.");
  assert.ok(before.incident_id, "The conversion must have a stored incident ID.");

  const offerConversion = await operator.rpc("humanos_advance_signal", {
    p_reference: offerReference,
    p_expected_status: "Verified",
    p_next_status: "Converted to Incident",
  });
  assert.equal(offerConversion.error?.code, "22023", "Direct Offer conversion must be rejected.");

  const offer = { p_reference: offerReference };
  async function registeredOffer() {
    const matches = [];
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await operator.rpc("humanos_list_registered_resources", {
        p_offset: offset, p_limit: 100,
      });
      assert.ok(!error, `Resources listing failed (${error?.code ?? "unknown"}).`);
      matches.push(...data.filter(({ reference }) => reference === offerReference));
      if (data.length < 100) break;
    }
    assert.equal(matches.length, 1, "Resources must contain exactly one fixture Offer.");
    assert.equal(matches[0].resource_reference, offerReference);
    assert.equal(matches[0].status, "Verified");
    assert.equal(matches[0].incident_id, null);
  }

  await registeredOffer();
  const resourceReplay = await operator.rpc("humanos_add_offer_to_resources", offer).single();
  assert.ok(!resourceReplay.error, `Resource retry failed (${resourceReplay.error?.code ?? "unknown"}).`);
  assert.equal(resourceReplay.data.resource_reference, offerReference);
  await registeredOffer();

  const conversion = {
    p_reference: needReference,
    p_expected_status: "Verified",
    p_next_status: "Converted to Incident",
  };

  for (const [session, db] of [["blocked", blocked], ["anonymous", anonymous]]) {
    for (const [rpc, args] of [
      ["humanos_list_signals", { p_offset: 0, p_limit: 11 }],
      ["humanos_advance_signal", conversion],
      ["humanos_get_incident_signal", { p_incident_id: before.incident_id }],
      ["humanos_add_offer_to_resources", offer],
      ["humanos_list_registered_resources", { p_offset: 0, p_limit: 11 }],
    ]) {
      const { data, error } = await db.rpc(rpc, args);
      assert.equal(data, null, `${session} must receive no data from ${rpc}.`);
      assert.equal(error?.code, "42501", `${session} must be denied by ${rpc}.`);
    }
  }

  const { data: replay, error: replayError } = await operator.rpc("humanos_advance_signal", conversion).single();
  assert.ok(!replayError, `Conversion retry failed (${replayError?.code ?? "unknown"}).`);
  assert.equal(replay.incident_id, before.incident_id, "Retry must return the original incident ID.");

  const { data: incident, error: incidentError } = await operator.rpc("humanos_get_incident_signal", {
    p_incident_id: before.incident_id,
  }).single();
  assert.ok(!incidentError, `Incident lookup failed (${incidentError?.code ?? "unknown"}).`);
  assert.equal(incident.reference, needReference);
  assert.equal(incident.status, "Converted to Incident");

  const after = await fixtures(operator);
  assert.equal(after.incident_id, before.incident_id, "The stored ID must remain unchanged after retry.");
  console.log("PASS — Need incident persisted, Offer conversion blocked, and one stable HOS-C resource.");
}

try {
  const operatorId = await login(operator, "OPERATOR");
  const blockedId = await login(blocked, "BLOCKED");
  assert.notEqual(operatorId, blockedId, "The accounts must resolve to distinct Supabase users.");

  if (process.argv.includes("--full-submission")) {
    await verifyFullSubmissions();
  } else {
    await verifyWorkflow();
  }
} finally {
  await Promise.allSettled([
    operator.auth.signOut({ scope: "local" }),
    blocked.auth.signOut({ scope: "local" }),
  ]);
}
