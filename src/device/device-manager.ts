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
}
