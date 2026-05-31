import { loadConfig } from "../config/load.js";
import { createRunContext, type RunInput, type RunContext } from "./run-context.js";
import { commandExists } from "../utils/exec.js";
import { sleep, nowIso } from "../utils/time.js";
import { copy, writeJson } from "../utils/fs.js";
import { log } from "../utils/log.js";
import { MitmproxyRunner } from "../proxy/mitmproxy-runner.js";
import { AndroidDeviceManager } from "../device/android-device-manager.js";
import { MaestroRunner } from "../runner/maestro-runner.js";
import { readCapturedRequests } from "./read-captured.js";
import { normalizeRequests } from "../normalizers/normalize.js";
import { normalizeLogcatLine } from "../normalizers/logcat-normalizer.js";
import { readExpectationFile, validateExpectations } from "../validator/validate.js";
import { writeJsonReport } from "../reporter/json-reporter.js";
import { writeHtmlReport } from "../reporter/html-reporter.js";
import { printTerminalReport } from "../reporter/terminal-reporter.js";
import type { RunReport } from "../reporter/report-types.js";
import type { NormalizedEvent } from "../normalizers/normalized-event.js";

export type RunOutcome = {
  status: "passed" | "failed";
  report: RunReport;
  reportJsonPath: string;
  reportHtmlPath: string;
};

export async function runAnalyticsTest(input: RunInput): Promise<RunOutcome> {
  const config = await loadConfig(input.configPath, input.cwd);
  const ctx = await createRunContext(input, config);

  log.header("Analytics Test");
  log.dim(`Run ID:   ${ctx.runId}`);
  log.dim(`Platform: ${input.platform}`);
  if (input.appPath) log.dim(`App:      ${input.appPath}`);
  log.dim(`Flow:     ${input.flowPath}`);
  log.dim(`Expect:   ${input.expectPath}`);

  if (input.platform === "android") {
    return runAndroid(ctx);
  }
  return runIos(ctx);
}

async function runAndroid(ctx: RunContext): Promise<RunOutcome> {
  const { input, config } = ctx;
  await ensureToolsAvailable(["adb", config.runner.maestroBinary, "mitmdump"]);

  const expectations = await readExpectationFile(input.expectPath);

  const device = new AndroidDeviceManager();
  const deviceInfo = await device.ensureDevice(config.android.serial);
  log.dim(`Device:   ${deviceInfo.serial}${deviceInfo.model ? ` (${deviceInfo.model})` : ""}`);

  const proxy = new MitmproxyRunner({
    host: config.proxy.host,
    port: config.proxy.port,
    outputFile: ctx.paths.rawRequests,
    logFile: ctx.paths.proxyLog,
    vendors: config.capture.vendors,
    extraHosts: config.capture.extraHosts
  });

  const logcatEvents: NormalizedEvent[] = [];
  let logcatHandle: { stop(): Promise<void> } | null = null;

  try {
    log.step(`[1/7] Starting proxy on ${config.proxy.host}:${config.proxy.port}`);
    await proxy.start();

    if (config.android.setProxyAutomatically) {
      log.step(`[2/7] Configuring Android proxy → ${config.android.emulatorHostAlias}:${config.proxy.port}`);
      await device.setHttpProxy(
        deviceInfo.serial,
        config.android.emulatorHostAlias,
        config.proxy.port
      );
    } else {
      log.step(`[2/7] Skipping device proxy (setProxyAutomatically=false)`);
    }

    if (config.android.installBeforeRun && input.appPath) {
      log.step(`[3/7] Installing ${input.appPath}`);
      await device.installApp(deviceInfo.serial, input.appPath);
    } else {
      log.step(`[3/7] Skipping install (installBeforeRun=false or no --app)`);
    }

    if (config.android.clearAppDataBeforeRun) {
      log.step(`[4/7] Clearing app data for ${config.android.packageName}`);
      await device.clearAppData(deviceInfo.serial, config.android.packageName);
    } else {
      log.step(`[4/7] Skipping clear (clearAppDataBeforeRun=false)`);
    }

    logcatHandle = await device.tailLogcat(deviceInfo.serial, config.capture.logcatTag, (line) => {
      const evt = normalizeLogcatLine(line, config.capture.logcatTag, nowIso());
      if (evt) logcatEvents.push(evt);
    });

    log.step(`[5/7] Running Maestro flow ${input.flowPath}`);
    const runner = new MaestroRunner({
      binary: config.runner.maestroBinary,
      extraArgs: config.runner.extraArgs,
      logFile: ctx.paths.flowLog
    });
    const flowResult = await runner.run(input.flowPath);

    await sleep(config.proxy.captureGracePeriodSeconds * 1000);

    log.step(`[6/7] Normalizing captured requests`);
    await proxy.stop();
    await logcatHandle.stop();
    logcatHandle = null;

    const capturedRequests = await readCapturedRequests(ctx.paths.rawRequests);
    const proxyEvents = normalizeRequests(capturedRequests, {
      includeUnknown: config.capture.includeUnknownRequests
    });
    const allEvents = [...proxyEvents, ...logcatEvents].sort((a, b) =>
      a.receivedAt.localeCompare(b.receivedAt)
    );
    await writeJson(ctx.paths.normalizedEvents, allEvents);

    log.step(`[7/7] Validating expectations`);
    const validation = validateExpectations(expectations, allEvents, ctx.startedAt);

    return await finalizeAndReport(ctx, flowResult, allEvents, validation);
  } finally {
    if (logcatHandle) {
      try {
        await logcatHandle.stop();
      } catch {
        /* best-effort */
      }
    }
    try {
      await proxy.stop();
    } catch {
      /* best-effort */
    }
    if (config.android.setProxyAutomatically) {
      try {
        await device.clearHttpProxy(deviceInfo.serial);
      } catch (err) {
        log.warn(`Failed to clear emulator proxy: ${(err as Error).message}`);
      }
    }
    await captureContextSnapshot(ctx);
  }
}

