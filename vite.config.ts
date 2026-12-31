import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    cloudflare({
      // Use public/_headers in development too, so the content security policy is always on.
      experimental: { headersAndRedirectsDevModeSupport: true },
    }),
  ],
});
