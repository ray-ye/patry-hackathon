import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Shell } from "./layout/Shell";
import { DataProvider } from "./state/data";
import { HintsProvider } from "./state/hints";
import { ToastProvider } from "./state/toast";
import { ArchiveView } from "./views/ArchiveView";
import { ContactsView } from "./views/ContactsView";
import { DraftsView } from "./views/DraftsView";
import { FlagsView } from "./views/FlagsView";
import { OverdueView } from "./views/OverdueView";
import { OverviewView } from "./views/OverviewView";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <HintsProvider>
        <ToastProvider>
        <DataProvider>
          <Routes>
            <Route path="/" element={<Shell />}>
              <Route index element={<OverviewView />} />
              <Route path="overdue" element={<OverdueView />} />
              <Route path="drafts" element={<DraftsView />} />
              <Route path="flags" element={<FlagsView />} />
              <Route path="archive" element={<ArchiveView />} />
              <Route path="contacts" element={<ContactsView />} />
              {/* One catch-all: any unknown path, old bookmarks included, lands on the Overview. */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </DataProvider>
        </ToastProvider>
      </HintsProvider>
    </BrowserRouter>
  </StrictMode>,
);
