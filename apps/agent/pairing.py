"""Parse a private one-time link and exchange it only with the trusted HIMMER host."""
from __future__ import annotations
import re
from urllib.parse import urlparse
import requests

TRUSTED_HOST = "himmer.in"
# www.himmer.in is still accepted in case an old link or a DNS redirect shows up; the link's own host is used.
_TRUSTED_HOSTS = {TRUSTED_HOST, "www.himmer.in"}


def parse_link(link: str) -> tuple[str, str]:
    raw = link.strip()
    if not raw:
        raise ValueError("No connection link found. Click 'Get my connection link' on the dashboard and paste it here.")
    url = urlparse(raw)
    host = url.hostname or ""
    if url.scheme != "https":
        raise ValueError(
            f"Link must start with https:// — got '{url.scheme}://'. "
            "Copy the link again from your HIMMER dashboard."
        )
    if url.username is not None or url.password is not None or "@" in url.netloc:
        raise ValueError(
            "Link must not contain a username or password. "
            "Copy the link directly from your HIMMER dashboard."
        )
    if url.port is not None or ":" in url.netloc:
        raise ValueError(
            "Link must not specify a port number. "
            "Copy the link directly from your HIMMER dashboard."
        )
    if host not in _TRUSTED_HOSTS:
        raise ValueError(
            f"Link must come from himmer.in — got '{host or '(no host)'}'. "
            "Copy the link directly from your HIMMER dashboard without editing it."
        )
    if url.path != "/agent/connect":
        raise ValueError(
            f"Link path must be /agent/connect — got '{url.path or '(empty)'}'. "
            "Copy the full link from your dashboard."
        )
    if url.query or url.params or "?" in raw.split("#", 1)[0]:
        raise ValueError(
            "Link contains unexpected query parameters. "
            "Copy the link directly from your HIMMER dashboard."
        )
    fragment = url.fragment
    if not fragment:
        raise ValueError(
            "Link is missing the token after the # character. "
            "Copy the entire link — including everything after #."
        )
    if not re.fullmatch(r"[a-f0-9]{64}", fragment):
        raise ValueError(
            f"Token in link is invalid ({len(fragment)} chars, expected 64 hex). "
            "Generate a new connection link from your dashboard."
        )
    return f"https://{host}", fragment


def _redirect_origin(response, path: str) -> str | None:
    """Origin to retry at when HIMMER's domain redirects www <-> apex; only trusted hosts, same path, https."""
    if response.status_code not in (307, 308):
        return None
    target = urlparse(response.headers.get("Location", ""))
    if target.scheme == "https" and target.hostname in _TRUSTED_HOSTS and target.port is None and target.path == path:
        return f"https://{target.hostname}"
    return None


def redeem_link(link: str) -> dict:
    origin, token = parse_link(link)
    path = "/api/agent/pair"
    response = requests.post(f"{origin}{path}", json={"token": token}, timeout=20, allow_redirects=False)
    # The site may serve from himmer.in and redirect www to it; follow that one hop by hand (never to other hosts).
    redirected = _redirect_origin(response, path)
    if redirected:
        origin = redirected
        response = requests.post(f"{origin}{path}", json={"token": token}, timeout=20, allow_redirects=False)
    if response.status_code != 200:
        try:
            message = response.json().get("error", "Connection failed. Try a new link.")
        except ValueError:
            message = "Connection service is unavailable. Try again shortly."
        raise RuntimeError(message)
    data = response.json()
    if not data.get("agentToken") or not data.get("shopId"):
        raise RuntimeError("Incomplete connection response. Generate a new link.")
    return {"PRINTBUDDY_API_BASE": origin, "AGENT_TOKEN": data["agentToken"], "SHOP_ID": data["shopId"],
            "SHOP_NAME": data.get("shopName", "Your shop"), "PRINTBUDDY_PRINT_MODE": "real", "PRINTER_NAME": ""}
