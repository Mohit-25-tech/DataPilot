"""Run the standalone MCP server over stdio."""

import logging
import os
import sys

from opentelemetry import context

from app.core.config import settings
from app.mcp_server.server import mcp
from app.observability import (
    JsonLogFormatter,
    configure,
    extracted_context,
    request_id_var,
)


def main() -> None:
    handler = logging.StreamHandler(sys.stderr)
    if settings.observability_enabled:
        handler.setFormatter(JsonLogFormatter())
        configure()
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    trace_token = context.attach(
        extracted_context(os.environ.get("DATAPILOT_TRACEPARENT"))
    )
    request_token = request_id_var.set(os.environ.get("DATAPILOT_REQUEST_ID"))
    try:
        mcp.run(transport="stdio")
    finally:
        request_id_var.reset(request_token)
        context.detach(trace_token)


if __name__ == "__main__":
    main()
