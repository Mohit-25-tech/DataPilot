"""Privacy-preserving, optional tracing and bounded Prometheus metrics."""

import json
import logging
import threading
from contextlib import contextmanager, nullcontext
from contextvars import ContextVar

from opentelemetry import propagate, trace
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest

from app.core.config import settings

request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)
_configured = False
_lock = threading.Lock()
_langfuse = None
_logger = logging.getLogger(__name__)

API_REQUESTS = Counter(
    "datapilot_api_requests_total", "API responses", ["route", "method", "status"]
)
API_LATENCY = Histogram("datapilot_api_duration_seconds", "API duration", ["route"])
LLM_REQUESTS = Counter(
    "datapilot_llm_requests_total",
    "Model attempts",
    ["provider", "model", "task", "status"],
)
LLM_FAILURES = Counter(
    "datapilot_llm_failures_total", "Model failures", ["provider", "task", "reason"]
)
LLM_FALLBACKS = Counter(
    "datapilot_llm_fallbacks_total", "Model fallback attempts", ["task", "reason"]
)
LLM_TOKENS = Counter(
    "datapilot_llm_tokens_total",
    "Reported model tokens",
    ["provider", "model", "task", "direction"],
)
LLM_COST = Counter(
    "datapilot_llm_estimated_cost_usd_total",
    "Estimated model cost",
    ["provider", "model", "task"],
)
LLM_LATENCY = Histogram(
    "datapilot_llm_duration_seconds", "Model attempt duration", ["provider", "task"]
)
MCP_CALLS = Counter("datapilot_mcp_calls_total", "MCP tool calls", ["tool", "status"])
MCP_LATENCY = Histogram("datapilot_mcp_duration_seconds", "MCP tool duration", ["tool"])
SQL_REJECTIONS = Counter(
    "datapilot_sql_rejections_total", "SQL policy rejections", ["code"]
)
INTENT_REJECTIONS = Counter(
    "datapilot_intent_rejections_total",
    "Intent-stage read-only policy rejections",
    ["code"],
)
SQL_EXECUTION = Histogram(
    "datapilot_sql_execution_seconds", "SQL execution duration", ["status"]
)
SQL_TIMEOUTS = Counter("datapilot_sql_timeouts_total", "SQL query timeouts")
CONNECTION_TESTS = Counter(
    "datapilot_connection_tests_total", "Connection tests", ["outcome"]
)
CONNECTION_TEST_LATENCY = Histogram(
    "datapilot_connection_test_seconds", "Connection test duration"
)
AGENT_RESULTS = Counter(
    "datapilot_agent_results_total", "Agent terminal outcomes", ["status"]
)
AGENT_REPAIRS = Counter("datapilot_agent_repairs_total", "Agent SQL repair attempts")
CACHE_EVENTS = Counter(
    "datapilot_cache_events_total", "Cache access outcomes", ["cache", "outcome"]
)
LLM_CALLS_SKIPPED = Counter(
    "datapilot_llm_calls_skipped_total", "LLM calls avoided by cache", ["cache"]
)
DB_ACQUIRE_LATENCY = Histogram(
    "datapilot_db_acquire_seconds",
    "Database connection acquisition duration",
    ["dialect"],
)
CONVERSATION_EVENTS = Counter(
    "datapilot_conversation_events_total",
    "Conversational context resolution outcomes",
    ["turn_type", "outcome"],
)


def configure() -> None:
    """Initialize exporters once without blocking application work."""
    global _configured, _langfuse
    if _configured or not settings.observability_enabled:
        return
    with _lock:
        if _configured:
            return
        try:
            provider = TracerProvider(
                resource=Resource.create({"service.name": "datapilot-backend"})
            )
            if settings.otlp_endpoint:
                from opentelemetry.exporter.otlp.proto.http.trace_exporter import (
                    OTLPSpanExporter,
                )

                provider.add_span_processor(
                    BatchSpanProcessor(
                        OTLPSpanExporter(endpoint=settings.otlp_endpoint, timeout=3),
                        max_queue_size=256,
                        max_export_batch_size=32,
                        schedule_delay_millis=5000,
                        export_timeout_millis=3000,
                    )
                )
            trace.set_tracer_provider(provider)
            if (
                settings.langfuse_enabled
                and settings.langfuse_public_key
                and settings.langfuse_secret_key
            ):
                from langfuse import Langfuse

                _langfuse = Langfuse(
                    public_key=settings.langfuse_public_key.get_secret_value(),
                    secret_key=settings.langfuse_secret_key.get_secret_value(),
                    base_url=settings.langfuse_base_url,
                    tracer_provider=provider,
                    flush_at=50,
                    flush_interval=5,
                    timeout=3,
                )
        except Exception:
            _logger.warning("telemetry_setup_failed")
        _configured = True


