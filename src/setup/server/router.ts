import type { IncomingMessage, ServerResponse } from "node:http";

export type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;

export type Route = {
  method: "GET" | "POST";
  pattern: RegExp;
  handler: Handler;
};

export type RouteSpec = {
  method?: "GET" | "POST";
  path: string | RegExp;
  handler: Handler;
};

export function buildRouter(specs: RouteSpec[]): Handler {
  const routes: Route[] = specs.map((s) => ({
    method: s.method ?? "GET",
    pattern: s.path instanceof RegExp ? s.path : toPattern(s.path),
    handler: s.handler
  }));

  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const method = (req.method ?? "GET").toUpperCase() as "GET" | "POST";

    for (const route of routes) {
      if (route.method !== method) continue;
      if (route.pattern.test(url.pathname)) {
        try {
          await route.handler(req, res);
        } catch (err) {
          if (!res.headersSent) {
            res.writeHead(500, { "content-type": "application/json" });
          }
          res.end(JSON.stringify({ error: (err as Error).message }));
        }
        return;
      }
    }

    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end(`Not found: ${method} ${url.pathname}`);
  };
}

function toPattern(literal: string): RegExp {
  const escaped = literal.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}/?$`);
}

export function readRequestBody(req: IncomingMessage, limitBytes = 256 * 1024): Promise<string> {
  return new Promise((resolveFn, rejectFn) => {
    const chunks: Buffer[] = [];
    let received = 0;
    req.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > limitBytes) {
        rejectFn(new Error(`request body exceeded ${limitBytes} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveFn(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectFn);
  });
}

export function readJsonBody<T>(req: IncomingMessage, limitBytes = 64 * 1024): Promise<T> {
  return new Promise((resolveFn, rejectFn) => {
    const chunks: Buffer[] = [];
    let received = 0;
    req.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > limitBytes) {
        rejectFn(new Error(`request body exceeded ${limitBytes} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      if (body.length === 0) {
        resolveFn({} as T);
        return;
      }
      try {
        resolveFn(JSON.parse(body) as T);
      } catch (err) {
        rejectFn(err as Error);
      }
    });
    req.on("error", rejectFn);
  });
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

export function sendHtml(res: ServerResponse, html: string, status = 200): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  res.end(html);
}

export function sendText(res: ServerResponse, body: string, status = 200, contentType = "text/plain; charset=utf-8"): void {
  res.writeHead(status, { "content-type": contentType });
  res.end(body);
}
