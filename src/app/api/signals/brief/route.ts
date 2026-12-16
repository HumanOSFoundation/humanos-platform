import { createClient } from "@supabase/supabase-js";


export async function POST(request: Request) {
  const token = request.headers.get("authorization");
  if (!token?.startsWith("Bearer ")) {
    return Response.json({ error: "Sign in as an operator." }, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!url || !key || !apiKey) {
    return Response.json({ error: "AI priority suggestions are not configured." }, { status: 503 });
  }

  try {
    const supabase = createClient(url, key, {
      global: { headers: { Authorization: token } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.rpc("humanos_operations_summary")
      .abortSignal(AbortSignal.timeout(5000));
    if (error) {
      return Response.json({ error: "Could not confirm operator access." }, { status: 403 });
    }

    const queue = data.queue as {priority:string;ai:string;duplicate:boolean;matches:unknown[];submitted_at:string}[];
    const counts = {
      openNeeds:queue.length, critical:queue.filter(n=>n.priority==="CRITICAL"||n.ai==="CRITICAL").length,
      registeredOffers:Object.keys(data.inventory).length,
      depletedOffers:Object.values(data.inventory as Record<string,{available:number|null}>).filter(n=>n.available===0).length,
      openOver72Hours:queue.filter(n=>Date.now()-Date.parse(n.submitted_at)>259200000).length,
      needsWithoutExactMatch:queue.filter(n=>!n.matches?.length).length,
      possibleDuplicateRecords:queue.filter(n=>n.duplicate).length,
      overdueStages:data.late.length, pendingReceipts:data.pending.length,
    };
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(20000)]),
      body: JSON.stringify({
        model: process.env.OPENAI_PRIORITY_MODEL || "gpt-4.1-mini",
        store: false,
        max_output_tokens: 450,
        instructions:"Brief a humanitarian operations coordinator in three short English bullets. Use only supplied counts. Suggest an order of review and checks for shared inventory, delayed transport or unconfirmed receipts when relevant. Explain the reasons. Counts may overlap. Never assume compatibility, prescribe treatment or authorize actions.",
        input:JSON.stringify(counts)
      }),
    });
    if (!response.ok) throw new Error("Model request failed");

    const result = await response.json();
    const output = result.output?.flatMap((item: { content?: { type: string; text?: string }[] }) =>
      item.content ?? []
    ).find((item: { type: string }) => item.type === "output_text");
    if (result.status!=="completed" || !output?.text) throw Error();
    return Response.json({text:output.text},{headers:{"Cache-Control":"no-store"}});
  } catch { return Response.json({error:"Briefing unavailable"},{status:502}); }
}
