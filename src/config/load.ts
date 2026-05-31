import { parse as parseYaml } from "yaml";
import { resolve, isAbsolute } from "node:path";
import { readText, pathExists } from "../utils/fs.js";
import { ConfigSchema, DEFAULT_CONFIG_FILENAME, type AnalyticsTestConfig } from "./schema.js";

export async function loadConfig(explicitPath: string | undefined, cwd: string): Promise<AnalyticsTestConfig> {
  const path = explicitPath
    ? isAbsolute(explicitPath)
      ? explicitPath
      : resolve(cwd, explicitPath)
    : resolve(cwd, DEFAULT_CONFIG_FILENAME);

  if (!(await pathExists(path))) {
    throw new Error(
      `Config file not found at ${path}. Run 'analytics-test init' to create one.`
    );
  }

  const raw = await readText(path);
  const parsed = parseYaml(raw);
  const result = ConfigSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.errors
      .map((e) => `  - ${e.path.join(".") || "<root>"}: ${e.message}`)
      .join("\n");
    throw new Error(`Invalid config at ${path}:\n${issues}`);
  }
  return result.data;
}
