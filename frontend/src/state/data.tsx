import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, type AutoDraftResult, type Draft, type Flag, type Item, type Person, type Settings, type Summary } from "../api";
import { useHints } from "./hints";

// One shared data layer for all three skins. It sits above the router, so moving
// between /intercom, /ibm and /mastercard keeps the loaded register and drafts.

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
  markReceived: (id: string) => Promise<void>;
  editDraft: (id: string, edit: { subject: string; body: string }) => Promise<Draft>;
  approve: (id: string) => Promise<Draft>;
  skip: (id: string) => Promise<Draft>;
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
      if (err.status === 409) setState((prev) => ({ ...EMPTY, aiMode: prev.aiMode, providers: prev.providers, status: "empty" }));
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
  const skip = useCallback(async (id: string) => {
    const d = replaceDraft(await api.skip(id));
    trigger("first_skip_draft");
    return d;
  }, [replaceDraft, trigger]);

  const clearAutoDraft = useCallback(() => setState((s) => ({ ...s, lastAutoDraft: null })), []);

  const value = useMemo(
    () => ({ ...state, refresh, upload, autoDraftAll, markReceived, editDraft, approve, skip, clearAutoDraft }),
    [state, refresh, upload, autoDraftAll, markReceived, editDraft, approve, skip, clearAutoDraft],
  );
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
