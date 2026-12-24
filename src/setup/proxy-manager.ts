import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { stat, writeFile, mkdir, open } from "node:fs/promises";
import { dirname, join } from "node:path";
import { nanoid } from "nanoid";
import { MitmproxyRunner, analyticsAllowHostsRegex } from "../proxy/mitmproxy-runner.js";
import type { Vendor } from "../config/schema.js";
import { detectVendor } from "../normalizers/endpoints.js";
import { normalizeRequest } from "../normalizers/normalize.js";
import type { CapturedRequest, NormalizedEvent } from "../normalizers/normalized-event.js";

/**
 * Build a minimal NormalizedEvent for a request whose host isn't in our
 * vendor endpoint table. The "Other / debug" tab in the live page shows
 * these so the user can still see what an unknown SDK is doing.
 */
function buildUnknownEvent(rec: CapturedRequest): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "unknown",
    event: rec.host ?? "unknown",
    timestamp: rec.capturedAt,
    receivedAt: rec.capturedAt,
    params: {
      method: rec.method,
      path: rec.path ?? "",
      contentType: rec.headers["content-type"] ?? rec.headers["Content-Type"] ?? "",
      bodyBytes: rec.bodyBase64 ? Buffer.from(rec.bodyBase64, "base64").length : 0
    },
    raw: {
      method: rec.method,
      url: rec.url,
      host: rec.host,
      path: rec.path,
      headers: rec.headers,
      bodyBase64: rec.bodyBase64
    },
    source: "proxy"
  };
}

/** One host the device opened a connection to through the proxy. */
export type ProxyConnection = {
  host: string;
  count: number;
  lastSeen: string;
  /** true = decrypted/captured, false = tunnelled untouched (bank mode). */
  intercepted: boolean;
  /** The device rejected our certificate for this host (pinning). */
  tlsFailed: boolean;
  /** Host was added by the user ("Capture"). */
  watched: boolean;
};

export type ProxyStatus = {
  running: boolean;
  host: string;
  port: number;
  capturedFile: string;
  capturedCount: number;
  lastEvent?: {
    vendor: string;
    event: string;
    receivedAt: string;
  };
  uptimeMs: number;
  /** Bank mode: only analytics hosts are decrypted, the rest tunnelled. */
  analyticsOnly: boolean;
};

export type ProxyManagerOptions = {
  host: string;
  port: number;
  capturedFile: string;
  logFile: string;
  vendors: Vendor[];
  extraHosts: string[];
  /** Override the mitmproxy addon path. Required when running inside
   *  Electron asar — the script must live on a real filesystem path. */
  scriptPath?: string;
  /** Override the mitmdump binary path. Required when shipping a portable
   *  Python alongside the app (not used yet, kept for future). */
  mitmdumpBinary?: string;
  /** Forward to mitmdump: capture every request, not just the configured
   *  analytics hosts. Use for SDK host discovery. */
  captureAll?: boolean;
  /** Bank mode — see MitmproxyOptions.analyticsOnly. */
  analyticsOnly?: boolean;
};

/**
 * Owns the mitmproxy process for the setup wizard and the standalone
 * `proxy start` CLI. Tails the JSONL capture file to expose a live
 * captured-count and the most recent vendor event.
 */
export class ProxyManager {
  private readonly opts: ProxyManagerOptions;
  private runner: MitmproxyRunner | null = null;
  private capturedCount = 0;
  private lastEvent: ProxyStatus["lastEvent"];
  private startedAt = 0;
  private starting: Promise<void> | null = null;
  private tailStop: (() => Promise<void>) | null = null;
  // Rolling buffer of normalized events. Live debug pages tail this; older
  // events get dropped when the buffer fills. Configurable, defaults 2000.
  private readonly liveBuffer: NormalizedEvent[] = [];
  private readonly liveBufferMax = 2000;
  /** Arrival number of the newest buffered event; the live page's cursor. */
  private liveSeq = 0;
  private connTailStop: (() => Promise<void>) | null = null;
  private readonly conns = new Map<string, { count: number; lastSeen: string; tlsFailed: boolean }>();

  constructor(opts: ProxyManagerOptions) {
    this.opts = opts;
  }

  isRunning(): boolean {
    return this.runner !== null;
  }

