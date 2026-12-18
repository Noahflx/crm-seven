// Browser storage for leads (IndexedDB). Everything stays on this computer's
// Chrome profile; Leads → Backup downloads a copy (with settings) and Restore loads one back.
// Practice mode uses its own database so simulated calls never touch real leads.

import type { Lead } from "./types";

const STORE = "leads";

function open(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class LeadStore {
  private db: Promise<IDBDatabase>;
  constructor(dbName: string) {
    this.db = open(dbName);
  }

  async all(): Promise<Lead[]> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result as Lead[]);
      req.onerror = () => reject(req.error);
    });
  }

  async put(leads: Lead[]): Promise<void> {
    if (!leads.length) return;
    const db = await this.db;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const os = tx.objectStore(STORE);
      for (const l of leads) os.put(l);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async remove(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const db = await this.db;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const os = tx.objectStore(STORE);
      for (const id of ids) os.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async replaceAll(leads: Lead[]): Promise<void> {
    const db = await this.db;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const os = tx.objectStore(STORE);
      os.clear();
      for (const l of leads) os.put(l);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
}

// Ask Chrome not to evict this site's storage under disk pressure. Best effort.
export async function askPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
