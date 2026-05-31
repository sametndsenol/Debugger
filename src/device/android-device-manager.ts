import { execa, type Subprocess } from "execa";
import { createInterface } from "node:readline";
import { run, tryRun, ExecError } from "../utils/exec.js";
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
    await tryRun(this.adb, ["-s", serial, "logcat", "-c"]);
    const proc: Subprocess = execa(
      this.adb,
      ["-s", serial, "logcat", "-v", "time", "*:S", `${tag}:V`],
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
}
