export type DeviceInfo = {
  serial: string;
  state: string;
  model?: string;
};

export type LogcatHandle = {
  stop(): Promise<void>;
};

export interface DeviceManager {
  listDevices(): Promise<DeviceInfo[]>;
  ensureDevice(serial?: string): Promise<DeviceInfo>;
  installApp(serial: string, apkPath: string): Promise<void>;
  uninstallApp(serial: string, packageName: string): Promise<void>;
  isInstalled(serial: string, packageName: string): Promise<boolean>;
  clearAppData(serial: string, packageName: string): Promise<void>;
  setHttpProxy(serial: string, host: string, port: number): Promise<void>;
  clearHttpProxy(serial: string): Promise<void>;
  tailLogcat(
    serial: string,
    tag: string,
    onLine: (line: string) => void
  ): Promise<LogcatHandle>;
  /** Like tailLogcat but listens to multiple tags at once (e.g. FA + FA-SVC). */
  tailLogcatTags(
    serial: string,
    tags: string[],
    onLine: (line: string) => void
  ): Promise<LogcatHandle>;
  /** Turn on native Firebase/GA4 verbose event logging for a package — no app
   *  changes, no proxy, no cert, any Android version. Events then appear under
   *  the FA / FA-SVC logcat tags. */
  enableFirebaseDebug(serial: string, packageName: string): Promise<void>;
  /** Revert the Firebase debug props set by enableFirebaseDebug. */
  disableFirebaseDebug(serial: string): Promise<void>;
}
