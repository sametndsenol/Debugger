// Boots the existing setup wizard (an ESM module under dist/) from the
// CommonJS Electron main process via dynamic import().
//
// The wizard is started with autoStartProxy=false + printTerminalUi=false
// so the user controls the proxy from the GUI and there's no terminal
// noise in production.

import { pathToFileURL } from "node:url";
import { join } from "node:path";

export type WizardOptions = {
  cwd: string;
  config: unknown;
  focus: "device" | "android" | "ios";
  autoStartProxy?: boolean;
  printTerminalUi?: boolean;
  proxyScriptPath?: string;
};

export type WizardHandle = {
  shutdown(): Promise<void>;
  readonly setupUrl: string;
  readonly localUrl: string;
  readonly deepLinkUrl: string;
  readonly lanIp: string;
};

type WizardModule = {
  startWizard(opts: WizardOptions): Promise<WizardHandle>;
};

type ConfigLoaderModule = {
  loadConfig(explicitPath: string | undefined, cwd: string): Promise<unknown>;
};

let cachedWizard: WizardModule | null = null;
let cachedLoader: ConfigLoaderModule | null = null;

// TypeScript downlevels `await import(x)` to `require(x)` when emitting
// CommonJS, which breaks dynamic ESM imports. Wrap in a Function so the
// expression survives compilation as a real ESM dynamic import.
const dynamicImport = new Function(
  "specifier",
  "return import(specifier);"
) as (specifier: string) => Promise<unknown>;

async function importDistModule<T>(relPath: string): Promise<T> {
  // __dirname is dist-electron/. The compiled ESM dist sits at ../dist/.
  // pathToFileURL is required on Windows so the dynamic import gets a
  // valid file URL (not a Windows path that import() will misparse).
  const abs = join(__dirname, "..", "dist", relPath);
  const url = pathToFileURL(abs).href;
  return (await dynamicImport(url)) as T;
}

export async function loadWizardModules(): Promise<{
  wizard: WizardModule;
  loader: ConfigLoaderModule;
}> {
  if (!cachedWizard) cachedWizard = await importDistModule<WizardModule>("setup/wizard.js");
  if (!cachedLoader) cachedLoader = await importDistModule<ConfigLoaderModule>("config/load.js");
  return { wizard: cachedWizard, loader: cachedLoader };
}
