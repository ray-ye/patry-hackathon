import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Draft, type Flag, type Item, type Person, type Settings, type Summary } from "./api";
import { DraftsView } from "./components/DraftsView";
import { FlagsView } from "./components/FlagsView";
import { OverdueView } from "./components/OverdueView";
import { Button, Card, StageBadge, fmtDate, providerLabel } from "./components/ui";

type Tab = "overdue" | "drafts" | "flags";

interface Data { summary: Summary; settings: Settings; items: Item[]; people: Person[]; flags: Flag[]; drafts: Draft[] }

export default function App() {
  const [data, setData] = useState<Data | null>(null);
  const [aiMode, setAiMode] = useState<"live" | "stub" | null>(null);
  const [providers, setProviders] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>("overdue");
  const [loading, setLoading] = useState<string | null>("Connecting…");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const [s, i, p, f, d] = await Promise.all([api.summary(), api.items(), api.people(), api.flags(), api.drafts()]);
    setData({ summary: s.summary, settings: s.settings, items: i.items, people: p.people, flags: f.flags, drafts: d.drafts });
  }, []);

  // On load: check backend, and restore the last session if one was saved.
  useEffect(() => {
    api.health()
      .then((h) => { setAiMode(h.ai_mode); setProviders(h.providers ?? []); return refresh().catch(() => setData(null)); })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(null));
  }, [refresh]);

  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); } }, [toast]);

  async function guard(label: string, fn: () => Promise<void>) {
    setError(null); setLoading(label);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setLoading(null); }
  }

  const upload = (file: File) => guard("Reading workbook…", async () => {
    await api.importFile(file);
    await api.generateDrafts();
    await refresh();
    setTab("overdue");
    setToast(`Loaded ${file.name}`);
  });

  const generate = () => guard("Writing drafts…", async () => { await api.generateDrafts(); await refresh(); });

  async function markReceived(id: string) {
    setBusyId(id); setError(null);
    try {
      await api.received(id);
      await refresh();
      setToast(`${id} marked received. It left the overdue list and its unapproved draft was rewritten.`);
    } catch (e) { setError((e as Error).message); } finally { setBusyId(null); }
  }

  async function confirmDates(id: string) {
    setBusyId(id); setError(null);
    try { await api.confirmDates(id); await refresh(); setToast(`${id} dates confirmed and added to the draft.`); }
    catch (e) { setError((e as Error).message); } finally { setBusyId(null); }
  }

  // A draft changed (edit/approve/skip): swap it in place, then refresh flags (an added email clears one).
  function onDraft(d: Draft) {
    setData((prev) => prev && { ...prev, drafts: prev.drafts.map((x) => (x.id === d.id ? d : x)) });
    if (d.status === "approved") setToast(`Draft to ${d.person} approved. Nothing was sent.`);
    refresh().catch(() => {});
  }

  const s = data?.summary;
  const overdueCount = s ? s.reminder_1 + s.reminder_2 + s.escalate + s.wait : 0;

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6">
      <header className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-900">Outstanding Items Chaser</h1>
          <p className="text-sm text-stone-500">Find what's overdue, draft one reminder per person, you approve every email.</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {aiMode && (
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${aiMode === "live" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
              {aiMode === "live" ? `AI: live (${providers.map(providerLabel).join(" → ")})` : "AI: STUB MODE (no key)"}
            </span>
          )}
          <input ref={fileRef} type="file" accept=".xlsx" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
          <Button variant="primary" onClick={() => fileRef.current?.click()} disabled={loading !== null}>
            {data ? "Upload new register" : "Upload Excel register"}
          </Button>
        </div>
      </header>

      {error && (
        <div className="flex items-start gap-3 rounded-md bg-red-50 px-4 py-2.5 text-sm text-red-800 ring-1 ring-red-200">
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-500">✕</button>
        </div>
      )}
      {loading && <div className="rounded-md bg-stone-200 px-4 py-2 text-sm text-stone-700">{loading}</div>}
      {aiMode === "stub" && data && (
        <div className="rounded-md bg-amber-50 px-4 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          Stub mode: drafts come from a fixed template, not AI. Add GEMINI_API_KEY, GROQ_API_KEY, ANTHROPIC_API_KEY or OPENAI_API_KEY to backend/.env and restart the backend.
        </div>
      )}

      {!data && !loading && (
        <Card className="p-10 text-center">
          <h2 className="mb-1 text-lg font-semibold">Start by loading your register</h2>
          <p className="mb-4 text-sm text-stone-500">An .xlsx file with Register, Contacts and Settings sheets, e.g. data/project-1-sample-data.xlsx</p>
          <Button variant="primary" onClick={() => fileRef.current?.click()}>Choose Excel file</Button>
        </Card>
      )}

      {data && s && (
        <>
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-stone-600">
              <span>Today: <b className="text-stone-900">{fmtDate(data.settings.today)}</b></span>
              <span>Remind again after <b className="text-stone-900">{data.settings.reminder_interval_days} days</b></span>
              <span>Escalate after <b className="text-stone-900">{data.settings.reminders_before_escalation} reminders</b></span>
              <span className="text-stone-400">(from the Settings sheet)</span>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-10">
              <Stat label="Total" value={s.total} />
              <Stat label="Overdue" value={overdueCount} strong />
              {(["escalate", "reminder_2", "reminder_1", "wait", "no_due_date", "not_overdue", "received", "cancelled"] as const).map((k) => (
                <div key={k} className="rounded-md bg-stone-50 px-2 py-1.5">
                  <div className="text-xl font-semibold tabular-nums">{s[k]}</div>
                  <StageBadge stage={k} short />
                </div>
              ))}
            </div>
          </Card>

          <nav className="flex gap-1 border-b border-stone-300">
            {([
              ["overdue", `Overdue (${overdueCount})`],
              ["drafts", `Email drafts (${data.drafts.length})`],
              ["flags", `Data-quality flags (${data.flags.length})`],
            ] as [Tab, string][]).map(([t, label]) => (
              <button key={t} type="button" onClick={() => setTab(t)}
                className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === t ? "border-stone-900 text-stone-900" : "border-transparent text-stone-500 hover:text-stone-800"}`}>
                {label}
              </button>
            ))}
          </nav>

          {tab === "overdue" && <OverdueView items={data.items} people={data.people} busyId={busyId} onReceived={markReceived} />}
          {tab === "drafts" && (
            <DraftsView drafts={data.drafts} people={data.people} items={data.items} generating={loading !== null}
              onGenerate={generate} onChange={onDraft} onError={setError} />
          )}
          {tab === "flags" && <FlagsView flags={data.flags} busyId={busyId} onConfirmDates={confirmDates} />}
        </>
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 rounded-md bg-stone-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div>
      )}
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`rounded-md px-2 py-1.5 ${strong ? "bg-red-50" : "bg-stone-50"}`}>
      <div className={`text-xl font-semibold tabular-nums ${strong ? "text-red-700" : ""}`}>{value}</div>
      <div className="text-xs font-medium text-stone-500">{label}</div>
    </div>
  );
}
