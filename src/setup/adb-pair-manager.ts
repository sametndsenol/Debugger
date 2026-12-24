import { AndroidDeviceManager } from "../device/android-device-manager.js";

export type AdbPairState =
  | "idle"
  | "waiting_scan"
  | "pairing"
  | "connecting"
  | "connected"
  | "failed";

export type AdbPairStatus = {
  state: AdbPairState;
  message: string;
  serial?: string;
};

const SCAN_TIMEOUT_MS = 120_000; // time for the user to open the QR scanner + scan
const CONNECT_TIMEOUT_MS = 45_000; // the connect mDNS service can lag behind pairing

/**
 * Drives Android 11+ "Wireless debugging → Pair device with QR code".
 *
 * Flow: we mint a service name + password, hand the UI a `WIFI:T:ADB;S:..;P:..;;`
 * QR, and watch adb's mDNS for the phone re-advertising `_adb-tls-pairing._tcp`
 * under our name once it scans. We then `adb pair` with the password and wait
 * for the device to appear in `adb devices` (adb auto-connects the paired
 * `_adb-tls-connect._tcp` service; we also try an explicit connect to speed it).
 *
 * All of this happens on the host PC via adb — nothing is installed on the phone
 * and no root is needed; the user only flips on Wireless debugging and scans.
 */
export class AdbPairManager {
  private readonly device: AndroidDeviceManager;
  private state: AdbPairState = "idle";
  private message = "";
  private serviceName = "";
  private password = "";
  private serial?: string;
  private running = false;
  private stopFlag = false;

  constructor(adbBinary = "adb") {
    this.device = new AndroidDeviceManager(adbBinary);
  }

  status(): AdbPairStatus {
    return { state: this.state, message: this.message, serial: this.serial };
  }

  /** Start a fresh pairing session and return the QR payload to display. */
  async begin(): Promise<{ qrText: string; serviceName: string }> {
    this.stopFlag = true; // cancel any prior loop
    await sleep(50);
    this.stopFlag = false;
    this.serial = undefined;
    this.serviceName = `studio-${randAlnum(10)}`;
    this.password = randAlnum(12);
    this.state = "waiting_scan";
    this.message = "On the phone open Wireless debugging → Pair device with QR code and scan this code.";

    // Bring up the openscreen mDNS backend so discovery works on Windows/Linux.
    await this.device.restartServerForMdns().catch(() => {});

    void this.watchLoop();
    return { qrText: `WIFI:T:ADB;S:${this.serviceName};P:${this.password};;`, serviceName: this.serviceName };
  }

  stop(): void {
    this.stopFlag = true;
    if (this.state !== "connected") {
      this.state = "idle";
      this.message = "";
    }
  }

  private fail(msg: string): void {
    this.state = "failed";
    this.message = msg;
  }

  private async watchLoop(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const baseline = new Set((await this.safeDevices()).map((d) => d.serial));
      const deadline = Date.now() + SCAN_TIMEOUT_MS;

      // 1. Wait for the phone to advertise our pairing service after scanning.
      let paired = false;
      while (!this.stopFlag && Date.now() < deadline && !paired) {
        const svcs = await this.device.listMdnsServices().catch(() => []);
        const hit = svcs.find((s) => s.type.includes("pairing") && s.name === this.serviceName);
        if (hit) {
          this.state = "pairing";
          this.message = "QR scanned, pairing…";
          const pr = await this.device.pair(hit.hostPort, this.password);
          if (!pr.ok) {
            this.fail(`Pairing failed: ${truncate(pr.output)}`);
            return;
          }
          paired = true;
        } else {
          await sleep(1000);
        }
      }
      if (!paired) {
        if (this.state === "waiting_scan") this.fail("Timed out — the QR code wasn't scanned or the device wasn't found.");
        return;
      }

      // 2. Connect. adb usually auto-connects the paired device via mDNS; we
      //    also try the discovered connect service, then confirm via adb devices.
      this.state = "connecting";
      this.message = "Connecting…";
      const connectDeadline = Date.now() + CONNECT_TIMEOUT_MS;
      while (!this.stopFlag && Date.now() < connectDeadline) {
        // Check first: adb usually AUTO-connects the paired device via mDNS.
        // If it already appeared, do NOT issue our own `adb connect` — that
        // would add a second transport (ip:port) for the same phone and make
        // ensureDevice() see "multiple devices".
        const fresh = (await this.safeDevices()).find(
          (d) => d.state === "device" && !baseline.has(d.serial)
        );
        if (fresh) {
          this.serial = fresh.serial;
          this.state = "connected";
          this.message = `Connected: ${fresh.serial}`;
          return;
        }
        // Not auto-connected yet — nudge it via the discovered connect service.
        const svcs = await this.device.listMdnsServices().catch(() => []);
        const conn = svcs.find((s) => s.type.includes("connect"));
        if (conn) await this.device.connect(conn.hostPort).catch(() => {});
        await sleep(1000);
      }
      // Pairing worked but adb couldn't auto-connect (mDNS connect service not
      // discovered — common on some Windows/Wi-Fi setups). Tell the user to use
      // the manual IP:port from the phone's Wireless debugging screen.
      this.fail(
        "Paired, but couldn't connect automatically. Enter the 'IP address & Port' from the phone's Wireless debugging screen below and press Connect manually."
      );
    } finally {
      this.running = false;
    }
  }

  private async safeDevices() {
    return this.device.listDevices().catch(() => []);
  }
}

function randAlnum(n: number): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let s = "";
  for (let i = 0; i < n; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}

function truncate(s: string, n = 200): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
