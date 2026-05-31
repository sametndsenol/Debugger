# Analytics Test — Feature Roadmap

Living document for the product backlog. Driven by what a **data person**
(not a dev) actually needs when validating analytics implementations.

Categories:
- ✅ **Done** — shipped + verified
- 🔥 **Active** — in flight right now
- 📋 **V1 backlog** — next 2–4 weeks
- 🌱 **V2+** — longer horizon

---

## ✅ Done

| Feature | Notes |
| --- | --- |
| Branded `Analytics Test CA` cert | Custom node-forge generator, EKU-less, matches HTTPToolkit recipe — bypasses Defacto/Trendyol/Akamai cert validators that reject mitmproxy's default. Auto-generates on first launch. |
| Desktop app (Windows) | Electron shell, NSIS installer + portable .exe via `npm run dist`. Boots the existing setup web server in-process. |
| Live debug page | Tabbed (Analytics = Firebase + GA4, Adjust). Polling-based, no SSE. Search + pause/resume/clear. |
| Sample CSV export | One row per unique `vendor::event_name`, union of all parameter columns, UTF-8 BOM so Excel detects encoding. |
| Capture-all debug mode | `capture.captureAll: true` in config — bypasses the analytics-host filter so an SDK on an unexpected host can be discovered. |
| Setup wizard | Local HTTP server on :9080, QR onboarding for the phone, CA cert download, per-platform guides (Android XML/Manifest snippets, iOS profile + Wi-Fi proxy walkthrough). |
| Cert-pinning-resistant CA recipe | RSA 2048, 10-year validity, basicConstraints critical CA:TRUE, keyUsage critical (digitalSignature + keyCertSign + cRLSign), SubjectKeyIdentifier + AuthorityKeyIdentifier, **no extendedKeyUsage on CA**. |

---

## 🔥 Active

### Firebase Analytics iOS payload decoder (gzipped protobuf)

**Problem:** Firebase Analytics iOS SDK sends events as `POST app-measurement.com/a`
with a body that is **gzip-compressed Protocol Buffers**, NOT the legacy
form-urlencoded format. Google never published the `.proto` schema. Our
current normalizer (`src/normalizers/firebase-normalizer.ts:215`) decodes
the gzip but can't parse the protobuf, so it falls into `makeUnknownEvent`
and the user sees "host hit, but no event" — exactly the symptom you
hit with Defacto.

**Why HTTPToolkit shows nothing useful either:** generic proxy tools
just dump the binary body. Analytics Debugger's commercial edge is that
they reverse-engineered Google's internal protobuf schema and ship a
decoder.

**Plan:**
1. Inspect a real captured `app-measurement.com/a` request body — confirm
   protobuf wire format (magic byte 0x08/0x0a + varint structure).
2. Pull a reverse-engineered `.proto` from the open-source community
   (skoumal/firebase-analytics-parser and similar GitHub repos).
3. Add `protobufjs` runtime decoder. Decode the body into:
   `events: [{ name, timestamp, params: [{key, value}] }]`.
4. Map decoded fields into the existing `NormalizedEvent` shape so the
   live debug page + CSV export work without changes.
5. **Optional shortcut:** if the user can share Analytics Debugger's
   install directory, we can inspect their parser (Python or JS) and
   borrow the schema mapping. Their schema knowledge is the moat.

---

## 📋 V1 backlog

### Facebook SDK normalizer

**Endpoints (iOS + Android):**
- `https://graph.facebook.com/<api-version>/<app_id>/events` (POST, JSON body)
- `https://graph.facebook.com/<api-version>/<app_id>/activities` (POST, form body)

**Wire format:** JSON inside the body; events array is `custom_events` with
each entry carrying `_eventName`, `_valueToSum`, `fb_currency`, and any
custom params.

**Effort:** small. Add `facebook` to `VendorSchema`, add endpoints to
`endpoints.ts`, write `facebook-normalizer.ts` (~150 lines like the
Adjust one), tests with real fixtures.

