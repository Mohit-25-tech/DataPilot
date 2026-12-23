"""Authenticated encryption (AES-256-GCM) for stored database credentials."""

from __future__ import annotations

import base64
import hashlib
import os
from uuid import UUID

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import settings

_NONCE_SIZE = 12
_KEY_SIZE = 32
_FORMAT_VERSION = b"\x01"


class EncryptionConfigurationError(RuntimeError):
    """Encryption key is missing or invalid."""


class DecryptionError(RuntimeError):
    """Stored credential could not be decrypted or authenticated."""


def _decode_key(raw: str) -> bytes:
    value = raw.strip()
    if not value:
        raise EncryptionConfigurationError("Encryption key must not be empty")
    try:
        # Accept standard base64 or base64url (with or without padding).
        padded = value + "=" * (-len(value) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii"))
    except Exception as exc:
        raise EncryptionConfigurationError(
            "CONNECTION_ENCRYPTION_KEY must be valid base64"
        ) from exc
    if len(decoded) != _KEY_SIZE:
        raise EncryptionConfigurationError(
            "CONNECTION_ENCRYPTION_KEY must decode to exactly 32 bytes"
        )
    return decoded


def key_id_for(key: bytes) -> str:
    return hashlib.sha256(key).hexdigest()[:12]


def _load_primary_key() -> tuple[str, bytes]:
    configured = settings.connection_encryption_key
    if configured is None:
        raise EncryptionConfigurationError(
            "CONNECTION_ENCRYPTION_KEY is not configured"
        )
    key = _decode_key(configured.get_secret_value())
    return key_id_for(key), key


def _load_keyring() -> dict[str, bytes]:
    keyring: dict[str, bytes] = {}
    primary_id, primary_key = _load_primary_key()
    keyring[primary_id] = primary_key
    previous = settings.connection_encryption_previous_keys
    if previous is not None:
        for item in previous.get_secret_value().split(","):
            if not item.strip():
                continue
            decoded = _decode_key(item)
            keyring[key_id_for(decoded)] = decoded
    return keyring


def _aad(owner_id: UUID, connection_id: UUID, credential_version: int) -> bytes:
    return f"datapilot:conn:v1:{owner_id}:{connection_id}:{credential_version}".encode(
        "utf-8"
    )


def encrypt_secret(
    plaintext: str,
    *,
    owner_id: UUID,
    connection_id: UUID,
    credential_version: int = 1,
) -> tuple[bytes, str]:
    """Encrypt plaintext bound to owner, connection ID, and credential version."""
    key_id, key = _load_primary_key()
    nonce = os.urandom(_NONCE_SIZE)
    cipher = AESGCM(key)
    ciphertext = cipher.encrypt(
        nonce,
        plaintext.encode("utf-8"),
        _aad(owner_id, connection_id, credential_version),
    )
    return _FORMAT_VERSION + nonce + ciphertext, key_id


def decrypt_secret(
    blob: bytes,
    *,
    key_id: str,
    owner_id: UUID,
    connection_id: UUID,
    credential_version: int = 1,
) -> str:
    """Decrypt and authenticate a credential blob; fails closed on tampering."""
    keyring = _load_keyring()
    key = keyring.get(key_id)
    if key is None:
        raise DecryptionError("Encryption key unavailable for stored credential")
    if len(blob) < 1 + _NONCE_SIZE + 16 or blob[:1] != _FORMAT_VERSION:
        raise DecryptionError("Stored credential format is invalid")
    nonce = blob[1 : 1 + _NONCE_SIZE]
    ciphertext = blob[1 + _NONCE_SIZE :]
    try:
        plaintext = AESGCM(key).decrypt(
            nonce,
            ciphertext,
            _aad(owner_id, connection_id, credential_version),
        )
        return plaintext.decode("utf-8")
    except (InvalidTag, UnicodeDecodeError) as exc:
        raise DecryptionError("Stored credential authentication failed") from exc
