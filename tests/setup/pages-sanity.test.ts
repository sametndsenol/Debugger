import { describe, expect, it } from "vitest";
import { renderAndroidPage, renderIosPage, renderPicker } from "../../src/setup/server/pages.js";
import { renderHome } from "../../src/setup/server/pages-home.js";
import { renderLive } from "../../src/setup/server/pages-live.js";
import { renderAi } from "../../src/setup/server/pages-ai.js";

const ctx = {
  lanIp: "192.168.1.2", proxyHost: "192.168.1.2", proxyPort: 2000, webPort: 9080,
  setupUrl: "http://192.168.1.2:9080/setup/", deepLinkUrl: "x://y", caCertUrl: "/ca.cer", certPresent: true
};
const pages: Record<string, () => string | Promise<string>> = {
  home: () => renderHome(ctx as never),
  live: () => renderLive(),
  setup: () => renderPicker(ctx),
  android: () => renderAndroidPage(ctx),
  ios: () => renderIosPage(ctx),
  ai: () => renderAi({ settings: { provider: "anthropic", hasKey: false, model: "m", source: "default" } })
};

// Page scripts live inside template literals, so the compiler can't see a
// broken quote or a duplicated id. This does.
describe.each(Object.entries(pages))("%s page", (_name, render) => {
  it("has valid scripts, unique ids and English text", async () => {
    const html = await render();
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(m[1]!)).not.toThrow();
    const markup = html.replace(/<script>[\s\S]*?<\/script>/g, "");
    const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(html).not.toMatch(/[ğĞışŞİ]/);
  });
});
