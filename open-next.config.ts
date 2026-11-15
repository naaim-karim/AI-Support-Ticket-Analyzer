import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No incremental cache (R2) needed: the only dynamic part of this app is the API routes.
export default defineCloudflareConfig({});