def configure_logging() -> None:
    """Format application logs with correlation fields without touching host logging."""
    if not settings.observability_enabled:
        return
    application_logger = logging.getLogger("app")
    if any(
        getattr(handler, "_datapilot_json", False)
        for handler in application_logger.handlers
    ):
        return
    handler = logging.StreamHandler()
    handler.setFormatter(JsonLogFormatter())
    handler._datapilot_json = True
    application_logger.addHandler(handler)
    application_logger.setLevel(logging.INFO)
    application_logger.propagate = False


_SAFE_TRACE_METADATA_KEYS = frozenset(
    {
        "request_id",
        "dialect",
        "turn_type",
        "cache_status",
        "status",
        "connection_scope",
        "provider",
        "task",
        "fallback_count",
        "error_category",
        "is_fallback",
    }
)


def _sanitize_trace_metadata(
    metadata: dict[str, object] | None,
) -> dict[str, str]:
    if not metadata:
        return {}
    safe: dict[str, str] = {}
    for key, value in metadata.items():
        if key not in _SAFE_TRACE_METADATA_KEYS or value is None:
            continue
        if isinstance(value, bool):
            safe[key] = "true" if value else "false"
        elif isinstance(value, (int, float, str)):
            safe[key] = str(value)[:128]
    return safe


def set_observation_attributes(
    observation: object | None, attributes: dict[str, object]
) -> None:
    """Safely attach non-PII attributes to either OTel spans or Langfuse spans."""
    if observation is None or not attributes:
        return
    safe = {
        k: v
        for k, v in attributes.items()
        if v is not None and isinstance(v, (str, int, float, bool))
    }
    if not safe:
        return
    try:
        if hasattr(observation, "set_attribute"):
            for key, value in safe.items():
                observation.set_attribute(key, value)
        elif hasattr(observation, "update"):
            observation.update(metadata=safe)
    except Exception:
        _logger.warning("telemetry_attribute_update_failed")


@contextmanager
def trace_attributes(
    *,
    trace_name: str,
    session_id: str | None = None,
    metadata: dict[str, object] | None = None,
    tags: list[str] | None = None,
):
    """Propagate safe request-level trace metadata to all nested observations."""
    if not settings.observability_enabled:
        yield
        return
    cm = nullcontext()
    try:
        configure()
        if _langfuse is not None:
            from langfuse import propagate_attributes

            safe_meta = _sanitize_trace_metadata(metadata)
            safe_tags = [str(tag)[:64] for tag in (tags or []) if tag][:8]
            cm = propagate_attributes(
                trace_name=trace_name[:128],
                session_id=session_id[:64] if session_id else None,
                metadata=safe_meta or None,
                tags=safe_tags or None,
            )
    except Exception:
        _logger.warning("telemetry_trace_attributes_failed")
        cm = nullcontext()
    entered = False
    try:
        cm.__enter__()
        entered = True
    except Exception:
        _logger.warning("telemetry_trace_attributes_failed")
    try:
        yield
    finally:
        if entered:
            try:
                cm.__exit__(None, None, None)
            except Exception:
                _logger.warning("telemetry_trace_attributes_failed")


