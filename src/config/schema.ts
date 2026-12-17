import { z } from "zod";

export const VendorSchema = z.enum(["firebase", "ga4", "adjust", "appsflyer", "facebook", "tiktok", "insider", "amplitude", "dataroid"]);
export type Vendor = z.infer<typeof VendorSchema>;

export const ConfigSchema = z
  .object({
    proxy: z
      .object({
        host: z.string().default("127.0.0.1"),
        port: z.number().int().min(1).max(65535).default(2000),
        captureTimeoutSeconds: z.number().int().min(1).default(60),
        captureGracePeriodSeconds: z.number().int().min(0).default(5)
      })
      .default({}),
    android: z
      .object({
        packageName: z.string().min(1),
        clearAppDataBeforeRun: z.boolean().default(true),
        installBeforeRun: z.boolean().default(true),
        setProxyAutomatically: z.boolean().default(true),
        emulatorHostAlias: z.string().default("10.0.2.2"),
        serial: z.string().optional()
      })
      .strict(),
    runner: z
      .object({
        type: z.enum(["maestro"]).default("maestro"),
        maestroBinary: z.string().default("maestro"),
        extraArgs: z.array(z.string()).default([])
      })
      .default({}),
    capture: z
      .object({
        vendors: z.array(VendorSchema).default(["firebase", "ga4", "adjust"]),
        includeUnknownRequests: z.boolean().default(false),
        extraHosts: z.array(z.string()).default([]),
        logcatTag: z.string().default("ANALYTICS_TEST"),
        /** Default ON: capture every HTTPS request mitmproxy sees, not just
         *  the known analytics hosts, so nothing is missed when an SDK uses an
         *  unexpected host. Known vendors still land in their tabs; the rest
         *  show under Other/Debug. Set false to restrict to known hosts. */
        captureAll: z.boolean().default(true),
        /** Bank mode: decrypt ONLY known analytics hosts (+extraHosts) and
         *  tunnel everything else untouched, for apps that pin their own API
         *  certificate. Toggled from the UI; the UI choice is persisted in
         *  proxy-mode.json next to the config and overrides this default. */
        analyticsOnly: z.boolean().default(false)
      })
      .default({}),
    reports: z
      .object({
        outputDir: z.string().default("./reports"),
        html: z.boolean().default(true),
        json: z.boolean().default(true),
        raw: z.boolean().default(true)
      })
      .default({}),
    setup: z
      .object({
        webPort: z.number().int().min(1).max(65535).default(9080),
        bindHost: z.string().default("0.0.0.0"),
        deepLinkScheme: z.string().default("analytics-test"),
        openBrowser: z.boolean().default(false)
      })
      .default({})
  })
  .strict();

export type AnalyticsTestConfig = z.infer<typeof ConfigSchema>;

export const DEFAULT_CONFIG_FILENAME = "analytics-test.config.yaml";
