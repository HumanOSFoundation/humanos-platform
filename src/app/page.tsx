"use client";

import Link from "next/link";
import { useState } from "react";
import HumanitarianSignals from "@/components/signals/HumanitarianSignals";

export default function Home() {
  const [prioritiesTarget, setPrioritiesTarget] = useState<HTMLDivElement | null>(null);

  return (
    <main className="min-h-screen bg-[#071827] text-slate-50">
      <header className="border-b border-[#203446] bg-[#0a1d2e]">
        <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center justify-between gap-4 px-5 py-4 lg:px-8">
          <Link href="/" className="text-2xl font-semibold text-teal-300">HumanOS™</Link>
          <nav aria-label="Operations" className="flex flex-wrap gap-2 text-sm">
            <Link href="/" aria-current="page" className="rounded-lg bg-[#12364b] px-4 py-2 text-teal-200">Operations Center</Link>
            <Link href="/signals" className="rounded-lg px-4 py-2 text-slate-300 hover:bg-[#12364b]">Humanitarian Signals</Link>
            <Link href="/resources" className="rounded-lg px-4 py-2 text-slate-300 hover:bg-[#12364b]">Resources</Link>
          </nav>
        </div>
      </header>
      <div className="mx-auto max-w-screen-2xl px-5 py-6 lg:px-8">
        <h1 className="text-3xl font-semibold">Operations Center</h1>
        <div className="mt-2 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_19rem]">
          <HumanitarianSignals prioritiesTarget={prioritiesTarget} />
          <aside className="mt-[18px] rounded-xl border border-[#203b50] bg-[#081b2b] p-4">
            <div ref={setPrioritiesTarget} />
          </aside>
        </div>
      </div>
    </main>
  );
}
