# View Full Submission

Humanitarian Signals and Resources share the full-submission disclosure. The summary RPCs keep their existing projections. Opening the disclosure fetches the detail by reference. Closing it, selecting another card, or signing out discards the rendered detail. Contact values stay out of URLs.

## Verified storage and evidence still needed

| Relation | Verified from the supplied schema |
| --- | --- |
| `public.intake_registry` | Owns the unique `humanos_id`, internal `id`, intake type, source, status and submission time. |
| `public.needs` | Unique FK `intake_id → intake_registry.id`. Has columns for type, title, description, country, location text, urgency and people affected. |
| `public.capabilities` | Unique FK `intake_id → intake_registry.id`. Has columns for actor and help type, offer mode, location, availability and handoff, delivery and pickup details. Also has `structured_details` JSONB. |
| `public.intake_contacts` | Unique FK `intake_id → intake_registry.id`. Each intake has at most one contact row, shared by the Need or Offer lookup. The row stores `contact_name`, `contact_email`, `contact_phone` and `organization_name`. Email, phone and organization are nullable. |

Column definitions show what the database can store. The repository does not contain the Framer forms or their submission receiver. Verify the exact field IDs for each form, whether the receiver maps them to `contact_email` and `contact_phone`, how it handles empty values, and whether the contact write uses the ID returned by the registry insert. Check the mapping of Offer-specific answers into `capabilities.structured_details` and the mapping of Need answers into the typed `needs` columns. The schema confirms no triggers on `intake_contacts` and does not establish which form fields populate these columns.

Run [inspect-signal-sources.sql](inspect-signal-sources.sql) with a schema reader. It returns all four relations, including contact columns, FKs, policies, grants and triggers. Use [trace-intake-writers.sql](trace-intake-writers.sql) to find candidate database functions by name. Inspect the receiver and SQL function definitions in the project, with secrets and real submissions removed from any shared excerpts.

Submit one fictional Need and Offer through the staging forms, using recognizable values and recording the two references. For each form field, compare the submitted request, the receiver's parsed field and normalized write payload, then the stored value using the verified FK. A field absent from the request points to form serialization or submission wiring. A field present in the request but missing from the mapped payload points to the receiver. A field present in the mapped payload but missing after the write points to the database write, trigger or constraint. Investigate blank or conditionally hidden values using the same steps. Propose a Framer change only when the trace shows the field goes missing there.

## RPC contract for review

`humanos_get_full_submission(p_reference text)` returns one row with `reference`, `kind` and `sections`. Each section has a `title` and `fields` array with `label` and `value`. The contact section uses `Contact`, `Email` and `Phone`. Null indicates a response with no saved value. The function projects the verified columns explicitly. The response omits `structured_details` until its saved keys and meaning can be reviewed, along with submission tokens, external IDs, raw payloads and unrelated contact records.

The [migration](../supabase/migrations/20261213010000_humanitarian_full_submission.sql) calls `humanos_signals_private.require_operator()` before resolving the reference. It grants execution to `authenticated` and leaves direct table access unchanged. Known and nonexistent references are subject to the same authorization.

## Staging evidence to collect

Apply the Full Submission migration in staging after the inbox and Resources migrations. Then open both fictional submissions in `/signals` and open the registered Offer in `/resources`. In browser Network, confirm there is no detail request before pressing **View Full Submission**. Compare all displayed values to the saved fictional answers.

With the two accounts and environment from the [staging guide](humanitarian-signals-staging.md), add `SIGNALS_STAGING_NEED_SUBMISSION_REF`, `SIGNALS_STAGING_NEED_SUBMISSION_EMAIL`, `SIGNALS_STAGING_NEED_SUBMISSION_PHONE` and the three corresponding `OFFER` variables. Use the expected saved formatting for the sample phone. Run:

```sh
node --env-file=/tmp/humanos-signals-staging.env tests/humanitarian-signals-staging.mjs --full-submission
```

The command checks email and phone for both fictional references with the operator account. It also calls the RPC directly as an ordinary signed-in account and as an anonymous session, using the same known references and a nonexistent reference. Both cases must return permission denied and no submission data.
