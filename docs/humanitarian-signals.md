# Humanitarian Signals inbox

The inbox appears on the Operations Center and at `/signals`. It displays 10 references per page, refreshes every 30 seconds and on window focus, and preserves the review state in Supabase. The Resources catalog at `/resources` lists registered Offers. The existing `/oferta-prueba` route remains an independent diagnostic.

## Verified schema and mapping

The [schema inspection](inspect-signal-sources.sql) confirmed that `public.intake_registry.humanos_id` is a non-null unique reference. Both `public.needs.intake_id` and `public.capabilities.intake_id` are unique foreign keys to `intake_registry.id`. The [migration](../supabase/migrations/20261211000000_humanitarian_signals_inbox.sql) uses these joins to return one card per reference. Registry entries appear once their Need or Offer row exists. Cards sort by registry creation time descending and reference ascending.

For a reference with both child rows, the Resources migration prefers Offer for a HOS-C reference, a registered resource, or when the normalized `intake_type` is `icanhelp`, `offer`, or `capability`, and Need otherwise. Before production, check whether any such references exist and confirm this precedence if they do.

Need cards show the registered title, type, description, location, urgency, and people affected. Offer cards show the registered help type, description, location, actor and offer mode, availability, and handoff details. Both show the source, reference, submission time, and original statuses. The projection excludes submission tokens, external submission IDs, and the opaque `structured_details` JSON.

## Access and workflow

All three source tables have RLS enabled with no policies in the supplied metadata. The migrations keep their existing permissions and policies. They add a private operator allowlist and authenticated RPCs. Each RPC checks `auth.uid()` against the allowlist, which starts empty. Before testing, a Supabase administrator must add the designated operator UUID to `humanos_signals_private.operators` in the SQL Editor. The allowlist is the proposed operator authorization model for review.

- `humanos_list_signals` returns the requested page and one extra row so the client can detect another page.
- `humanos_advance_signal` enforces **Start Review → Verify Signal** for both kinds and permits **Convert to Incident** for Needs with an expected-status check. Conversion assigns a unique incident ID to the private review record in the same update. Repeating a completed conversion returns the same ID. This record establishes the incident for the existing workspace. The workspace’s subsequent actions remain client-side.
- `humanos_add_offer_to_resources` registers a verified Offer by its HOS-C reference and original capability ID. Repeated calls return the same resource. `humanos_list_registered_resources` serves the Resources catalog.
- `humanos_get_incident_signal` resolves that incident ID to the intake record after checking operator access. The incident URL contains the ID and source marker.

## Verification

Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/humanitarian-signals.test.mjs` with Node 24 to check the client contract against fictional responses.

Follow the [staging validation runbook](humanitarian-signals-staging.md) before production review. Verify operator access, denial for ordinary and anonymous accounts, existing source rows, the dual-child precedence if relevant, automatic refresh after intake, and repeated conversion. The schema-only snapshot did not include existing rows or confirm an existing incident persistence model.
