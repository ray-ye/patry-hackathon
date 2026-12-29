import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource/ibm-plex-sans/300.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/sofia-sans/400.css";
import "@fontsource/sofia-sans/500.css";
import "@fontsource/sofia-sans/600.css";
import "./index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Shell } from "./layout/Shell";
import { DEFAULT_SKIN } from "./skins";
import { DataProvider } from "./state/data";
import { HintsProvider } from "./state/hints";
import { ArchiveView } from "./views/ArchiveView";
import { DraftsView } from "./views/DraftsView";
import { FlagsView } from "./views/FlagsView";
import { OverdueView } from "./views/OverdueView";
import { OverviewView } from "./views/OverviewView";

// Providers sit above the routes, so every skin (/intercom, /ibm, /mastercard)
// shares one data layer: switching skins keeps the loaded register and drafts.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <HintsProvider>
        <DataProvider>
          <Routes>
            <Route path="/" element={<Navigate to={`/${DEFAULT_SKIN}`} replace />} />
            <Route path="/:skin" element={<Shell />}>
              <Route index element={<OverviewView />} />
              <Route path="overdue" element={<OverdueView />} />
              <Route path="drafts" element={<DraftsView />} />
              <Route path="flags" element={<FlagsView />} />
              <Route path="archive" element={<ArchiveView />} />
              <Route path="*" element={<Navigate to="." replace />} />
            </Route>
          </Routes>
        </DataProvider>
      </HintsProvider>
    </BrowserRouter>
  </StrictMode>,
);
