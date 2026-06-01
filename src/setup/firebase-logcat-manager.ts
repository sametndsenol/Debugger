import { AndroidDeviceManager } from "../device/android-device-manager.js";
import type { LogcatHandle } from "../device/device-manager.js";
import { normalizeFirebaseLogcatLine } from "../normalizers/firebase-logcat-normalizer.js";
import { classifyLogcatLine } from "../normalizers/logcat-discovery.js";
import type { ProxyManager } from "./proxy-manager.js";

export type FirebaseLogcatStatus = {
  running: boolean;
  serial?: string;
  packageName?: string;
  eventCount: number;
  startedAt?: string;
  discovery?: boolean;
};

/**
 * Captures Firebase / GA4 analytics events on Android via `adb logcat` — no
 * proxy, no CA cert, no app changes, works on release/Play-Store apps and any
 * Android version. Enables the SDK's verbose logging with setprop, tails the
 * FA / FA-SVC tags, parses each "Logging event" line, and feeds the result
 * into the shared live buffer so it shows in the same UI as proxy captures.
 *
 * Scope is intentionally Firebase/GA4 only: those SDKs expose a global,
 * app-independent debug switch. Other vendors have no equivalent on a stock
 * release app, so they are out of scope for the logcat path.
 */
export class FirebaseLogcatManager {
  private readonly device: AndroidDeviceManager;
  private readonly proxy: ProxyManager;
  private handle: LogcatHandle | null = null;
  private serial?: string;
  private packageName?: string;
  private eventCount = 0;
  private startedAt?: string;
  private discovery = false;

  constructor(proxy: ProxyManager, adbBinary = "adb") {
    this.proxy = proxy;
    this.device = new AndroidDeviceManager(adbBinary);
  }

  isRunning(): boolean {
    return this.handle !== null;
  }

  /**
   * Start capture. Resolves the target device (optionally a specific serial),
   * enables Firebase verbose logging for `packageName`, and begins tailing.
   * Throws a clear error if no device is connected.
   */
  async start(packageName: string, serial?: string, discovery = false): Promise<void> {
    if (this.handle) return;
    const dev = await this.device.ensureDevice(serial);
    this.serial = dev.serial;
    this.packageName = packageName;
    this.discovery = discovery;

    await this.device.enableFirebaseDebug(dev.serial, packageName);

    this.eventCount = 0;
    this.startedAt = new Date().toISOString();

    if (discovery) {
      // Untagged full logcat: sniff every line for any analytics SDK. Firebase
      // gets structured; Adjust/AppsFlyer surface raw so we can see the format.
      this.handle = await this.device.tailLogcatAll(dev.serial, (line) => {
        const evt = classifyLogcatLine(line, new Date().toISOString());
        if (!evt) return;
        this.eventCount += 1;
        this.proxy.ingestEvent(evt);
      });
    } else {
      // Default: Firebase/GA4 only — small, clean stream.
      this.handle = await this.device.tailLogcatTags(dev.serial, ["FA", "FA-SVC"], (line) => {
        const evt = normalizeFirebaseLogcatLine(line, new Date().toISOString());
        if (!evt) return;
        this.eventCount += 1;
        this.proxy.ingestEvent(evt);
      });
    }
  }

  async stop(): Promise<void> {
    const handle = this.handle;
    this.handle = null;
    if (handle) await handle.stop();
    if (this.serial) {
      try {
        await this.device.disableFirebaseDebug(this.serial);
      } catch {
        /* best-effort cleanup */
      }
    }
  }

  status(): FirebaseLogcatStatus {
    return {
      running: this.handle !== null,
      serial: this.serial,
      packageName: this.packageName,
      eventCount: this.eventCount,
      startedAt: this.startedAt,
      discovery: this.discovery
    };
  }
}
