"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { FIELD_LABELS, previewImport, type ImportPreview } from "@/lib/csv";
import { plural } from "@/lib/format";
import type { Settings } from "@/lib/settings";
import type { Lead } from "@/lib/types";

// Excel saves "CSV" as UTF-16 sometimes; sniff the BOM before decoding.
async function readText(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder("utf-16be").decode(buf);
  return new TextDecoder("utf-8").decode(buf);
}

export function useImport(existing: Lead[], onAdd: (leads: Lead[]) => void, settings: Settings, onMessage?: (text: string) => void) {
  const input = useRef<HTMLInputElement>(null);
  const dlg = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<(ImportPreview & { file: string }) | null>(null);
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const [done, setDone] = useState("");

  const load = useCallback(async (file: File) => {
    setError("");
    setDone("");
    try {
      const text = await readText(file);
      const p = previewImport(text, file.name, new Set(existing.map((l) => l.e164)), Date.now(), settings);
      setPreview({ ...p, file: file.name });
    } catch (e: any) {
      setError(`Couldn't read ${file.name}: ${e?.message || e}`);
    }
  }, [existing, settings]);

  useEffect(() => {
    const d = dlg.current;
    if (!d) return;
    if (preview && !d.open) d.showModal();
    if (!preview && d.open) d.close();
  }, [preview]);

  const pick = () => input.current?.click();

  const dropProps = {
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(false);
      const f = e.dataTransfer.files?.[0];
      if (f) void load(f);
    },
  };

  const confirm = () => {
    if (!preview) return;
    onAdd(preview.leads);
    const text = `Added ${plural(preview.leads.length, "lead")} from ${preview.file}.`;
    if (onMessage) onMessage(text);
    else setDone(text);
    setPreview(null);
  };

  const mapped = preview ? Object.entries(preview.map).filter(([, i]) => i != null) : [];
  const customHeaders = new Set(preview?.customFields.map((c) => c.header) ?? []);
  const extraCols = preview ? preview.header.filter((h, i) => !Object.values(preview.map).includes(i) && h && !customHeaders.has(h)) : [];

  const ui = (
    <>
      <input ref={input} type="file" accept=".csv,.tsv,.txt,text/csv" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = ""; }} />
      <dialog ref={dlg} className="dialog" onClose={() => setPreview(null)}>
        {preview && (
          <>
            <div className="dialog__head">
              <h2>Import {preview.file}</h2>
              <button className="btn btn--quiet btn--sm" onClick={() => setPreview(null)}>Close</button>
            </div>
            <div className="dialog__body">
              <p style={{ margin: 0 }}>
                <b className="num">{plural(preview.leads.length, "new lead")}</b> ready to add to the queue.
              </p>
              {(preview.duplicates > 0 || preview.noPhone > 0) && (
                <p className="small" style={{ margin: "4px 0 0" }}>
                  {preview.duplicates > 0 && <>Skipping {plural(preview.duplicates, "row")} already in your list (same phone). </>}
                  {preview.noPhone > 0 && <>Skipping {plural(preview.noPhone, "row")} with no dialable US number.</>}
                </p>
              )}
              <dl className="mapping">
                {mapped.map(([field, idx]) => (
                  <div key={field} style={{ display: "contents" }}>
                    <dt>{FIELD_LABELS[field]}</dt>
                    <dd>“{preview.header[idx as number]}”</dd>
                  </div>
                ))}
                {preview.customFields.map((c) => (
                  <div key={c.label} style={{ display: "contents" }}>
                    <dt>{c.label}</dt>
                    <dd>“{c.header}”</dd>
                  </div>
                ))}
              </dl>
              {!("phone" in preview.map) && <p className="note-line note-line--bad">No phone column found — rename the phone column to “phone”.</p>}
              {extraCols.length > 0 && <p className="small">Also kept under Details: {extraCols.join(", ")}.</p>}
              <div className="row" style={{ marginTop: 16 }}>
                <button className="btn btn--primary" disabled={!preview.leads.length} onClick={confirm}>Add {plural(preview.leads.length, "lead")}</button>
                <button className="btn btn--quiet" onClick={() => setPreview(null)}>Cancel</button>
              </div>
            </div>
          </>
        )}
      </dialog>
    </>
  );

  return { pick, dropProps, over, error, done, ui };
}
