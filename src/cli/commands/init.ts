import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { copyFile, mkdir, readdir, stat } from "node:fs/promises";
import { pathExists } from "../../utils/fs.js";
import { log } from "../../utils/log.js";
import { DEFAULT_CONFIG_FILENAME } from "../../config/schema.js";

export type InitOptions = {
  force?: boolean;
};

export async function runInit(cwd: string, options: InitOptions): Promise<number> {
  const templatesRoot = resolveTemplatesRoot();

  const items: Array<{ from: string; to: string }> = [
    {
      from: join(templatesRoot, DEFAULT_CONFIG_FILENAME),
      to: resolve(cwd, DEFAULT_CONFIG_FILENAME)
    },
    {
      from: join(templatesRoot, "flows", "example-login.yaml"),
      to: resolve(cwd, "flows", "example-login.yaml")
    },
    {
      from: join(templatesRoot, "expectations", "example-login.yaml"),
      to: resolve(cwd, "expectations", "example-login.yaml")
    },
    {
      from: join(templatesRoot, "android", "network_security_config.xml"),
      to: resolve(cwd, "android-snippets", "network_security_config.xml")
    },
    {
      from: join(templatesRoot, "android", "AndroidManifest.debug.snippet.xml"),
      to: resolve(cwd, "android-snippets", "AndroidManifest.debug.snippet.xml")
    },
    {
      from: join(templatesRoot, "android", "DebugAnalyticsAdapter.kt"),
      to: resolve(cwd, "android-snippets", "DebugAnalyticsAdapter.kt")
    },
    {
      from: join(templatesRoot, "android", "DebugDeepLinkActivity.kt"),
      to: resolve(cwd, "android-snippets", "DebugDeepLinkActivity.kt")
    },
    {
      from: join(templatesRoot, "android", "AndroidManifest.deeplink.snippet.xml"),
      to: resolve(cwd, "android-snippets", "AndroidManifest.deeplink.snippet.xml")
    },
    {
      from: join(templatesRoot, "android", "build.gradle.debug.snippet.gradle"),
      to: resolve(cwd, "android-snippets", "build.gradle.debug.snippet.gradle")
    },
    {
      from: join(templatesRoot, "ios", "AppDelegate.deeplink.swift.snippet"),
      to: resolve(cwd, "ios-snippets", "AppDelegate.deeplink.swift.snippet")
    },
    {
      from: join(templatesRoot, "ios", "AnalyticsTestDebug.swift"),
      to: resolve(cwd, "ios-snippets", "AnalyticsTestDebug.swift")
    }
  ];

  await mkdir(resolve(cwd, "apps"), { recursive: true });
  await mkdir(resolve(cwd, "reports"), { recursive: true });

  let copied = 0;
  let skipped = 0;
  for (const item of items) {
    await mkdir(dirname(item.to), { recursive: true });
    if (!options.force && (await pathExists(item.to))) {
      log.warn(`skip (exists): ${item.to}`);
      skipped += 1;
      continue;
    }
    await copyFile(item.from, item.to);
    log.pass(`wrote ${item.to}`);
    copied += 1;
  }

  log.header("Next steps");
  log.info("1. analytics-test doctor --platform android");
  log.info("2. Drop a debug APK in ./apps/, edit flows/example-login.yaml");
  log.info("3. Edit expectations/example-login.yaml to your event schema");
  log.info("4. analytics-test run --platform android --app ./apps/<your>.apk \\");
  log.info("       --flow ./flows/example-login.yaml --expect ./expectations/example-login.yaml");

  log.dim(`copied ${copied}, skipped ${skipped}`);
  return 0;
}

function resolveTemplatesRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "..", "..", "templates");
}

// re-export for potential reuse
export { readdir, stat };
