import { execa, type Subprocess } from "execa";
import { createInterface } from "node:readline";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, tryRun, ExecError } from "../utils/exec.js";
import { systemCertInstallScript } from "../setup/android-ca.js";
import type { DeviceInfo, DeviceManager, LogcatHandle } from "./device-manager.js";

export class AndroidDeviceManager implements DeviceManager {
  private readonly adb: string;

  constructor(adbBinary = "adb") {
    this.adb = adbBinary;
  }

  async listDevices(): Promise<DeviceInfo[]> {
    const { stdout } = await run(this.adb, ["devices", "-l"]);
    const lines = stdout.split(/\r?\n/).slice(1).filter((l) => l.trim().length > 0);
    return lines.map((line) => {
      const parts = line.trim().split(/\s+/);
      const serial = parts[0] ?? "";
      const state = parts[1] ?? "unknown";
      const modelToken = parts.find((p) => p.startsWith("model:"));
      const model = modelToken ? modelToken.slice("model:".length) : undefined;
      return { serial, state, model };
    });
  }

  async ensureDevice(serial?: string): Promise<DeviceInfo> {
    const devices = await this.listDevices();
    const usable = devices.filter((d) => d.state === "device");
    if (usable.length === 0) {
      throw new Error(
        `No Android devices in state 'device' detected via adb. Connect an emulator or USB device and try again.`
      );
    }
    if (serial) {
      const match = usable.find((d) => d.serial === serial);
      if (!match) {
        throw new Error(
          `Configured device serial '${serial}' not found. Available: ${usable.map((d) => d.serial).join(", ") || "<none>"}`
        );
      }
      return match;
    }
    if (usable.length > 1) {
      throw new Error(
        `Multiple devices connected (${usable.map((d) => d.serial).join(", ")}). Set 'android.serial' in analytics-test.config.yaml.`
      );
    }
    return usable[0]!;
  }

  async installApp(serial: string, apkPath: string): Promise<void> {
    await run(this.adb, ["-s", serial, "install", "-r", "-t", apkPath]);
  }

  async uninstallApp(serial: string, packageName: string): Promise<void> {
    await tryRun(this.adb, ["-s", serial, "uninstall", packageName]);
  }

  async isInstalled(serial: string, packageName: string): Promise<boolean> {
    const result = await tryRun(this.adb, ["-s", serial, "shell", "pm", "list", "packages", packageName]);
    if (!result) return false;
    return result.stdout.split(/\r?\n/).some((line) => line.trim() === `package:${packageName}`);
  }

  async clearAppData(serial: string, packageName: string): Promise<void> {
    try {
      await run(this.adb, ["-s", serial, "shell", "pm", "clear", packageName]);
    } catch (err) {
      if (err instanceof ExecError && /Unknown package/i.test(err.stderr + err.stdout)) {
        return;
      }
      throw err;
    }
  }

  async setHttpProxy(serial: string, host: string, port: number): Promise<void> {
    await run(this.adb, [
      "-s",
      serial,
      "shell",
      "settings",
      "put",
      "global",
      "http_proxy",
      `${host}:${port}`
    ]);
  }

  async clearHttpProxy(serial: string): Promise<void> {
    await tryRun(this.adb, ["-s", serial, "shell", "settings", "put", "global", "http_proxy", ":0"]);
  }

  async tailLogcat(
    serial: string,
    tag: string,
    onLine: (line: string) => void
  ): Promise<LogcatHandle> {
    return this.tailLogcatTags(serial, [tag], onLine);
  }

  /** Tail the FULL logcat (no tag filter) — for discovery, when the SDK's log
   *  tag is unknown/version-suffixed (e.g. AppsFlyer_6.x.x). The caller filters
   *  by content. Higher volume, so only use while hunting for an SDK. */
  async tailLogcatAll(serial: string, onLine: (line: string) => void): Promise<LogcatHandle> {
    await tryRun(this.adb, ["-s", serial, "logcat", "-c"]);
    const proc: Subprocess = execa(this.adb, ["-s", serial, "logcat", "-v", "time"], {
      reject: false,
      buffer: false
    });
    if (!proc.stdout) throw new Error("Failed to attach to adb logcat stdout");
    const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
    rl.on("line", onLine);
    return {
      async stop() {
        rl.close();
        proc.kill("SIGTERM");
        try {
          await proc;
        } catch {
          /* expected on kill */
        }
      }
    };
  }

  async tailLogcatTags(
    serial: string,
    tags: string[],
    onLine: (line: string) => void
  ): Promise<LogcatHandle> {
    await tryRun(this.adb, ["-s", serial, "logcat", "-c"]);
    // `*:S <tag>:V ...` silences everything except the requested tags at
    // verbose level — keeps the stream small and avoids parsing unrelated logs.
    const filter = ["*:S", ...tags.map((t) => `${t}:V`)];
    const proc: Subprocess = execa(
      this.adb,
      ["-s", serial, "logcat", "-v", "time", ...filter],
      { reject: false, buffer: false }
    );
    if (!proc.stdout) {
      throw new Error("Failed to attach to adb logcat stdout");
    }
    const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
    rl.on("line", onLine);

    return {
      async stop() {
        rl.close();
        proc.kill("SIGTERM");
        try {
          await proc;
        } catch {
          /* expected on kill */
        }
      }
    };
  }

