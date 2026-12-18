"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LeadStore, askPersistentStorage } from "@/lib/store";
import { normalizeLead } from "@/lib/queue";
import type { Settings } from "@/lib/settings";
import type { Lead } from "@/lib/types";

// Leads in memory (a Map in a ref, so event handlers always see the latest) and
// mirrored to IndexedDB on every change.
// Leads saved by older versions are upgraded to the current shape on load.
export function useLeads(dbName: string, settings: Settings) {
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const store = useRef<LeadStore | null>(null);
  const map = useRef<Map<string, Lead>>(new Map());
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    const s = new LeadStore(dbName);
    store.current = s;
    let alive = true;
    s.all()
      .then((list) => {
        if (!alive) return;
        const upgraded = list.map((l) => normalizeLead(l, settingsRef.current));
        map.current = new Map(upgraded.map((l) => [l.id, l]));
        const changed = upgraded.filter((l, i) => JSON.stringify(l) !== JSON.stringify(list[i]));
        if (changed.length) void s.put(changed).catch(() => { /* retried on next edit */ });
        setLoaded(true);
        setVersion((v) => v + 1);
      })
      .catch((e) => { setSaveError(`Couldn't open saved leads: ${e?.message || e}`); setLoaded(true); });
    void askPersistentStorage();
    return () => { alive = false; };
  }, [dbName]);

  const commit = useCallback((changed: Lead[]) => {
    if (!changed.length) return;
    for (const l of changed) map.current.set(l.id, l);
    setVersion((v) => v + 1);
    store.current?.put(changed).catch((e) => setSaveError(`Couldn't save: ${e?.message || e}`));
  }, []);

  const mutate = useCallback((ids: string[], fn: (l: Lead) => Lead): Lead[] => {
    const changed: Lead[] = [];
    for (const id of ids) {
      const l = map.current.get(id);
      if (l) changed.push(fn(l));
    }
    commit(changed);
    return changed;
  }, [commit]);

  const replaceAll = useCallback(async (leads: Lead[]) => {
    await store.current?.replaceAll(leads);
    map.current = new Map(leads.map((l) => [l.id, l]));
    setVersion((v) => v + 1);
  }, []);

  const remove = useCallback(async (ids: string[]) => {
    await store.current?.remove(ids);
    for (const id of ids) map.current.delete(id);
    setVersion((v) => v + 1);
  }, []);

  const get = useCallback((id: string | null | undefined) => (id ? map.current.get(id) : undefined), []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const leads = useMemo(() => [...map.current.values()], [version]);

  return { leads, get, add: commit, mutate, replaceAll, remove, loaded, saveError, version };
}

export type LeadsApi = ReturnType<typeof useLeads>;
