#!/usr/bin/env node
import { Command } from "commander";
import { runInit } from "./commands/init.js";
import { runDoctor } from "./commands/doctor.js";
import { runRun } from "./commands/run.js";
import { runNormalize } from "./commands/normalize.js";
import { runValidate } from "./commands/validate.js";
import { runSetup } from "./commands/setup.js";
import { runProxyStart, runProxyClear } from "./commands/proxy.js";
import { log } from "../utils/log.js";

async function main(): Promise<void> {
  const program = new Command();
  const cwd = process.cwd();

  program
    .name("analytics-test")
    .description(
      "Automated analytics SDK event testing for native mobile apps " +
        "(Firebase, GA4, Adjust). Drives the app via Maestro, captures network with mitmproxy, " +
        "normalizes vendor payloads, validates against YAML expectations."
    )
    .version("0.1.0");

  program
    .command("init")
    .description("Scaffold config, example flow + expectation, Android/iOS snippets")
    .option("-f, --force", "overwrite existing files", false)
    .action(async (opts: { force?: boolean }) => {
      const code = await runInit(cwd, { force: opts.force ?? false });
      process.exit(code);
    });

  program
    .command("doctor")
    .description("Diagnose environment (adb, maestro, mitmdump, config, ports, CA cert)")
    .option("--platform <platform>", "android | ios", "android")
    .option("--config <path>", "path to analytics-test.config.yaml")
    .option("--json", "emit JSON instead of human output", false)
    .option("--fix", "auto-fix what can be fixed (CA cert, emulator proxy)", false)
    .action(async (opts: { platform: string; config?: string; json?: boolean; fix?: boolean }) => {
      const platform = opts.platform === "ios" ? "ios" : "android";
      const code = await runDoctor(cwd, {
        platform,
        ...(opts.config ? { configPath: opts.config } : {}),
        json: opts.json ?? false,
        fix: opts.fix ?? false
      });
      process.exit(code);
    });

  const setup = program.command("setup").description("Local guided device setup wizard");
  setup
    .command("device")
    .description("Generic wizard — opens picker page with Android + iOS choices")
    .option("--config <path>", "path to analytics-test.config.yaml")
    .action(async (opts: { config?: string }) => {
      const code = await runSetup(cwd, {
        focus: "device",
        ...(opts.config ? { configPath: opts.config } : {})
      });
      process.exit(code);
    });
  setup
    .command("android")
    .description("Android setup — QR + cert + adb proxy auto-set when emulator is online")
    .option("--config <path>", "path to analytics-test.config.yaml")
    .action(async (opts: { config?: string }) => {
      const code = await runSetup(cwd, {
        focus: "android",
        ...(opts.config ? { configPath: opts.config } : {})
      });
      process.exit(code);
    });
  setup
    .command("ios")
    .description("iOS setup — cert profile + manual Wi-Fi proxy walkthrough")
    .option("--config <path>", "path to analytics-test.config.yaml")
    .action(async (opts: { config?: string }) => {
      const code = await runSetup(cwd, {
        focus: "ios",
        ...(opts.config ? { configPath: opts.config } : {})
      });
      process.exit(code);
    });

  const proxy = program.command("proxy").description("Standalone proxy lifecycle");
  proxy
    .command("start")
    .description("Run mitmdump in the foreground with live captured-count")
    .option("--config <path>", "path to analytics-test.config.yaml")
    .action(async (opts: { config?: string }) => {
      const code = await runProxyStart(cwd, {
        ...(opts.config ? { configPath: opts.config } : {})
      });
      process.exit(code);
    });
  proxy
    .command("clear")
    .description("Clear http_proxy on all online adb devices; print iOS manual reminder")
    .option("--config <path>", "path to analytics-test.config.yaml")
    .action(async (opts: { config?: string }) => {
      const code = await runProxyClear(cwd, {
        ...(opts.config ? { configPath: opts.config } : {})
      });
      process.exit(code);
    });

  program
    .command("run")
    .description("Run a flow with capture + validation + reports")
    .requiredOption("--platform <platform>", "android | ios")
    .option("--app <path>", "APK (Android) or .app/.ipa (iOS, optional)")
    .requiredOption("--flow <path>", "Maestro flow YAML")
    .requiredOption("--expect <path>", "Expectations YAML")
    .option("--config <path>", "path to analytics-test.config.yaml")
    .action(
      async (opts: {
        platform: string;
        app?: string;
        flow: string;
        expect: string;
        config?: string;
      }) => {
        if (opts.platform !== "android" && opts.platform !== "ios") {
          log.error(`Unknown platform '${opts.platform}'. Use 'android' or 'ios'.`);
          process.exit(2);
        }
        const code = await runRun(cwd, {
          platform: opts.platform,
          ...(opts.app ? { app: opts.app } : {}),
          flow: opts.flow,
          expect: opts.expect,
          ...(opts.config ? { config: opts.config } : {})
        });
        process.exit(code);
      }
    );

  program
    .command("normalize")
    .description("Re-normalize a raw-requests.jsonl into normalized-events.json (offline)")
    .requiredOption("--raw <path>", "raw-requests.jsonl")
    .requiredOption("--out <path>", "output normalized-events.json")
    .option("--include-unknown", "keep requests that did not match any vendor", false)
    .action(async (opts: { raw: string; out: string; includeUnknown?: boolean }) => {
      const code = await runNormalize(cwd, {
        raw: opts.raw,
        out: opts.out,
        includeUnknown: opts.includeUnknown ?? false
      });
      process.exit(code);
    });

  program
    .command("validate")
    .description("Validate normalized-events.json against an expectations YAML (offline)")
    .requiredOption("--events <path>", "normalized-events.json")
    .requiredOption("--expect <path>", "expectations YAML")
    .option("--out <path>", "write a ValidationResult JSON")
    .option("--run-started-at <iso>", "treat ISO timestamp as the run start (for withinSeconds)")
    .action(
      async (opts: { events: string; expect: string; out?: string; runStartedAt?: string }) => {
        const code = await runValidate(cwd, {
          events: opts.events,
          expect: opts.expect,
          ...(opts.out ? { out: opts.out } : {}),
          ...(opts.runStartedAt ? { runStartedAt: opts.runStartedAt } : {})
        });
        process.exit(code);
      }
    );

  await program.parseAsync(process.argv);
}

main().catch((err: unknown) => {
  log.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(2);
});