  async enableFirebaseDebug(serial: string, packageName: string): Promise<void> {
    // Registers the app for DebugView + flips the SDK into verbose mode, then
    // raises the log levels for the FA / FA-SVC tags so events hit logcat.
    if (packageName) {
      await run(this.adb, ["-s", serial, "shell", "setprop", "debug.firebase.analytics.app", packageName]);
    }
    await run(this.adb, ["-s", serial, "shell", "setprop", "log.tag.FA", "VERBOSE"]);
    await run(this.adb, ["-s", serial, "shell", "setprop", "log.tag.FA-SVC", "VERBOSE"]);
  }

  async disableFirebaseDebug(serial: string): Promise<void> {
    // `.none.` is the documented sentinel that clears the DebugView registration.
    await tryRun(this.adb, ["-s", serial, "shell", "setprop", "debug.firebase.analytics.app", ".none."]);
  }

  // ---- Wireless debugging QR pairing (Android 11+) ----------------------
  //
  // adb discovers paired/pairing devices over mDNS. On Windows/Linux the
  // built-in "openscreen" mDNS backend (no Bonjour daemon needed) must be
  // enabled via ADB_MDNS_OPENSCREEN=1 and a server restart. We force it on
  // for every mDNS-related call so discovery works out of the box.
  private mdnsEnv(): NodeJS.ProcessEnv {
    return { ...process.env, ADB_MDNS_OPENSCREEN: "1" };
  }

  /** Restart the adb server with the openscreen mDNS backend enabled. */
  async restartServerForMdns(): Promise<void> {
    await tryRun(this.adb, ["kill-server"], { env: this.mdnsEnv() });
    await tryRun(this.adb, ["start-server"], { env: this.mdnsEnv() });
  }

