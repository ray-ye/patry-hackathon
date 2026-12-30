import {
  AddressBook, Archive, ClockCountdown, EnvelopeSimple, Flag, ListChecks, Moon, SidebarSimple, SquaresFour, Sun,
  type Icon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { focusRing, interactive } from "../components/ui";
import { fmtDate, OVERDUE_STAGES, PROVIDER_LABEL } from "../lib/format";
import { useData } from "../state/data";
import { useThemeMode } from "../state/theme";

interface NavItem { to: string; label: string; icon: Icon; count?: number }

const COLLAPSE_KEY = "chaseboard_sidebar_collapsed";
const MOBILE_QUERY = "(max-width: 767px)";

function useIsMobile() {
  const [mobile, setMobile] = useState(() => window.matchMedia?.(MOBILE_QUERY).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(MOBILE_QUERY);
    if (!mq) return;
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return mobile;
}

export function Shell() {
  const { mode, toggle } = useThemeMode();
  const { pathname } = useLocation();
  const mobile = useIsMobile();
  // Desktop: collapsed or expanded, remembered. Phones: always a narrow rail; the full
  // sidebar opens as an overlay so it never squeezes the page.
  const [desktopCollapsed, setDesktopCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === "1");
  const [mobileOpen, setMobileOpen] = useState(false);
  const collapsed = mobile ? !mobileOpen : desktopCollapsed;
  const overlay = mobile && mobileOpen;

  useEffect(() => { localStorage.setItem(COLLAPSE_KEY, desktopCollapsed ? "1" : "0"); }, [desktopCollapsed]);
  useEffect(() => { setMobileOpen(false); }, [pathname, mobile]);
  useEffect(() => {
    if (!overlay) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMobileOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlay]);
  const onToggle = () => (mobile ? setMobileOpen((o) => !o) : setDesktopCollapsed((c) => !c));

  return (
    <div className="flex min-h-[100dvh] bg-canvas text-ink">
      <a href="#main" className={`sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-btn focus:bg-cta focus:px-3 focus:py-2 focus:text-cta-ink ${focusRing}`}>
        Skip to main content
      </a>
      {overlay && (
        <>
          <div className="w-[4.25rem] shrink-0" aria-hidden="true" />
          <button type="button" aria-label="Close navigation" onClick={() => setMobileOpen(false)}
            className="fixed inset-0 z-30 cursor-pointer bg-[rgb(20_20_19/0.45)]" />
        </>
      )}
      <Sidebar collapsed={collapsed} overlay={overlay} onToggle={onToggle} mode={mode} onToggleMode={toggle} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header />
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1400px] flex-1 px-4 pb-16 pt-6 outline-none sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function Sidebar({ collapsed, overlay, onToggle, mode, onToggleMode }:
  { collapsed: boolean; overlay: boolean; onToggle: () => void; mode: "light" | "dark"; onToggleMode: () => void }) {
  const { items, drafts, flags, status, aiMode, providers } = useData();
  const ready = status === "ready";
  const overdue = items.filter((i) => OVERDUE_STAGES.includes(i.stage)).length;
  const pendingDrafts = drafts.filter((d) => d.status === "draft").length;

  const groups: { heading: string; items: NavItem[] }[] = [
    { heading: "Chase", items: [
      { to: "/", label: "Overview", icon: SquaresFour },
      { to: "/overdue", label: "Overdue", icon: ClockCountdown, count: ready ? overdue : undefined },
      { to: "/drafts", label: "Email Drafts", icon: EnvelopeSimple, count: ready && pendingDrafts ? pendingDrafts : undefined },
    ] },
    { heading: "Review", items: [
      { to: "/flags", label: "Flags", icon: Flag, count: ready && flags.length ? flags.length : undefined },
      { to: "/archive", label: "Archive", icon: Archive },
      { to: "/contacts", label: "Contacts", icon: AddressBook },
    ] },
  ];

  const aiText = aiMode === "live"
    ? `AI live: ${providers.map((p) => PROVIDER_LABEL[p] ?? p).join(", ") || "on"}`
    : aiMode === "stub" ? "AI stub mode (no key)" : "AI status unknown";

  return (
    <aside id="sidebar" aria-label="Main navigation"
      className={`top-0 flex h-[100dvh] shrink-0 flex-col border-r border-side-line bg-side text-side-ink transition-[width] duration-200 ease-out ${
        overlay ? "fixed left-0 z-40 shadow-float" : "sticky"} ${collapsed ? "w-[4.25rem]" : "w-60"}`}>
      <div className={`flex items-center gap-2.5 px-3 pb-3 pt-4 ${collapsed ? "flex-col" : ""}`}>
        <span className="grid size-9 shrink-0 place-items-center rounded-btn bg-side-active text-side-active-ink" aria-hidden="true">
          <ListChecks size={20} weight="bold" />
        </span>
        {!collapsed && (
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate font-semibold">Chaseboard</p>
            <p className="truncate text-xs text-side-muted">Outstanding items</p>
          </div>
        )}
        <button type="button" onClick={onToggle} aria-expanded={!collapsed} aria-controls="sidebar"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={`group relative grid size-8 place-items-center rounded-btn text-side-muted hover:bg-side-active hover:text-side-active-ink ${interactive} ${focusRing}`}>
          <SidebarSimple size={18} aria-hidden="true" />
          {collapsed && <Tooltip text="Expand sidebar" />}
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-2 py-2">
        {groups.map((g) => (
          <div key={g.heading}>
            {collapsed ? <div className="mx-3 mb-2 border-t border-side-line" aria-hidden="true" /> :
              <p className="mb-1.5 px-3 text-xs font-medium text-side-muted">{g.heading}</p>}
            <ul className="space-y-0.5">
              {g.items.map((item) => (
                <li key={item.to}>
                  <NavLink to={item.to} end
                    className={({ isActive }) =>
                      `group relative flex items-center gap-3 rounded-btn px-3 py-2 text-sm font-medium ${interactive} ${focusRing} ${collapsed ? "justify-center" : ""} ${
                        isActive ? "bg-side-active text-side-active-ink shadow-[inset_0_0_0_1px_var(--side-line)]" : "text-side-muted hover:bg-side-active/70 hover:text-side-ink"}`}>
                    <item.icon size={19} aria-hidden="true" className="shrink-0 transition-[scale] duration-150 motion-safe:group-hover:scale-110" />
                    <span className={collapsed ? "sr-only" : "flex-1 truncate"}>{item.label}</span>
                    {item.count !== undefined && !collapsed && (
                      <span className="tnum rounded-badge bg-side-line px-1.5 text-xs text-side-ink">{item.count}</span>
                    )}
                    {item.count !== undefined && collapsed && <span className="sr-only">, {item.count}</span>}
                    {collapsed && <Tooltip text={item.count !== undefined ? `${item.label} (${item.count})` : item.label} />}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="space-y-2 border-t border-side-line p-3">
        <button type="button" role="switch" aria-checked={mode === "dark"} onClick={onToggleMode}
          aria-label="Dark mode"
          className={`group relative flex w-full items-center gap-3 rounded-btn px-2 py-1.5 text-sm text-side-muted hover:bg-side-active/70 hover:text-side-ink ${interactive} ${focusRing} ${collapsed ? "justify-center" : ""}`}>
          {mode === "dark" ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
          {!collapsed && (
            <>
              <span className="flex-1 text-left">Dark mode</span>
              <span aria-hidden="true" className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${mode === "dark" ? "bg-accent" : "bg-side-line"}`}>
                <span className={`absolute left-0 top-0.5 size-4 rounded-full bg-white shadow transition-transform ${mode === "dark" ? "translate-x-[18px]" : "translate-x-0.5"}`} />
              </span>
            </>
          )}
          {collapsed && <Tooltip text={mode === "dark" ? "Dark mode on" : "Dark mode off"} />}
        </button>
        {!collapsed && <p className="px-2 text-xs text-side-muted">{aiText}</p>}
      </div>
    </aside>
  );
}

function Tooltip({ text }: { text: string }) {
  return (
    <span role="tooltip"
      className="pointer-events-none absolute left-full top-1/2 z-30 ml-3 hidden -translate-y-1/2 whitespace-nowrap rounded-btn bg-ink px-2 py-1 text-xs font-medium text-canvas shadow-float group-hover:block group-focus-visible:block">
      {text}
    </span>
  );
}

const VIEW_TITLES: Record<string, string> = { "": "Overview", overdue: "Overdue", drafts: "Email Drafts", flags: "Flags", archive: "Archive", contacts: "Contacts" };

function Header() {
  const { pathname } = useLocation();
  const { today, status } = useData();
  const title = VIEW_TITLES[pathname.split("/")[1] ?? ""] ?? "Overview";

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-canvas/90 backdrop-blur supports-[backdrop-filter]:bg-canvas/80">
      <div className="mx-auto flex h-14 w-full max-w-[1400px] items-center gap-4 px-4 sm:px-6 lg:px-8">
        <p className="min-w-0 truncate text-sm">
          <span className="text-muted">Chaseboard</span>
          <span className="px-2 text-line-strong" aria-hidden="true">/</span>
          <span className="font-medium text-ink">{title}</span>
        </p>
        {status === "ready" && today && (
          <p className="ml-auto hidden text-sm text-muted md:block">Today is <span className="text-ink">{fmtDate(today)}</span></p>
        )}
      </div>
    </header>
  );
}
