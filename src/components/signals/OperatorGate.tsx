"use client";

import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { getSignalsClient, type SignalsClient } from "@/lib/humanitarian-signals";

type Operator = { db: SignalsClient; userId: string };
const OperatorContext = createContext<Operator | null>(null);

export function useOperator() {
  const operator = useContext(OperatorContext);
  if (!operator) throw new Error("Operator sign-in required");
  return operator;
}

// The root layout stays mounted across internal Next.js navigation.
// Validate the restored identity and operator role before rendering protected content.
export default function OperatorGate({ children }: { children: ReactNode }) {
  const [operator, setOperator] = useState<Operator | null>(null);
  const [es,setEs]=useState(false)
  useEffect(()=>{setEs(localStorage.getItem("hos-locale")==="es")},[])
  const [checking, setChecking] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const db = getSignalsClient();
    if (!db) { setChecking(false); return; }
    let revision = 0;
    let verified = "";
    const subscription = db.auth.onAuthStateChange((event, session) => {
      const ticket = ++revision;
      if (!session || event === "SIGNED_OUT") {
        verified = "";
        setOperator(null);
        setChecking(false);
        return;
      }
      const id = session.user.id;
      if (verified === id) return;
      setOperator(null);
      setChecking(true);
      // Run outside the auth callback so the client can release its session lock.
      setTimeout(async () => {
        if (ticket !== revision) return;
        try {
          const { data, error } = await db.auth.getUser();
          if (ticket !== revision) return;
          if (error || data.user?.id !== id) throw new Error("Session unavailable");
          const check = await db.rpc("humanos_list_operations_inbox", { p_offset: 0, p_limit: 1 }).select("reference");
          if (ticket !== revision) return;
          if (check.error) {
            if (check.error.code === "42501") await db.auth.signOut({ scope: "local" });
            throw new Error("Operator access unavailable");
          }
          verified = id;
          setError("");
          setOperator({ db, userId: id });
        } catch {
          if (ticket === revision) setError("Unable to verify operator access. Please sign in again.");
        } finally {
          if (ticket === revision) setChecking(false);
        }
      }, 0);
    }).data.subscription;
    // A history restore can revive the entire document, including its JS heap.
    function hide(event: PageTransitionEvent) {
      if (event.persisted) document.documentElement.style.visibility = "hidden";
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      ++revision;
      subscription.unsubscribe();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const db = getSignalsClient();
    if (!db) return setError("Sign-in is unavailable. Check the app configuration.");
    const form = event.currentTarget;
    const credentials = new FormData(form);
    setPending(true);
    setError("");
    try {
      const { data, error } = await db.auth.signInWithPassword({
        email: String(credentials.get("email")).trim(),
        password: String(credentials.get("password")),
      });
      if (error || !data.session) return setError("Sign-in failed. Check your credentials.");
      // The shared auth listener handles permission checks for every tab.
    } catch {
      setError("Unable to verify access. Please try again.");
    } finally {
      form.reset();
      setPending(false);
    }
  }

  if (checking) return <main className="min-h-screen bg-[#071827] p-5 text-slate-50">{es?"Verificando acceso…":"Checking access…"}</main>;
  if (operator) return <OperatorContext.Provider key={operator.userId} value={operator}>{children}</OperatorContext.Provider>;
  return (
    <main className="grid min-h-screen place-items-center bg-[#071827] p-5 text-slate-50">
      <section className="w-full max-w-md rounded-2xl border border-[#315469] bg-[#0d2639] p-7">
        <p className="font-semibold text-teal-200">HumanOS™</p><button type="button" onClick={()=>{localStorage.setItem("hos-locale",es?"en":"es");setEs(!es)}}>{es?"English":"Español"}</button>
        <h1 className="mt-2 text-2xl font-semibold">{es?"Centro de operaciones":"Operations Center"}</h1>
        <p className="mt-2 text-sm text-slate-300">{es?"Ingresa con tu cuenta de operador de HumanOS.":"Sign in with your HumanOS operator account."}</p>
        <form method="post" onSubmit={signIn} className="mt-6 grid gap-4">
          <label className="grid gap-1 text-sm">{es?"Correo electrónico":"Email"}
            <input className="rounded-lg border border-[#315469] bg-[#071827] p-3" name="email" type="email" autoComplete="username" required />
          </label>
          <label className="grid gap-1 text-sm">{es?"Contraseña":"Password"}
            <input className="rounded-lg border border-[#315469] bg-[#071827] p-3" name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && <p role="alert" className="text-sm text-rose-300">{es?"No se pudo verificar el acceso. Revisa tus datos o inténtalo de nuevo.":error}</p>}
          <button type="submit" disabled={pending} className="rounded-lg bg-teal-300 p-3 font-semibold text-[#06202b] disabled:opacity-50">
            {es?(pending?"Verificando…":"Ingresar"):pending ? "Checking access…" : "Sign in"}
          </button>
        </form>
      </section>
    </main>
  );
}