  /** Parse `adb mdns services`. Rows are: `<name> <_adb-...._tcp> <ip:port>`. */
  async listMdnsServices(): Promise<MdnsService[]> {
    const res = await tryRun(this.adb, ["mdns", "services"], { env: this.mdnsEnv() });
    if (!res) return [];
    const out: MdnsService[] = [];
    for (const raw of res.stdout.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || /^List of/i.test(line)) continue;
      const m = line.match(/^(\S+)\s+(_adb\S*\._tcp)\.?\s+(\S+:\d+)$/);
      if (m) out.push({ name: m[1]!, type: m[2]!, hostPort: m[3]! });
    }
    return out;
  }

  /** `adb pair host:port <code>` — the code is the QR's P: password. */
  async pair(hostPort: string, code: string): Promise<{ ok: boolean; output: string }> {
    const res = await tryRun(this.adb, ["pair", hostPort, code], { env: this.mdnsEnv() });
    const output = res ? `${res.stdout}\n${res.stderr}` : "pair command did not run";
    return { ok: !!res && /Successfully paired/i.test(output), output: output.trim() };
  }

  /** `adb connect host:port`. */
  async connect(hostPort: string): Promise<{ ok: boolean; output: string }> {
    const res = await tryRun(this.adb, ["connect", hostPort], { env: this.mdnsEnv() });
    const output = res ? `${res.stdout}\n${res.stderr}` : "connect command did not run";
    return { ok: !!res && /connected to|already connected/i.test(output), output: output.trim() };
  }

  /**
   * One-shot diagnostic: dump the recent logcat buffer and count how many lines
   * look like each analytics SDK. Settles "is Adjust even logging?" — 0 Adjust
   * lines means the app's SDK isn't in verbose mode (no global toggle exists,
   * unlike Firebase), so there is nothing to capture.
   */
  async scanLogcat(serial: string): Promise<LogcatScan> {
    const res = await tryRun(this.adb, ["-s", serial, "logcat", "-d", "-t", "4000", "-v", "time"]);
    const scan: LogcatScan = { firebase: 0, adjust: 0, appsflyer: 0, adjustSamples: [], appsflyerSamples: [] };
    if (!res) return scan;
    for (const raw of res.stdout.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.includes("Logging event") || /\/FA(-SVC)?[\s(:]/.test(line)) scan.firebase++;
      if (/\/Adjust[\s(:]/.test(line) || /\bevent_token\b|\bcallback_params\b/.test(line)) {
        scan.adjust++;
        if (scan.adjustSamples.length < 8) scan.adjustSamples.push(line);
      }
      if (/\/AppsFlyer/i.test(line)) {
        scan.appsflyer++;
        if (scan.appsflyerSamples.length < 8) scan.appsflyerSamples.push(line);
      }
    }
    return scan;
  }

  /** `getprop <key>` — returns the trimmed value or "" if unavailable. */
  async getProp(serial: string, key: string): Promise<string> {
    const res = await tryRun(this.adb, ["-s", serial, "shell", "getprop", key]);
    return res ? res.stdout.trim() : "";
  }

  /**
   * Install a CA certificate into the device's SYSTEM trust store so apps that
   * only trust system CAs (Adjust, Firebase, most SDKs on Android 7+) accept
   * the mitmproxy MITM. Requires root (adb root on userdebug/eng builds, or su
   * on a Magisk-rooted device). Non-destructive: uses a tmpfs overlay that's
   * gone on reboot — the real /system partition is untouched.
   *
   * `hash` is the OpenSSL subject_hash_old (see androidSystemCertHash); the
   * cert lands as /system/etc/security/cacerts/<hash>.0.
   */
  async installSystemCert(
    serial: string,
    pemPath: string,
    hash: string
  ): Promise<{ ok: boolean; rooted: boolean; androidRelease: string; method: string; output: string }> {
    const androidRelease = await this.getProp(serial, "ro.build.version.release");
    const log: string[] = [];

    // 1. Push the cert (named by its hash) and the install script to the device.
    const remoteCert = `/data/local/tmp/${hash}.0`;
    const pushCert = await tryRun(this.adb, ["-s", serial, "push", pemPath, remoteCert]);
    log.push(pushCert ? `push cert → ${remoteCert}` : "cert push FAILED");
    if (!pushCert) {
      return { ok: false, rooted: false, androidRelease, method: "none", output: log.join("\n") };
    }
    const scriptLocal = join(tmpdir(), "ac-install-cert.sh");
    await writeFile(scriptLocal, systemCertInstallScript(), "utf8");
    const remoteScript = "/data/local/tmp/ac-install-cert.sh";
    await tryRun(this.adb, ["-s", serial, "push", scriptLocal, remoteScript]);

    // 2. Try to gain root. `adb root` works on userdebug/eng builds; on a
    //    production build rooted with Magisk it fails but `su` is available.
    let rooted = false;
    let method = "";
    const adbRoot = await tryRun(this.adb, ["-s", serial, "root"]);
    const rootMsg = adbRoot ? `${adbRoot.stdout}\n${adbRoot.stderr}`.trim() : "";
    if (rootMsg) log.push(`adb root: ${rootMsg}`);
    if (adbRoot && !/cannot run as root|not allowed|production/i.test(rootMsg)) {
      // Give adbd a moment to restart as root, then reconnect.
      await new Promise((r) => setTimeout(r, 1500));
      await tryRun(this.adb, ["-s", serial, "wait-for-device"]);
      const asRoot = await tryRun(this.adb, ["-s", serial, "shell", "id"]);
      if (asRoot && /uid=0/.test(asRoot.stdout)) {
        rooted = true;
        method = "adb root";
      }
    }

    // 3. Run the install script as root.
    let runRes;
    if (rooted) {
      runRes = await tryRun(this.adb, ["-s", serial, "shell", "sh", remoteScript, hash]);
    } else {
      // Fall back to su (Magisk). `su -c '<cmd>'` runs the command as root.
      method = "su";
      runRes = await tryRun(this.adb, [
        "-s",
        serial,
        "shell",
        "su",
        "-c",
        `sh ${remoteScript} ${hash}`
      ]);
    }
    const runOut = runRes ? `${runRes.stdout}\n${runRes.stderr}`.trim() : "(command did not run)";
    log.push(`install (${method || "su"}):\n${runOut}`);

    // Restore adbd to non-root so later normal adb calls behave predictably.
    if (rooted) await tryRun(this.adb, ["-s", serial, "unroot"]);

    const ok = /AC_OK/.test(runOut);
    if (!ok && /su:.*not found|inaccessible|permission denied/i.test(runOut)) {
      log.push("→ Could not get root. Is the device really rooted? Grant 'su' access in Magisk.");
    }
    return { ok, rooted: rooted || method === "su", androidRelease, method: method || "su", output: log.join("\n") };
  }

  /** Installed packages on the device. `thirdPartyOnly` excludes system apps. */
  async listPackages(serial: string, thirdPartyOnly = true): Promise<string[]> {
    const args = ["-s", serial, "shell", "pm", "list", "packages"];
    if (thirdPartyOnly) args.push("-3");
    const res = await tryRun(this.adb, args);
    if (!res) return [];
    return res.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith("package:"))
      .map((l) => l.slice("package:".length).trim())
      .filter(Boolean)
      .sort();
  }
}

export type MdnsService = { name: string; type: string; hostPort: string };

export type LogcatScan = {
  firebase: number;
  adjust: number;
  appsflyer: number;
  adjustSamples: string[];
  appsflyerSamples: string[];
};
