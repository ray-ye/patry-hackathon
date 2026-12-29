import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Shell } from "./layout/Shell";
import { DataProvider } from "./state/data";
import { HintsProvider } from "./state/hints";
import { ArchiveView } from "./views/ArchiveView";
import { DraftsView } from "./views/DraftsView";
import { FlagsView } from "./views/FlagsView";
import { OverdueView } from "./views/OverdueView";
import { OverviewView } from "./views/OverviewView";

// Old prototype skin prefixes. Any link that still uses one lands on the Overview.
const LEGACY_PREFIXES = ["intercom", "ibm", "mastercard"];

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <HintsProvider>
        <DataProvider>
          <Routes>
            <Route path="/" element={<Shell />}>
              <Route index element={<OverviewView />} />
              <Route path="overdue" element={<OverdueView />} />
              <Route path="drafts" element={<DraftsView />} />
              <Route path="flags" element={<FlagsView />} />
              <Route path="archive" element={<ArchiveView />} />
              {LEGACY_PREFIXES.map((p) => <Route key={p} path={`${p}/*`} element={<Navigate to="/" replace />} />)}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </DataProvider>
      </HintsProvider>
    </BrowserRouter>
  </StrictMode>,
);
