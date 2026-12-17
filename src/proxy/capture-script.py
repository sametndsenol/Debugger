"""mitmproxy addon: capture analytics SDK requests as JSONL.

Output file path comes from the --set analytics_output=<path> option.
Hostname filter comes from --set analytics_hosts="a,b,c". When unset,
a sensible default list (Firebase, GA4, Adjust, AppsFlyer) is used.

Captured on the `response` hook so the server's reply is included too
(Adjust's /attribution result lives in the response body). Each line is one
captured flow:
  {
    "capturedAt": "2026-05-19T12:34:56.789Z",
    "method": "POST",
    "url": "https://app-measurement.com/a",
    "host": "app-measurement.com",
    "path": "/a",
    "headers": {...},
    "query": {...},
    "bodyBase64": "...",
    "bodyEncoding": "base64",
    "statusCode": 200,
    "responseHeaders": {...},
    "responseBodyBase64": "..."   # content-decoded, capped at 512 KiB
  }
"""
from __future__ import annotations

import base64
import json
import os
import threading
from datetime import datetime, timezone
from typing import Optional

from mitmproxy import ctx, http, tls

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
_connections_path: Optional[str] = None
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
        name="analytics_connections",
        typespec=str,
        default="",
        help="Path to JSONL file listing every host the device connects to (incl. passthrough).",
    )
    loader.add_option(
        name="analytics_capture_all",
        typespec=bool,
        default=False,
        help="Capture every request (debug mode). Bypasses analytics_hosts filter.",
    )


def configure(updated) -> None:
    global _output_path, _hosts, _connections_path
    _connections_path = ctx.options.analytics_connections or None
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


# Cap how much response body we persist. Analytics responses are tiny, but in
# capture_all mode a flow could be an image/video — don't bloat the JSONL.
_MAX_RESPONSE_BYTES = 512 * 1024


def _matches(url: str) -> bool:
    if ctx.options.analytics_capture_all:
        return True
    return any(pattern in url for pattern in _hosts)


def _write(record: dict) -> None:
    line = json.dumps(record, ensure_ascii=False) + "\n"
    with _lock:
        with open(_output_path, "a", encoding="utf-8") as f:
            f.write(line)
            f.flush()


def _base_record(flow: http.HTTPFlow) -> dict:
    body_bytes = flow.request.raw_content or b""
    return {
        "capturedAt": datetime.now(timezone.utc).isoformat(),
        "method": flow.request.method,
        "url": flow.request.pretty_url,
        "host": flow.request.pretty_host,
        "path": flow.request.path.split("?", 1)[0],
        "headers": dict(flow.request.headers),
        "query": _query_to_dict(flow.request.query),
        "bodyBase64": base64.b64encode(body_bytes).decode("ascii"),
        "bodyEncoding": "base64",
    }


def response(flow: http.HTTPFlow) -> None:
    # Capture on response so we also have the server's reply — Adjust's
    # /attribution result (tracker / campaign / adgroup) lives in the response
    # body, not the request. Falls back to request-only via the error() hook.
    if _output_path is None:
        return
    if not _matches(flow.request.pretty_url):
        return

    record = _base_record(flow)
    if flow.response is not None:
        record["statusCode"] = flow.response.status_code
        record["responseHeaders"] = dict(flow.response.headers)
        try:
            # `.content` is decoded (gzip/br removed) so the normalizer gets
            # plain bytes; raw_content would still be compressed.
            resp_bytes = flow.response.content or b""
        except Exception:
            resp_bytes = flow.response.raw_content or b""
        if 0 < len(resp_bytes) <= _MAX_RESPONSE_BYTES:
            record["responseBodyBase64"] = base64.b64encode(resp_bytes).decode("ascii")
    _write(record)


def error(flow: http.HTTPFlow) -> None:
    # Connection failed / no response — still record the request so the live
    # debug stream shows the attempt.
    if _output_path is None or flow.request is None:
        return
    if not _matches(flow.request.pretty_url):
        return
    _write(_base_record(flow))


def _write_connection(kind: str, host: Optional[str]) -> None:
    if not _connections_path or not host:
        return
    line = json.dumps(
        {"type": kind, "host": host.lower(), "at": datetime.now(timezone.utc).isoformat()}
    ) + "\n"
    with _lock:
        with open(_connections_path, "a", encoding="utf-8") as f:
            f.write(line)


def http_connect(flow: http.HTTPFlow) -> None:
    # Fires for EVERY CONNECT, including hosts bank mode tunnels untouched, so
    # the UI can list where the app talks to (e.g. an on-prem Dataroid host).
    _write_connection("connect", flow.request.host)


def tls_failed_client(data: tls.TlsData) -> None:
    # The device rejected our certificate for this host: the SDK/app pins it.
    host = data.context.client.sni
    if not host and data.context.server.address:
        host = data.context.server.address[0]
    _write_connection("tls_failed", host)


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
