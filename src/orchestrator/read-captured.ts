import { readJsonl } from "../utils/fs.js";
import type { CapturedRequest } from "../normalizers/normalized-event.js";

export async function readCapturedRequests(path: string): Promise<CapturedRequest[]> {
  const out: CapturedRequest[] = [];
  for await (const raw of readJsonl<CapturedRequest>(path)) {
    out.push(raw);
  }
  return out;
}
