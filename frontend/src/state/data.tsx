import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  api, ApiError, type AutoDraftResult, type BatchDeleteResult, type BatchDraftResult, type Contact, type ContactFields, type DeleteDraftResult,
  type Draft, type Flag, type Item, type Person, type Settings, type Summary,
} from "../api";
import { useHints } from "./hints";

// One shared data layer. It sits above the router, so moving between pages keeps
// the loaded register and drafts.

type Status = "loading" | "empty" | "ready" | "error";

interface DataState {
  status: Status;
  error: string | null;
  today: string | null;
  summary: Summary | null;
  settings: Settings | null;
  items: Item[];          // active items (GET /api/items, include_archived=false)
  people: Person[];
  drafts: Draft[];
  flags: Flag[];
  aiMode: "live" | "stub" | null;
  providers: string[];
  lastAutoDraft: AutoDraftResult | null;
  /** Bumps whenever server data changes, so views with their own fetch (Archive) refetch. */
  version: number;
}

interface DataActions {
  refresh: () => Promise<void>;
  upload: (file: File) => Promise<void>;
  autoDraftAll: () => Promise<AutoDraftResult>;
  batchDraft: (itemIds: string[]) => Promise<BatchDraftResult>;
  batchDeleteDrafts: (draftIds: string[]) => Promise<BatchDeleteResult>;
  markReceived: (id: string) => Promise<void>;
  editDraft: (id: string, edit: { subject: string; body: string }) => Promise<Draft>;
  approve: (id: string) => Promise<Draft>;
  deleteDraft: (id: string) => Promise<DeleteDraftResult>;
  recover: (id: string) => Promise<void>;
  createContact: (fields: Partial<ContactFields> & { name: string }) => Promise<Contact>;
  updateContact: (id: string, fields: Partial<ContactFields>) => Promise<Contact>;
  clearAutoDraft: () => void;
}

const DataContext = createContext<(DataState & DataActions) | null>(null);

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useData must be used inside DataProvider");
  return ctx;
}

/** Flags come from items and people (contract shapes), deduped. */
function collectFlags(items: Item[], people: Person[], extra: Flag[] = []): Flag[] {
  const seen = new Set<string>();
  const out: Flag[] = [];
  for (const f of [...extra, ...items.flatMap((i) => i.flags), ...people.flatMap((p) => p.flags)]) {
    const key = `${f.type}|${f.person}|${f.item_id ?? ""}`;
    if (!seen.has(key)) { seen.add(key); out.push(f); }
  }
  return out;
}

const EMPTY: DataState = {
  status: "loading", error: null, today: null, summary: null, settings: null, items: [], people: [],
  drafts: [], flags: [], aiMode: null, providers: [], lastAutoDraft: null, version: 0,
};