  /** Safe to call twice (double click): both callers share one launch. */
  async start(): Promise<void> {
    this.starting ??= this.launch(false).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  /** Apply changed options without losing the counters shown in the UI. */
  private async restart(): Promise<void> {
    await this.stop();
    await this.launch(true);
  }

  private async launch(keepStats: boolean): Promise<void> {
    if (this.runner) return;
    await mkdir(dirname(this.opts.capturedFile), { recursive: true });
    await mkdir(dirname(this.opts.logFile), { recursive: true });
    await writeFile(this.opts.capturedFile, "", "utf8");
    const connectionsFile = this.connectionsFile();
    await writeFile(connectionsFile, "", "utf8");

    const runner = new MitmproxyRunner({
      host: this.opts.host,
      port: this.opts.port,
      outputFile: this.opts.capturedFile,
      logFile: this.opts.logFile,
      vendors: this.opts.vendors,
      extraHosts: this.opts.extraHosts,
      scriptPath: this.opts.scriptPath,
      binary: this.opts.mitmdumpBinary,
      captureAll: this.opts.captureAll,
      analyticsOnly: this.opts.analyticsOnly,
      connectionsFile
    });
    // Only publish the runner once it is actually listening. Assigning it
    // before start() meant a failed start (e.g. mitmdump missing) left
    // status() reporting running:true, and every retry hit the early
    // `if (this.runner) return` and claimed success while nothing ran.
    try {
      await runner.start();
    } catch (err) {
      await runner.stop().catch(() => undefined);
      throw err;
    }
    this.runner = runner;
    this.startedAt = Date.now();
    if (!keepStats) {
      this.capturedCount = 0;
      this.lastEvent = undefined;
    }
    this.tailStop = await tailJsonl<CapturedRequest>(this.opts.capturedFile, (rec) => this.onRecord(rec));
    this.connTailStop = await tailJsonl<{ type?: string; host?: string; at?: string }>(connectionsFile, (rec) =>
      this.onConnection(rec)
    );
  }

  private connectionsFile(): string {
    return join(dirname(this.opts.capturedFile), "connections.jsonl");
  }

  private onConnection(rec: { type?: string; host?: string; at?: string }): void {
    if (!rec.host) return;
    const prev = this.conns.get(rec.host) ?? { count: 0, lastSeen: "", tlsFailed: false };
    if (rec.type === "tls_failed") prev.tlsFailed = true;
    else prev.count += 1;
    prev.lastSeen = rec.at ?? new Date().toISOString();
    this.conns.set(rec.host, prev);
  }

  /** Every host seen since the app started, most recent first. Survives
   *  proxy restarts (mode toggles) so the list isn't wiped by a click. */
  connections(): ProxyConnection[] {
    const watched = new Set(this.opts.extraHosts.map((h) => h.toLowerCase()));
    const rx = this.opts.analyticsOnly ? new RegExp(analyticsAllowHostsRegex(this.opts.extraHosts), "i") : null;
    return [...this.conns.entries()]
      .map(([host, c]) => ({
        host,
        count: c.count,
        lastSeen: c.lastSeen,
        intercepted: rx ? rx.test(`${host}:443`) : true,
        tlsFailed: c.tlsFailed,
        watched: watched.has(host)
      }))
      .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen))
      .slice(0, 300);
  }

  extraHosts(): string[] {
    return [...this.opts.extraHosts];
  }

  /** Add/remove a host the user wants decrypted+captured; restarts mitmdump
   *  so the new allow-list takes effect. */
  async setWatchedHost(host: string, enabled: boolean): Promise<void> {
    const h = host.trim().toLowerCase();
    if (!h) return;
    const set = new Set(this.opts.extraHosts.map((x) => x.toLowerCase()));
    if (enabled === set.has(h)) return;
    if (enabled) set.add(h);
    else set.delete(h);
    this.opts.extraHosts = [...set];
    // A previous pinning failure may have been for the old mode — re-evaluate.
    const c = this.conns.get(h);
    if (c) c.tlsFailed = false;
    if (this.runner) await this.restart();
  }

  async stop(): Promise<void> {
    // Stop pressed while still starting: let it finish, then stop it.
    if (this.starting) await this.starting.catch(() => undefined);
    const runner = this.runner;
    const stop = this.tailStop;
    this.runner = null;
    this.tailStop = null;
    const connStop = this.connTailStop;
    this.connTailStop = null;
    if (stop) await stop();
    if (connStop) await connStop();
    if (runner) await runner.stop();
  }

  /** Switch bank mode. Restarts mitmdump if it is running so the new
   *  allow-hosts rule takes effect immediately. */
  async setAnalyticsOnly(enabled: boolean): Promise<void> {
    if ((this.opts.analyticsOnly === true) === enabled) return;
    this.opts.analyticsOnly = enabled;
    if (this.runner) await this.restart();
  }

  status(): ProxyStatus {
    return {
      running: this.runner !== null,
      host: this.opts.host,
      port: this.opts.port,
      capturedFile: resolve(this.opts.capturedFile),
      capturedCount: this.capturedCount,
      lastEvent: this.lastEvent,
      uptimeMs: this.runner ? Date.now() - this.startedAt : 0,
      analyticsOnly: this.opts.analyticsOnly === true
    };
  }

  private onRecord(rec: CapturedRequest): void {
    this.capturedCount += 1;
    const vendor = detectVendor(rec.url);
    if (vendor === "unknown") {
      // captureAll mode (or hosts unknown to our vendor map): surface as
      // a single "unknown" event so the Other tab can show the request
      // even though we don't have a normalizer for it.
      this.pushLive(buildUnknownEvent(rec));
      return;
    }
    const events = normalizeRequest(rec);
    for (const evt of events) {
      this.pushLive(evt);
    }
    const first = events[0];
    if (first) {
      this.lastEvent = {
        vendor: first.vendor,
        event: first.event,
        receivedAt: first.receivedAt
      };
    }
  }

  /**
   * Push an externally-sourced normalized event into the same live feed the
   * UI reads. Used by the Android Firebase logcat capture, which produces
   * events from `adb logcat` (no proxy) but should surface in the same tabs
   * and counters as proxy-captured traffic.
   */
  ingestEvent(evt: NormalizedEvent): void {
    this.capturedCount += 1;
    this.pushLive(evt);
    this.lastEvent = {
      vendor: evt.vendor,
      event: evt.event,
      receivedAt: evt.receivedAt
    };
  }

  private pushLive(evt: NormalizedEvent): void {
    this.liveBuffer.push(evt);
    this.liveSeq++;
    if (this.liveBuffer.length > this.liveBufferMax) {
      this.liveBuffer.splice(0, this.liveBuffer.length - this.liveBufferMax);
    }
  }

  /**
   * Return events from the in-memory rolling buffer. Newest first.
   * Filter by vendor(s) and/or only events received after `since` (ISO 8601).
   * Live debug pages poll this every 2-3s; backend keeps last ~2000 events.
   */
  recentEvents(filter: { vendors?: readonly string[]; since?: string; limit?: number } = {}): NormalizedEvent[] {
    // Accept any vendor strings (config Vendor doesn't include "unknown"
    // but the normalized event union does). Filtering is by string equality
    // either way.
    const vendors = filter.vendors && filter.vendors.length > 0 ? new Set<string>(filter.vendors) : null;
    const since = filter.since ? Date.parse(filter.since) : NaN;
    const limit = filter.limit ?? 200;
    const out: NormalizedEvent[] = [];
    // Walk newest -> oldest so we can stop once `limit` is reached.
    for (let i = this.liveBuffer.length - 1; i >= 0; i--) {
      const evt = this.liveBuffer[i]!;
      if (vendors && !vendors.has(evt.vendor)) continue;
      if (!Number.isNaN(since) && Date.parse(evt.receivedAt) <= since) continue;
      out.push(evt);
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * Events that arrived after `cursor`, newest first, plus the next cursor.
   * Uses arrival order rather than timestamps, so bursts, equal timestamps and
   * late events are never skipped. An unknown cursor (app restarted) starts over.
   */
  eventsAfter(cursor: number, vendors?: readonly string[]): { events: NormalizedEvent[]; cursor: number; reset: boolean } {
    const reset = cursor > this.liveSeq;
    const fresh = reset ? this.liveBuffer.length : Math.min(this.liveSeq - cursor, this.liveBuffer.length);
    const wanted = vendors && vendors.length > 0 ? new Set<string>(vendors) : null;
    const events = (fresh > 0 ? this.liveBuffer.slice(-fresh) : [])
      .filter((e) => !wanted || wanted.has(e.vendor))
      .reverse();
    return { events, cursor: this.liveSeq, reset };
  }

  /** Total events in the rolling buffer (post-vendor-detection). */
  liveBufferSize(): number {
    return this.liveBuffer.length;
  }

  /** Wipe the in-memory rolling buffer. Captured JSONL on disk is untouched. */
  clearLiveBuffer(): void {
    this.liveBuffer.length = 0;
  }
}

/**
 * Follows a JSONL file for newly appended records.
 * Polls fs.stat for size growth; on growth, reads from the previous offset.
 * This is a real implementation (no inotify dep needed) that works on Windows.
 */
async function tailJsonl<T>(
  path: string,
  onRecord: (rec: T) => void
): Promise<() => Promise<void>> {
  let stopped = false;
  let offset = 0;
  const interval = setInterval(() => {
    if (stopped) return;
    void readNew();
  }, 250);

  async function readNew(): Promise<void> {
    try {
      const st = await stat(path);
      if (st.size <= offset) return;
      const fd = await open(path, "r");
      try {
        const stream = fd.createReadStream({ start: offset, end: st.size - 1, autoClose: false });
        const rl = createInterface({ input: stream, crlfDelay: Infinity });
        for await (const line of rl) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            onRecord(JSON.parse(trimmed) as T);
          } catch {
            /* malformed line — skip */
          }
        }
        offset = st.size;
      } finally {
        await fd.close();
      }
    } catch {
      /* file not yet present or transient I/O — ignore until next tick */
    }
  }

  return async () => {
    stopped = true;
    clearInterval(interval);
  };
}

// keep import used so createReadStream is in the build graph for the rare
// fallback paths that still want a streaming reader.
export { createReadStream };
