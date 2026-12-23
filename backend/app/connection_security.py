"""SSRF, network destination, TLS, and credential-redaction guards for connections."""

from __future__ import annotations

import ipaddress
import re
import socket
from dataclasses import dataclass
from urllib.parse import urlparse

from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

from app.core.config import settings

ALLOWED_TLS_MODES = frozenset({"require", "verify-ca", "verify-full"})
ALLOWED_DB_TYPES = frozenset({"postgresql"})

_HOST_LABEL = re.compile(r"^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$")
_METADATA_HOSTS = frozenset(
    {
        "metadata",
        "metadata.google.internal",
        "metadata.goog",
        "metadata.azure.internal",
        "169.254.169.254",
        "169.254.170.2",
        "fd00:ec2::254",
    }
)
_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")


class ConnectionSecurityError(ValueError):
    """Raised when a connection target violates network or security policy."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


@dataclass(frozen=True)
class ValidatedTarget:
    host: str
    port: int
    database_name: str
    tls_mode: str
    resolved_ip: str


def _is_disallowed_ip(
    address: ipaddress.IPv4Address | ipaddress.IPv6Address,
) -> bool:
    # Unwrap IPv4-mapped IPv6 addresses (e.g., ::ffff:127.0.0.1).
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
        address = address.ipv4_mapped
    if (
        address.is_loopback
        or address.is_private
        or address.is_link_local
        or address.is_multicast
        or address.is_reserved
        or address.is_unspecified
    ):
        return True
    if isinstance(address, ipaddress.IPv4Address) and address in _CGNAT_NET:
        return True
    return False


def _app_db_endpoint() -> tuple[str | None, int | None, str | None, frozenset[str]]:
    if not settings.app_database_url:
        return None, None, None, frozenset()
    try:
        url = make_url(settings.app_database_url.get_secret_value())
    except ArgumentError:
        return None, None, None, frozenset()
    host = (url.host or "").rstrip(".").casefold() or None
    port = url.port or 5432
    db = (url.database or "").casefold() or None
    ips: set[str] = set()
    if host:
        try:
            for info in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM):
                ips.add(str(info[4][0]))
        except OSError:
            pass
    return host, port, db, frozenset(ips)


def _supabase_host() -> str | None:
    if not settings.supabase_url:
        return None
    parsed = urlparse(settings.supabase_url)
    return (parsed.hostname or "").rstrip(".").casefold() or None


def validate_host_syntax(raw_host: str) -> str:
    host = raw_host.strip().rstrip(".")
    if not host or len(host) > 253:
        raise ConnectionSecurityError("INVALID_HOST", "Invalid database host")
    if any(char in host for char in " \t\r\n/@?#;\\"):
        raise ConnectionSecurityError("INVALID_HOST", "Invalid database host")
    if host.casefold() in _METADATA_HOSTS:
        raise ConnectionSecurityError("FORBIDDEN_HOST", "Target host is not permitted")
    # Reject bare IPv6 brackets after stripping for literal parsing.
    candidate = host[1:-1] if host.startswith("[") and host.endswith("]") else host
    try:
        ipaddress.ip_address(candidate)
        return candidate
    except ValueError:
        pass
    labels = host.split(".")
    if not all(_HOST_LABEL.match(label) for label in labels):
        raise ConnectionSecurityError("INVALID_HOST", "Invalid database host")
    return host


def validate_connection_target(
    *,
    db_type: str,
    host: str,
    port: int,
    database_name: str,
    tls_mode: str = "require",
    resolver=socket.getaddrinfo,
) -> ValidatedTarget:
    """Validate protocol, host, port, TLS mode, SSRF rules, and app-DB separation."""
    if db_type not in ALLOWED_DB_TYPES:
        raise ConnectionSecurityError(
            "UNSUPPORTED_DB_TYPE", "Only PostgreSQL connections are supported"
        )
    if tls_mode not in ALLOWED_TLS_MODES:
        raise ConnectionSecurityError(
            "INVALID_TLS_MODE", "Unsupported TLS mode; TLS is required"
        )
    if not isinstance(port, int) or isinstance(port, bool) or not (1 <= port <= 65535):
        raise ConnectionSecurityError(
            "INVALID_PORT", "Port must be between 1 and 65535"
        )
    db_name = database_name.strip()
    if not db_name or len(db_name) > 128 or any(ord(c) < 32 for c in db_name):
        raise ConnectionSecurityError("INVALID_DATABASE_NAME", "Invalid database name")
    normalized_host = validate_host_syntax(host)
    folded_host = normalized_host.casefold()

    # Block internal Supabase host & application database endpoint explicitly.
    app_host, app_port, app_db, app_ips = _app_db_endpoint()
    sb_host = _supabase_host()
    if sb_host and folded_host == sb_host:
        raise ConnectionSecurityError(
            "FORBIDDEN_HOST", "Internal application host cannot be registered"
        )
    if (
        app_host
        and folded_host == app_host
        and (port == app_port and (not app_db or db_name.casefold() == app_db))
    ):
        raise ConnectionSecurityError(
            "FORBIDDEN_HOST", "Application database cannot be registered for analytics"
        )

    # Resolve hostname and verify every returned IP address.
    try:
        infos = resolver(normalized_host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ConnectionSecurityError(
            "HOST_RESOLUTION_FAILED", "Could not resolve database host"
        ) from exc
    if not infos:
        raise ConnectionSecurityError(
            "HOST_RESOLUTION_FAILED", "Could not resolve database host"
        )

    resolved_ips: list[str] = []
    for info in infos:
        raw_ip = str(info[4][0])
        try:
            addr = ipaddress.ip_address(raw_ip)
        except ValueError as exc:
            raise ConnectionSecurityError(
                "FORBIDDEN_HOST", "Resolved address is invalid"
            ) from exc
        if (
            str(addr) in app_ips
            and port == app_port
            and (not app_db or db_name.casefold() == app_db)
        ):
            raise ConnectionSecurityError(
                "FORBIDDEN_HOST",
                "Application database cannot be registered for analytics",
            )
        if not settings.connection_allow_private_networks and _is_disallowed_ip(addr):
            raise ConnectionSecurityError(
                "FORBIDDEN_HOST", "Private, loopback, or reserved hosts are not allowed"
            )
        resolved_ips.append(str(addr))

    return ValidatedTarget(
        host=normalized_host,
        port=port,
        database_name=db_name,
        tls_mode=tls_mode,
        resolved_ip=resolved_ips[0],
    )


def redact_secrets(message: str, secrets: tuple[str, ...] = ()) -> str:
    """Scrub passwords, DSNs, and bearer tokens from log/error strings."""
    cleaned = message
    for secret in secrets:
        if secret:
            cleaned = cleaned.replace(secret, "[REDACTED]")
    cleaned = re.sub(
        r"(postgres(?:ql)?(?:\+\w+)?://[^:\s/]+:)([^@\s]+)(@)",
        r"\1[REDACTED]\3",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(
        r"(password\s*=\s*)([^\s;]+)",
        r"\1[REDACTED]",
        cleaned,
        flags=re.IGNORECASE,
    )
    return cleaned