@contextmanager
def span(
    name: str,
    *,
    generation: bool = False,
    as_type: str | None = None,
    model: str | None = None,
):
    if not settings.observability_enabled:
        yield None
        return
    obs_type = "generation" if generation else as_type
    try:
        configure()
        if obs_type is not None and _langfuse is not None:
            context = _langfuse.start_as_current_observation(
                name=name, as_type=obs_type, model=model
            )
        else:
            context = trace.get_tracer("datapilot").start_as_current_span(
                name, record_exception=False, set_status_on_exception=False
            )
    except Exception:
        _logger.warning("telemetry_span_failed name=%s", name)
        context = nullcontext(None)
    observation = None
    entered = False
    try:
        observation = context.__enter__()
        entered = True
    except Exception:
        _logger.warning("telemetry_span_failed name=%s", name)
    try:
        yield observation
    except BaseException as exc:
        if entered:
            try:
                context.__exit__(type(exc), exc, exc.__traceback__)
            except Exception:
                _logger.warning("telemetry_span_failed name=%s", name)
        raise
    else:
        if entered:
            try:
                context.__exit__(None, None, None)
            except Exception:
                _logger.warning("telemetry_span_failed name=%s", name)


def current_trace_id() -> str | None:
    context = trace.get_current_span().get_span_context()
    return f"{context.trace_id:032x}" if context.is_valid else None


def inject_environment(environment: dict[str, str]) -> None:
    carrier: dict[str, str] = {}
    propagate.inject(carrier)
    if "traceparent" in carrier:
        environment["DATAPILOT_TRACEPARENT"] = carrier["traceparent"]
    request_id = request_id_var.get()
    if request_id:
        environment["DATAPILOT_REQUEST_ID"] = request_id


def extracted_context(traceparent: str | None):
    return propagate.extract({"traceparent": traceparent} if traceparent else {})


