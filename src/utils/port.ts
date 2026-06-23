import { createServer } from "node:net";

export function isPortFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

/**
 * Return `preferred` if it's free, otherwise walk upward to the next free port
 * (up to `span` candidates). Used so a busy setup web port (e.g. an orphaned
 * previous instance that didn't shut down) doesn't crash boot — the app opens
 * on the next available port instead. Returns null if none in range are free.
 */
export async function findFreePort(
  preferred: number,
  host = "127.0.0.1",
  span = 20
): Promise<number | null> {
  for (let p = preferred; p < preferred + span && p <= 65535; p++) {
    if (await isPortFree(p, host)) return p;
  }
  return null;
}
