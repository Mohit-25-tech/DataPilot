"""Exercise the real DataPilot MCP stdio protocol with the official SDK."""

import argparse
import asyncio
import os
import sys
from pathlib import Path

from mcp import Client, StdioServerParameters

BACKEND_DIR = Path(__file__).resolve().parents[1]


async def call(client: Client, name: str, arguments: dict | None = None) -> dict:
    result = await client.call_tool(name, arguments or {})
    if result.is_error:
        detail = " ".join(
            block.text for block in result.content if block.type == "text"
        )
        print(f"{name}: rejected ({detail})")
        return {"is_error": True}
    payload = result.structured_content or {}
    print(f"{name}: {payload}")
    return payload


async def run(include_llm: bool) -> None:
    environment = os.environ.copy()
    if not environment.get("SQL_ALLOWED_TABLES"):
        raise SystemExit("Set SQL_ALLOWED_TABLES before running this demo")
    parameters = StdioServerParameters(
        command=sys.executable,
        args=["-m", "app.mcp_server"],
        cwd=BACKEND_DIR,
        env=environment,
    )
    async with Client(parameters) as client:
        discovered = await client.list_tools()
        names = {tool.name for tool in discovered.tools}
        print("MCP tools:", ", ".join(sorted(names)))
        required = {
            "list_tables",
            "get_database_schema",
            "get_table_details",
            "generate_sql",
            "validate_sql",
            "execute_safe_query",
            "ask_database",
        }
        if names != required:
            raise RuntimeError("Unexpected MCP tool registration")
        await call(client, "list_tables")
        await call(client, "get_database_schema")
        await call(client, "get_table_details", {"table_name": "Artist"})
        await call(client, "validate_sql", {"sql": "SELECT COUNT(*) FROM Customer"})
        approved = await call(
            client, "execute_safe_query", {"sql": "SELECT COUNT(*) FROM Customer"}
        )
        if approved.get("is_error") or not approved.get("validation", {}).get(
            "allowed"
        ):
            raise RuntimeError("Approved query was not executed")
        for sql in ("DELETE FROM Customer", "SELECT * FROM sqlite_master"):
            rejected = await call(client, "execute_safe_query", {"sql": sql})
            if not rejected.get("is_error"):
                raise RuntimeError("Prohibited SQL was not rejected")
        if include_llm:
            question = "How many customers are there?"
            await call(client, "generate_sql", {"question": question})
            await call(client, "ask_database", {"question": question})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--with-llm", action="store_true")
    args = parser.parse_args()
    asyncio.run(run(args.with_llm))
