"""Allowlisted, session-scoped client for the local DataPilot MCP server."""

import json
import os
import re
import sys
from pathlib import Path
from time import perf_counter
from types import TracebackType
from typing import Any

from jsonschema import Draft202012Validator, ValidationError
from mcp import Client, StdioServerParameters

from app.core.config import settings
from app.observability import (
    inject_environment,
    record_mcp,
    set_observation_attributes,
    span,
)

BACKEND_DIR = Path(__file__).resolve().parents[1]
AGENT_TOOLS = frozenset(
    {
        "list_tables",
        "get_database_schema",
        "get_table_details",
        "generate_sql",
        "validate_sql",
        "execute_safe_query",
    }
)
_ERROR_CODE = re.compile(r"\b(?:POLICY_REJECTED:[A-Z_]+|[A-Z][A-Z_]+)\b")


class AgentToolError(Exception):
    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


class AgentMCPClient:
    """Connect to DataPilot's MCP server via in-process ContextVar or stdio."""

    def __init__(
        self,
        *,
        connection_id: str | None = None,
        owner_id: str | None = None,
        transport: str | None = None,
        context: Any | None = None,
    ) -> None:
        self._client: Client | None = None
        self._schemas: dict[str, dict[str, Any]] = {}
        self.discovered_names: tuple[str, ...] = ()
        self._connection_id = connection_id
        self._owner_id = owner_id
        self._transport = transport or settings.agent_mcp_transport
        self._context = context
        self._scope_cm: Any = None

    async def __aenter__(self) -> "AgentMCPClient":
        if self._transport == "inprocess":
            from app.mcp_server import server

            self._scope_cm = server.connection_scope(
                self._connection_id, self._owner_id, context=self._context
            )
            self._scope_cm.__enter__()
            client = Client(
                server.mcp, read_timeout_seconds=settings.agent_timeout_seconds
            )
        else:
            environment = os.environ.copy()
            inject_environment(environment)
            # Pass only opaque identifiers — never raw database passwords or DSNs.
            if self._connection_id and self._connection_id != "demo":
                environment["DATAPILOT_CONNECTION_ID"] = self._connection_id
                if self._owner_id:
                    environment["DATAPILOT_OWNER_ID"] = self._owner_id
            else:
                environment.pop("DATAPILOT_CONNECTION_ID", None)
                environment.pop("DATAPILOT_OWNER_ID", None)
            params = StdioServerParameters(
                command=sys.executable,
                args=["-m", "app.mcp_server"],
                cwd=BACKEND_DIR,
                env=environment,
            )
            client = Client(params, read_timeout_seconds=settings.agent_timeout_seconds)
        try:
            await client.__aenter__()
            tools = (await client.list_tools()).tools
            self.discovered_names = tuple(tool.name for tool in tools)
            self._schemas = {
                tool.name: tool.input_schema
                for tool in tools
                if tool.name in AGENT_TOOLS
            }
            if set(self._schemas) != AGENT_TOOLS:
                raise AgentToolError("MCP_TOOL_SET_UNAVAILABLE")
            for schema in self._schemas.values():
                Draft202012Validator.check_schema(schema)
            self._client = client
            return self
        except Exception:
            await client.__aexit__(None, None, None)
            if self._scope_cm is not None:
                self._scope_cm.__exit__(None, None, None)
                self._scope_cm = None
            raise

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        try:
            if self._client is not None:
                await self._client.__aexit__(exc_type, exc, tb)
                self._client = None
        finally:
            if self._scope_cm is not None:
                self._scope_cm.__exit__(exc_type, exc, tb)
                self._scope_cm = None

    async def call(self, name: str, arguments: dict[str, Any] | None = None) -> dict:
        if name not in AGENT_TOOLS or name not in self._schemas or self._client is None:
            raise AgentToolError("TOOL_NOT_APPROVED")
        args = arguments or {}
        try:
            Draft202012Validator(self._schemas[name]).validate(args)
        except ValidationError as exc:
            raise AgentToolError("INVALID_TOOL_ARGUMENT") from exc
        started = perf_counter()
        status = "failed"
        try:
            with span("mcp.tool", as_type="tool") as observation:
                set_observation_attributes(observation, {"mcp.tool.name": name})
                try:
                    result = await self._client.call_tool(name, args)
                except TimeoutError as exc:
                    raise AgentToolError("MCP_TIMEOUT") from exc
                except Exception as exc:
                    raise AgentToolError("MCP_UNAVAILABLE") from exc
                if result.is_error:
                    message = " ".join(
                        item.text for item in result.content if item.type == "text"
                    )
                    match = _ERROR_CODE.search(message)
                    raise AgentToolError(match.group() if match else "MCP_TOOL_FAILED")
                payload = result.structured_content
                if not isinstance(payload, dict):
                    raise AgentToolError("MALFORMED_TOOL_RESPONSE")
                if (
                    len(json.dumps(payload, ensure_ascii=False))
                    > settings.query_max_result_bytes + 8192
                ):
                    raise AgentToolError("MCP_OUTPUT_LIMIT_EXCEEDED")
                status = "completed"
                return payload
        finally:
            record_mcp(name, status, perf_counter() - started)