### TikTok SDK normalizer

**Endpoints:**
- `https://analytics.tiktok.com/api/v2/app/batch/` (POST, JSON)
- `https://business-api.tiktok.com/open_api/v1.3/event/track/` (POST, JSON)
- `https://analytics-ipv6.tiktokw.us/ipv6/enrich_ipv6` (POST, JSON — observed in the wild)

**Wire format:** JSON. `events: [{event, properties: {…}, timestamp}]`.

**Effort:** small. Same pattern as Facebook.

### More vendor normalizers (observed in real Turkish e-commerce traffic)

While debugging Defacto we discovered the app fires 15+ analytics SDKs.
Worth adding native normalizers for the ones data teams care about:

| SDK | Endpoint(s) | Wire format | Priority |
| --- | --- | --- | --- |
| **Amplitude** | `api.eu.amplitude.com/2/httpapi` | JSON `events:[]` | high (popular for product analytics) |
| **Microsoft Clarity** | `b.clarity.ms/collect`, `www.clarity.ms/tag/...` | JSON | medium |
| **Insider** | `mobile.useinsider.com/api/v3/...`, `recommendationv2.api.useinsider.com` | JSON | high (Turkish market) |
| **Kochava** | `measurement.sdk.kochava.com/track/json` | JSON | medium |
| **Sentry** | `*.ingest.sentry.io/api/.../envelope/` | x-sentry-envelope (newline-delimited) | low — not analytics, errors |
| **Adform** | `track.adform.net/Serving/TrackPoint/` | querystring | low |
| **Bing UET** | `bat.bing.com/p/insights/c/b` | JSON | low (web mostly) |
| **Server-side GTM** | `*.a.run.app/_/set_cookie` | varies | medium |

### Spec doc import → auto-generated expectations

Take a CSV or Excel sheet from the data team that lists what events SHOULD
fire and with what params, then auto-build an expectations file. Today
the user writes the YAML expectation by hand — error-prone and not how
data teams work.

**Input shape (proposed):**

| event_name | vendor | required | param_name | param_type | param_required | example_value | notes |

**Output:** YAML expectation that runs against the captured stream and
produces the existing report.json / report.html.

### "Other" tab in live debug

When `captureAll: true` is on, all non-vendor traffic currently shows as
`vendor=unknown`. Add an **Other** tab so the user can browse those
requests and quickly spot the host an SDK is actually using.

---

## 🌱 V2+

### Event diff between runs

Pick two run IDs (or two timeframes inside the live buffer), show:
- Events present in run A but not B
- Events present in both but with different params
- New params introduced
- Removed params

This is the analytics-equivalent of `git diff` and the killer feature for
"what changed when QA deployed v2.1.4".

### BigQuery / Snowflake / Postgres direct sync

Push the captured + normalized event stream straight to the data warehouse
the team already uses. Lets analysts query test sessions with SQL,
join with production data, build cross-session dashboards.

### Implementation health dashboard

For each event in the spec doc:
- Last seen timestamp
- Total fires this session
- Param fill-rate %
- Missing required params
- Surprise params (in the wire but not in the spec)

The "is our analytics implementation healthy right now?" single view.

### Multi-device parallel testing

Run the same flow on an iOS + Android device simultaneously, diff the
captured streams, surface platform-specific drift.

### Real-time GA4 / Firebase DebugView mirror

Show the same view Google's DebugView shows, but locally, no Google
account needed, no propagation delay.

### Funnel timing assertions

"After event A, expect event B within 5s, then C within 30s." Cross-event
ordering + latency validation.

---

## Won't do

- **Cert pinning bypass for arbitrary 3rd-party apps.** Not the product's
  job and requires jailbreak/root. The user is expected to either test
  their own app (where pinning can be disabled in debug builds) or apps
  that don't pin (which is most of them, per our Defacto test).
- **Frida injection.** Too complex for a "data person" UX; HTTPToolkit
  already does this on Android and it's still finicky.
