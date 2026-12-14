"use client";

import { useState, type FormEvent } from "react";
import type { SignalsClient } from "@/lib/humanitarian-signals";

type Suggestion = { priority: string; reason: string; verify: string };

export default function PrioritySuggestion({ db, reference, onSuggested }: { db: SignalsClient; reference: string; onSuggested?: () => void }) {
  const [summary, setSummary] = useState("");
  const [suggestion, setSuggestion] = useState<Suggestion>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setSuggestion(undefined);
    setError("");
    try {
      const { data } = await db.auth.getSession();
      if (!data.session) throw new Error("Sign in as an operator.");
      const response = await fetch("/api/signals/priority", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ summary, reference }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not generate a suggestion.");
      setSuggestion(result);
      onSuggested?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not generate a suggestion.");
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="mt-4 rounded-lg border border-[#315469] p-3">
      <summary className="cursor-pointer text-sm font-semibold">AI priority suggestion</summary>
      <form onSubmit={generate} className="mt-3 grid gap-2 text-sm">
        <label className="grid gap-2">
          Summarize the reported need, timing and impact. This summary is sent to OpenAI. Omit names, contact details and exact addresses.
          <textarea
            className="rounded border border-[#315469] bg-[#0a2031] p-2"
            rows={3}
            value={summary}
            onChange={(event) => {
              setSummary(event.target.value);
              setSuggestion(undefined);
            }}
            required
            minLength={10}
            maxLength={1200}
            disabled={pending}
          />
        </label>
        <button type="submit" disabled={pending || summary.trim().length < 10} className="w-fit rounded-md border border-[#315469] px-3 py-2 disabled:opacity-40">
          {pending ? "Generating…" : "Suggest priority"}
        </button>
        {error && <p role="alert" className="text-rose-300">{error}</p>}
        {suggestion && (
          <div role="status" className="space-y-1">
            <p className="font-semibold text-amber-300">{suggestion.priority.replaceAll("_", " ")} · AI suggestion</p>
            <p>{suggestion.reason}</p>
            <p><strong>To verify</strong> {suggestion.verify}</p>
          </div>
        )}
      </form>
    </details>
  );
}