export function DataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DataState>(EMPTY);
  const { trigger } = useHints();
  const importFlags = useRef<Flag[]>([]);

  const refresh = useCallback(async () => {
    try {
      const [s, i, p] = await Promise.all([api.summary(), api.items(), api.people()]);
      // Drafts list is optional (not in the contract); keep what we have if it fails.
      const drafts = await api.listDrafts().then((r) => r.drafts).catch(() => null);
      setState((prev) => ({
        ...prev,
        status: "ready", error: null,
        today: s.today, summary: s.summary, settings: s.settings ?? null,
        items: i.items, people: p.people,
        drafts: drafts ?? prev.drafts,
        flags: collectFlags(i.items, p.people, importFlags.current),
        version: prev.version + 1,
      }));
    } catch (e) {
      const err = e as ApiError;
      // 409 before any upload means "no register yet": an empty state, not an error.
      if (err.status === 409) setState((prev) => ({ ...EMPTY, aiMode: prev.aiMode, providers: prev.providers, status: "empty", version: prev.version + 1 }));
      // Already showing data: keep it on screen and surface the error instead of blanking the page.
      else setState((prev) => ({ ...prev, status: prev.status === "ready" ? "ready" : "error", error: err.message }));
    }
  }, []);

  // First load: AI mode badge (optional) and any register already on the server.
  useEffect(() => {
    api.health().then((h) => setState((s) => ({ ...s, aiMode: h.ai_mode, providers: h.providers ?? [] }))).catch(() => {});
    void refresh();
  }, [refresh]);

  const upload = useCallback(async (file: File) => {
    const res = await api.importFile(file);
    importFlags.current = res.flags;
    setState((s) => ({ ...s, lastAutoDraft: null, drafts: [] }));
    await refresh();
    trigger("first_upload");
  }, [refresh, trigger]);

  const autoDraftAll = useCallback(async () => {
    const res = await api.autoDraftAll();
    setState((s) => ({ ...s, drafts: res.drafts, lastAutoDraft: res }));
    trigger("first_auto_draft_all");
    return res;
  }, [trigger]);

  // Draft selected: returned drafts replace same-id drafts or are added, then
  // everything is refetched (people, flags and other drafts can change too).
  const batchDraft = useCallback(async (itemIds: string[]) => {
    const res = await api.batchDraft(itemIds);
    setState((s) => {
      const fresh = new Map(res.drafts.map((d) => [d.id, d]));
      const kept = s.drafts.map((d) => fresh.get(d.id) ?? d);
      const added = res.drafts.filter((d) => !s.drafts.some((x) => x.id === d.id));
      return { ...s, drafts: [...kept, ...added], lastAutoDraft: null };
    });
    if (res.generated_count > 0) trigger("first_batch_draft");
    await refresh();
    return res;
  }, [refresh, trigger]);

  const batchDeleteDrafts = useCallback(async (draftIds: string[]) => {
    const res = await api.batchDeleteDrafts(draftIds);
    const gone = new Set(res.deleted_ids);
    setState((s) => ({ ...s, drafts: s.drafts.filter((d) => !gone.has(d.id)) }));
    if (res.deleted_count > 0) trigger("first_batch_delete_drafts");
    await refresh();
    return res;
  }, [refresh, trigger]);

  const markReceived = useCallback(async (id: string) => {
    let removed: Item | undefined;
    // Optimistic: the row leaves the overdue list immediately.
    setState((s) => {
      removed = s.items.find((i) => i.id === id);
      return { ...s, items: s.items.filter((i) => i.id !== id) };
    });
    try {
      const res = await api.received(id);
      setState((s) => ({ ...s, summary: res.summary }));
      trigger("first_mark_received");
      await refresh(); // people, drafts and flags change server-side
    } catch (e) {
      if (removed) setState((s) => ({ ...s, items: [...s.items, removed!] }));
      throw e;
    }
  }, [refresh, trigger]);

  const replaceDraft = useCallback((d: Draft) => {
    setState((s) => ({ ...s, drafts: s.drafts.map((x) => (x.id === d.id ? d : x)) }));
    return d;
  }, []);

  const editDraft = useCallback(async (id: string, edit: { subject: string; body: string }) =>
    replaceDraft(await api.editDraft(id, edit)), [replaceDraft]);
  const approve = useCallback(async (id: string) => {
    const d = replaceDraft(await api.approve(id));
    trigger("first_approve_draft");
    return d;
  }, [replaceDraft, trigger]);
  const deleteDraft = useCallback(async (id: string) => {
    const res = await api.deleteDraft(id);
    setState((s) => {
      return { ...s, drafts: s.drafts.filter((d) => d.id !== id) };
    });
    trigger("first_delete_draft");
    return res;
  }, [trigger]);

  // Recover never creates a draft (CONTRACT.md); refresh brings back items, people and counts.
  const recover = useCallback(async (id: string) => {
    const res = await api.recover(id);
    setState((s) => ({ ...s, summary: res.summary }));
    trigger("first_recover_archived");
    await refresh();
  }, [refresh, trigger]);

  // A contact save recomputes flags, people, CCs and unapproved drafts server-side,
  // so everything is refetched. Without a register loaded, refresh just stays empty.
  const createContact = useCallback(async (fields: Partial<ContactFields> & { name: string }) => {
    const res = await api.createContact(fields);
    trigger("first_contact_edit");
    await refresh();
    return res.contact;
  }, [refresh, trigger]);
  const updateContact = useCallback(async (id: string, fields: Partial<ContactFields>) => {
    const res = await api.updateContact(id, fields);
    trigger("first_contact_edit");
    await refresh();
    return res.contact;
  }, [refresh, trigger]);


  const clearAutoDraft = useCallback(() => setState((s) => ({ ...s, lastAutoDraft: null })), []);

  const value = useMemo(
    () => ({ ...state, refresh, upload, autoDraftAll, batchDraft, batchDeleteDrafts, markReceived, editDraft, approve, deleteDraft, recover, createContact, updateContact, clearAutoDraft }),
    [state, refresh, upload, autoDraftAll, batchDraft, batchDeleteDrafts, markReceived, editDraft, approve, deleteDraft, recover, createContact, updateContact, clearAutoDraft],
  );
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
