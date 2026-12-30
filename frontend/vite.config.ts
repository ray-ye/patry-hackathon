import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// /api is proxied to the FastAPI backend, so the browser never needs CORS or keys.
export default defineConfig({
  plugins: [react(), tailwindcss()],
// API_TARGET overrides it only for local testing against another backend; the default stays port 8000.
  server: { port: 5173, proxy: { "/api": process.env.API_TARGET ?? "http://localhost:8000" } },
});
