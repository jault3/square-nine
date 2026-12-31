import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "square-nine",
    entrypoint,
    compatibilityDate: "2026-12-01",
    // The only public address. To deploy your own copy, use a domain in your Cloudflare account,
    // or remove this line and set workersDev to true.
    domains: ["squarenine.app"],
    workersDev: false,
    previewUrls: false,
    // Static files come from public/.
    assets: {
      // Room links such as /r/ABCD2345 all load the same page.
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    exports: {
      Room: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      // Per visitor address, per Cloudflare location. The namespace only has to be unique in your account.
      CREATE_LIMIT: bindings.rateLimit({ namespace: "9001", simple: { limit: 10, period: 60 } }),
      ROOM_LIMIT: bindings.rateLimit({ namespace: "9002", simple: { limit: 60, period: 60 } }),
    },
    // Invocation logs record request URLs, which contain room codes. Errors are still logged.
    observability: { logs: { enabled: true, invocationLogs: false } },
  },
});
