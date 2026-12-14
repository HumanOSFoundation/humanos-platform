"use client";

import { useState, type FormEvent } from "react";
import { createClient } from "@supabase/supabase-js";

type Oferta = {
  referencia: string;
  tipo_de_ayuda: string | null;
  pais: string | null;
  region: string | null;
  ciudad: string | null;
  estado_de_la_oferta: string | null;
  estado_de_verificacion: string | null;
};

export default function OfertaPrueba() {
  const [ofertas, setOfertas] = useState<Oferta[]>([]);
  const [mensaje, setMensaje] = useState("");
  const [cargando, setCargando] = useState(false);

  async function consultar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const datos = new FormData(form);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    setOfertas([]);
    if (!url || !key) {
      setMensaje("Revisa las dos variables de Supabase en .env.local.");
      return;
    }

    setCargando(true);
    setMensaje("Consultando Supabase…");
    try {
      const supabase = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error: errorSesion } = await supabase.auth.signInWithPassword({
        email: String(datos.get("email")),
        password: String(datos.get("password")),
      });
      if (errorSesion) {
        setMensaje("No se pudo iniciar sesión. Revisa el correo y la contraseña.");
        return;
      }

      const { data, error } = await supabase.rpc("humanos_read_test_offer");
      if (error) {
        setMensaje(`La consulta falló (${error.code}).`);
        return;
      }

      const filas: Oferta[] = data ?? [];
      setOfertas(filas);
      setMensaje(filas.length ? "Oferta recibida desde Supabase." : "La cuenta no recibió ninguna oferta.");
    } catch {
      setMensaje("No se pudo completar la conexión con Supabase.");
    } finally {
      form.reset();
      setCargando(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-xl space-y-6 p-8">
      <h1 className="text-2xl font-bold">HumanOS · Oferta de prueba</h1>
      <form onSubmit={consultar} className="grid gap-3">
        <label className="grid gap-1">
          Correo
          <input name="email" type="email" autoComplete="username" required className="rounded border p-2" />
        </label>
        <label className="grid gap-1">
          Contraseña
          <input name="password" type="password" autoComplete="current-password" required className="rounded border p-2" />
        </label>
        <button disabled={cargando} className="rounded bg-teal-700 p-2 text-white">
          Iniciar sesión y consultar
        </button>
      </form>
      <p role="status">{mensaje}</p>
      {ofertas.map((oferta, indice) => (
        <article key={`${oferta.referencia}-${indice}`} className="space-y-2 rounded border p-4">
          <h2 className="font-bold">{oferta.referencia}</h2>
          <p>{oferta.tipo_de_ayuda ?? "Tipo de ayuda sin indicar"}</p>
          <p>{[oferta.ciudad, oferta.region, oferta.pais].filter(Boolean).join(", ") || "Ubicación sin indicar"}</p>
          <p>Estado de la oferta: {oferta.estado_de_la_oferta ?? "Sin indicar"}</p>
          <p>Verificación: {oferta.estado_de_verificacion ?? "Sin indicar"}</p>
        </article>
      ))}
    </main>
  );
}