async function runIos(ctx: RunContext): Promise<RunOutcome> {
  const { input, config } = ctx;
  await ensureToolsAvailable([config.runner.maestroBinary, "mitmdump"]);

  log.dim(
    `iOS: device proxy + cert trust are user-managed. Run 'analytics-test setup ios' if you haven't yet.`
  );

  const expectations = await readExpectationFile(input.expectPath);
  const proxy = new MitmproxyRunner({
    host: config.proxy.host,
    port: config.proxy.port,
    outputFile: ctx.paths.rawRequests,
    logFile: ctx.paths.proxyLog,
    vendors: config.capture.vendors,
    extraHosts: config.capture.extraHosts
  });

  try {
    log.step(`[1/5] Starting proxy on ${config.proxy.host}:${config.proxy.port}`);
    await proxy.start();

    log.step(`[2/5] Skipping device install (iOS: install manually or via xcrun simctl)`);

    log.step(`[3/5] Running Maestro flow ${input.flowPath}`);
    const runner = new MaestroRunner({
      binary: config.runner.maestroBinary,
      extraArgs: config.runner.extraArgs,
      logFile: ctx.paths.flowLog
    });
    const flowResult = await runner.run(input.flowPath);

    await sleep(config.proxy.captureGracePeriodSeconds * 1000);

    log.step(`[4/5] Normalizing captured requests`);
    await proxy.stop();

    const capturedRequests = await readCapturedRequests(ctx.paths.rawRequests);
    const events = normalizeRequests(capturedRequests, {
      includeUnknown: config.capture.includeUnknownRequests
    }).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
    await writeJson(ctx.paths.normalizedEvents, events);

    log.step(`[5/5] Validating expectations`);
    const validation = validateExpectations(expectations, events, ctx.startedAt);

    return await finalizeAndReport(ctx, flowResult, events, validation);
  } finally {
    try {
      await proxy.stop();
    } catch {
      /* best-effort */
    }
    await captureContextSnapshot(ctx);
  }
}

async function finalizeAndReport(
  ctx: RunContext,
  flowResult: import("../runner/app-runner.js").FlowResult,
  allEvents: NormalizedEvent[],
  validation: import("../validator/validation-result.js").ValidationResult
): Promise<RunOutcome> {
  const { input, config } = ctx;
  const finishedAt = new Date();
  const report: RunReport = {
    schemaVersion: 1,
    runId: ctx.runId,
    status: validation.failedCount > 0 || flowResult.status === "failed" ? "failed" : "passed",
    platform: input.platform,
    app: input.appPath,
    flow: input.flowPath,
    expectation: input.expectPath,
    startedAt: ctx.startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - ctx.startedAt.getTime(),
    summary: {
      passed: validation.passedCount,
      failed: validation.failedCount,
      warnings: validation.warningCount,
      eventsCaptured: allEvents.length
    },
    flowResult,
    validation,
    events: allEvents
  };

  if (config.reports.json) await writeJsonReport(ctx.paths.reportJson, report);
  if (config.reports.html) await writeHtmlReport(ctx.paths.reportHtml, report);

  printTerminalReport(report);
  log.header("Reports:");
  if (config.reports.json) log.info(ctx.paths.reportJson);
  if (config.reports.html) log.info(ctx.paths.reportHtml);
  log.dim(`Raw archive: ${ctx.paths.rawRequests}`);

  return {
    status: report.status,
    report,
    reportJsonPath: ctx.paths.reportJson,
    reportHtmlPath: ctx.paths.reportHtml
  };
}

async function ensureToolsAvailable(tools: string[]): Promise<void> {
  const missing: string[] = [];
  for (const tool of tools) {
    if (!(await commandExists(tool))) missing.push(tool);
  }
  if (missing.length > 0) {
    throw new Error(
      `Required tool(s) not found in PATH: ${missing.join(", ")}. ` +
        `Run 'analytics-test doctor --platform android' for setup instructions.`
    );
  }
}

async function captureContextSnapshot(ctx: RunContext): Promise<void> {
  try {
    await writeJson(`${ctx.paths.root}/context.json`, {
      runId: ctx.runId,
      startedAt: ctx.startedAt.toISOString(),
      input: ctx.input,
      paths: ctx.paths
    });
  } catch {
    /* best-effort */
  }
  try {
    await copy(ctx.paths.rawRequests, `${ctx.paths.root}/raw-requests.har.jsonl`);
  } catch {
    /* file may not exist if proxy never received traffic */
  }
}

export type { RunContext };