def record_api(route: str, method: str, status: int, duration: float) -> None:
    if settings.observability_enabled:
        API_REQUESTS.labels(route, method, str(status // 100) + "xx").inc()
        API_LATENCY.labels(route).observe(duration)


def record_llm(attempt) -> None:
    if not settings.observability_enabled:
        return
    provider = (
        attempt.provider
        if attempt.provider in {"gemini", "openai", "groq"}
        else "other"
    )
    configured_models = {settings.llm_model, settings.openai_model, settings.groq_model}
    model = attempt.model if attempt.model in configured_models else "other"
    task = (
        attempt.task
        if attempt.task in {"intent", "sql", "repair", "answer"}
        else "other"
    )
    status = attempt.status if attempt.status in {"completed", "failed"} else "failed"
    LLM_REQUESTS.labels(provider, model, task, status).inc()
    LLM_LATENCY.labels(provider, task).observe(attempt.latency_ms / 1000)
    if attempt.reason:
        reason = (
            attempt.reason
            if attempt.reason
            in {
                "rate_limit",
                "timeout",
                "provider_error",
                "invalid_model",
                "malformed_output",
                "provider_auth",
            }
            else "other"
        )
        LLM_FAILURES.labels(provider, task, reason).inc()
    for direction, value in (
        ("input", attempt.input_tokens),
        ("output", attempt.output_tokens),
    ):
        if value is not None:
            LLM_TOKENS.labels(provider, model, task, direction).inc(value)
    if attempt.estimated_cost_usd is not None:
        LLM_COST.labels(provider, model, task).inc(float(attempt.estimated_cost_usd))


def record_fallback(task: str, reason: str) -> None:
    if settings.observability_enabled:
        safe_task = task if task in {"intent", "sql", "repair", "answer"} else "other"
        safe_reason = (
            reason
            if reason
            in {
                "rate_limit",
                "timeout",
                "provider_error",
                "invalid_model",
                "malformed_output",
            }
            else "other"
        )
        LLM_FALLBACKS.labels(safe_task, safe_reason).inc()


def record_mcp(tool: str, status: str, duration: float) -> None:
    if settings.observability_enabled:
        name = (
            tool
            if tool
            in {
                "list_tables",
                "get_database_schema",
                "get_table_details",
                "generate_sql",
                "validate_sql",
                "execute_safe_query",
                "ask_database",
            }
            else "other"
        )
        MCP_CALLS.labels(
            name, status if status in {"completed", "failed"} else "failed"
        ).inc()
        MCP_LATENCY.labels(name).observe(duration)


def record_sql_rejection(code: str) -> None:
    if settings.observability_enabled:
        permitted = {
            "INVALID_SQL",
            "MULTIPLE_STATEMENTS",
            "FORBIDDEN_OPERATION",
            "FORBIDDEN_FUNCTION",
            "UNKNOWN_TABLE",
            "RESTRICTED_TABLE",
            "RESTRICTED_SCHEMA",
            "UNKNOWN_COLUMN",
            "RESTRICTED_COLUMN",
            "AMBIGUOUS_COLUMN",
            "UNSUPPORTED_SYNTAX",
        }
        SQL_REJECTIONS.labels(code if code in permitted else "other").inc()


def record_intent_rejection(code: str) -> None:
    if settings.observability_enabled:
        permitted = {"WRITE_REQUEST_BLOCKED"}
        INTENT_REJECTIONS.labels(code if code in permitted else "other").inc()


def record_connection_test(outcome: str, duration: float) -> None:
    if settings.observability_enabled:
        safe = outcome if outcome in {"connected", "failed", "blocked"} else "failed"
        CONNECTION_TESTS.labels(safe).inc()
        CONNECTION_TEST_LATENCY.observe(duration)


def record_execution(status: str, duration: float) -> None:
    if settings.observability_enabled:
        SQL_EXECUTION.labels(
            status if status in {"completed", "failed", "timeout"} else "failed"
        ).observe(duration)
        if status == "timeout":
            SQL_TIMEOUTS.inc()


def record_agent(status: str, repairs: int) -> None:
    if settings.observability_enabled:
        allowed = {
            "completed",
            "clarification_required",
            "unsupported",
            "cannot_answer",
            "rejected",
            "failed",
            "timeout",
            "budget_exceeded",
        }
        AGENT_RESULTS.labels(status if status in allowed else "failed").inc()
        if repairs:
            AGENT_REPAIRS.inc(repairs)


def record_cache_event(cache: str, outcome: str) -> None:
    if settings.observability_enabled:
        safe_cache = cache if cache in {"schema", "query_plan"} else "other"
        safe_outcome = (
            outcome
            if outcome
            in {"hit", "miss", "evict", "invalidated", "coalesced", "stale_rejected"}
            else "other"
        )
        CACHE_EVENTS.labels(safe_cache, safe_outcome).inc()


def record_llm_calls_skipped(cache: str, count: int) -> None:
    if settings.observability_enabled and count > 0:
        safe_cache = cache if cache in {"query_plan"} else "other"
        LLM_CALLS_SKIPPED.labels(safe_cache).inc(count)


def record_db_acquire(dialect: str, duration_seconds: float) -> None:
    if settings.observability_enabled and duration_seconds >= 0:
        safe_dialect = dialect if dialect in {"sqlite", "postgresql"} else "other"
        DB_ACQUIRE_LATENCY.labels(safe_dialect).observe(duration_seconds)


def record_conversation_event(turn_type: str, outcome: str) -> None:
    if settings.observability_enabled:
        safe_turn = (
            turn_type
            if turn_type
            in {
                "independent",
                "followup",
                "clarification_response",
                "presentation_only",
                "reset",
            }
            else "other"
        )
        safe_outcome = (
            outcome
            if outcome in {"used", "clarification", "reset", "fresh"}
            else "other"
        )
        CONVERSATION_EVENTS.labels(safe_turn, safe_outcome).inc()


def metrics_payload() -> tuple[bytes, str]:
    return generate_latest(), CONTENT_TYPE_LATEST


def publish_evaluation_score(
    trace_id: str, name: str, value: float, case_id: str
) -> None:
    """Attach safe benchmark scores to an existing trace when Langfuse is enabled."""
    if not settings.observability_enabled or not settings.langfuse_enabled:
        return
    try:
        configure()
        if _langfuse is not None:
            _langfuse.create_score(
                trace_id=trace_id,
                name="evaluation." + name,
                value=value,
                data_type="NUMERIC",
                metadata={"case_id": case_id},
            )
    except Exception:
        _logger.warning("evaluation_score_export_failed")


class JsonLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        return json.dumps(
            {
                "level": record.levelname,
                "logger": record.name,
                "message": record.getMessage(),
                "request_id": request_id_var.get(),
                "trace_id": current_trace_id(),
            },
            ensure_ascii=False,
        )
