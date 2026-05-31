"""mitmproxy addon: capture analytics SDK requests as JSONL.

Output file path comes from the --set analytics_output=<path> option.
Hostname filter comes from --set analytics_hosts="a,b,c". When unset,
a sensible default list (Firebase, GA4, Adjust, AppsFlyer) is used.

Each line is one captured request:
  {
    "capturedAt": "2026-05-19T12:34:56.789Z",
    "method": "POST",
    "url": "https://app-measurement.com/a",
    "host": "app-measurement.com",
    "path": "/a",
    "headers": {...},
    "query": {...},
    "bodyBase64": "...",
    "bodyEncoding": "base64"
  }
"""
from __future__ import annotations

import base64
import json
import os
import threading
from datetime import datetime, timezone
from typing import Optional

from mitmproxy import ctx, http

DEFAULT_HOSTS = [
    "app-measurement.com",
    "app-analytics-services.com",
    "app-analytics-services-att.com",
    "firebase-settings.crashlytics.com",
    "firebaseinstallations.googleapis.com",
    "firebaseremoteconfig.googleapis.com",
    "firebaselogging-pa.googleapis.com",
    "firebaselogging.googleapis.com",
    "crashlyticsreports-pa.googleapis.com",
    "google-analytics.com",
    "analytics.google.com",
    "ssl.google-analytics.com",
    "adjust.com",
    "adjust.net.in",
    "adjust.world",
    "appsflyer.com",
    "appsflyersdk.com",
    "appsflyer-conv-a.akamaihd.net",
    "graph.facebook.com",
    "ep1.facebook.com",
    "ep2.facebook.com",
    "ep3.facebook.com",
    "ep4.facebook.com",
    "analytics.tiktok.com",
    "business-api.tiktok.com",
    "tiktokw.us",
    "log.byteoversea.com",
]

_lock = threading.Lock()
_output_path: Optional[str] = None
_hosts: list[str] = []


def load(loader) -> None:
    loader.add_option(
        name="analytics_output",
        typespec=str,
        default="",
        help="Path to JSONL file for captured analytics requests.",
    )
    loader.add_option(
        name="analytics_hosts",
        typespec=str,
        default="",
        help="Comma-separated hostnames to filter on.",
    )
    loader.add_option(
        name="analytics_capture_all",
        typespec=bool,
        default=False,
        help="Capture every request (debug mode). Bypasses analytics_hosts filter.",
    )


def configure(updated) -> None:
    global _output_path, _hosts
    raw_output = ctx.options.analytics_output
    if not raw_output:
        ctx.log.error("analytics-test capture: analytics_output not set")
        return
    _output_path = raw_output
    os.makedirs(os.path.dirname(raw_output) or ".", exist_ok=True)
    open(_output_path, "a", encoding="utf-8").close()

    hosts_opt = ctx.options.analytics_hosts.strip()
    if hosts_opt:
        _hosts = [h.strip() for h in hosts_opt.split(",") if h.strip()]
    else:
        _hosts = list(DEFAULT_HOSTS)
    ctx.log.info(
        "analytics-test capture: writing to {} (hosts: {})".format(_output_path, ", ".join(_hosts))
    )


def request(flow: http.HTTPFlow) -> None:
    if _output_path is None:
        return
    url = flow.request.pretty_url
    if not ctx.options.analytics_capture_all:
        if not any(pattern in url for pattern in _hosts):
            return

    body_bytes = flow.request.raw_content or b""
    record = {
        "capturedAt": datetime.now(timezone.utc).isoformat(),
        "method": flow.request.method,
        "url": url,
        "host": flow.request.pretty_host,
        "path": flow.request.path.split("?", 1)[0],
        "headers": dict(flow.request.headers),
        "query": _query_to_dict(flow.request.query),
        "bodyBase64": base64.b64encode(body_bytes).decode("ascii"),
        "bodyEncoding": "base64",
    }
    line = json.dumps(record, ensure_ascii=False) + "\n"
    with _lock:
        with open(_output_path, "a", encoding="utf-8") as f:
            f.write(line)
            f.flush()


def _query_to_dict(query) -> dict:
    out: dict = {}
    for key, value in query.items(multi=True):
        if key in out:
            existing = out[key]
            if isinstance(existing, list):
                existing.append(value)
            else:
                out[key] = [existing, value]
        else:
            out[key] = value
    return out
