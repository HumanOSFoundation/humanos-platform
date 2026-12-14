import Link from "next/link";
import HumanitarianSignals from "@/components/signals/HumanitarianSignals";

export default function ResourcesPage() {
  return (
    <main className="min-h-screen bg-[#061a29] p-8 text-slate-50">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold">Resources</h1>
        <Link href="/" className="rounded-md border border-[#315469] px-3 py-2 text-sm">
          Back to Operations Center
        </Link>
      </header>
      <HumanitarianSignals resources />
    </main>
  );
}
