import { useEffect, useState } from "react";
import { mediaFormats, type SignalMediaFile, type SignalsClient } from "@/lib/humanitarian-signals";

type Props = { db: SignalsClient; files: SignalMediaFile[] | null | undefined };

export default function SignalMedia({ db, files, es=false }: Props & {es?:boolean}) {
  const [open, setOpen] = useState(false);
  if (files === null) return <p role="alert">{es?'No se pudieron consultar los adjuntos. Actualiza para reintentar.':'Could not check attachments. Refresh the inbox to retry.'}</p>;
  if (!files) return <p role="status">{es?'Consultando archivos…':'Checking attachments…'}</p>;
  if (!files.length) return <p className="my-3 text-sm text-slate-400">{es?'Sin fotos ni videos.':'No photos or videos attached.'}</p>;
  return (
    <section className="my-4 rounded-xl border border-teal-700/60 bg-slate-950/40 p-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 text-left font-semibold text-teal-200">
        <span>{es?'Fotos y videos':'Photos & videos'} ({files.length})</span>
        <span className="text-sm">{es?(open?'Ocultar':'Ver'):open ? "Hide" : "View"}</span>
      </button>
      {open && <div className="mt-3 grid gap-4">
        {files.map((file, i) => (
          <Attachment key={file.bucket + "/" + file.object_path} db={db} es={es} file={file} index={i + 1} />
        ))}
      </div>}
    </section>
  );
}

export function Attachment({ db, file, index, es=false }: {es?:boolean; db: SignalsClient; file: SignalMediaFile; index: number }) {
  const [attempt, setAttempt] = useState(0);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState<{ attempt: number; url?: string }>();
  const { bucket, object_path: path, mime, bytes } = file;
  const video = mime.startsWith("video/");
  const label = (video ? "Video " : es?'Foto ':"Photo ") + index;
  const extension = mediaFormats.get(mime);
  const loaded = result?.attempt === attempt ? result : undefined;
  const url = loaded?.url;

  useEffect(() => {
    if (!attempt) return;
    let active = true;
    let localUrl: string | undefined;
    async function load() {
      try {
        const { data, error } = await db.storage.from(bucket).download(path);
        if (!active) return;
        if (error || !data || data.size !== bytes) throw new Error("Unavailable");
        localUrl = URL.createObjectURL(data.slice(0, data.size, mime));
        setResult({ attempt, url: localUrl });
      } catch {
        if (active) setResult({ attempt });
      }
    }
    void load();
    return () => {
      active = false;
      if (localUrl) URL.revokeObjectURL(localUrl);
    };
  }, [db, bucket, path, bytes, mime, attempt]);

  return (
    <article className="min-w-0 rounded-lg bg-[#0d2639] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <strong>{label} · {extension?.toUpperCase()} · {Math.ceil(bytes / 1024)} KB</strong>
        {!url && <button type="button" className="text-teal-200 underline"
          disabled={attempt > 0 && !loaded} onClick={() => setAttempt(value => value + 1)}>
          {es?(!attempt?'Abrir':loaded?'Reintentar':'Cargando…'):!attempt ? "Open" : loaded ? "Retry" : "Loading…"}
        </button>}
        {url && <a className="text-teal-200 underline" href={url}
          download={file.reference + "-" + index + "." + extension}>{es?'Descargar':'Download'}</a>}
      </div>
      {loaded && !url && <p role="alert">{es?'No se pudo abrir el archivo. Revisa el acceso.':'Cannot open this file. Check access or retry.'}</p>}
      {url && (previewFailed ? <p role="status">{es?'Vista previa no disponible. Usa Descargar.':'Preview unavailable in this browser. Use Download.'}</p>
        : video ? (
          <video controls playsInline preload="metadata" aria-label={label} src={url}
            className="mt-3 max-h-96 w-full" onError={() => setPreviewFailed(true)} />
        ) : (
          <button type="button" className="mt-3 w-full" aria-pressed={expanded}
            onClick={() => setExpanded(!expanded)}>
            {/* Local blob URLs must stay in the operator's browser. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={label} onError={() => setPreviewFailed(true)}
              className={expanded ? "h-auto w-full" : "max-h-44 w-full object-contain"} />
            <span className="text-xs text-teal-200">{es?(expanded?'Reducir':'Ampliar'):expanded ? "Reduce" : "Enlarge"}</span>
          </button>
        ))}
    </article>
  );
}
