"""Canonical SnapSphere error exceptions and JSON envelope handlers."""

from __future__ import annotations

from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class SnapSphereError(Exception):
    """Domain exception emitting the canonical SnapSphere error envelope."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}


def error_envelope(code: str, message: str, details: dict[str, Any] | None = None) -> dict[str, Any]:
    """Build canonical {"error": {"code": ..., "message": ..., "details": ...}} payload."""
    return {
        "error": {
            "code": code,
            "message": message,
            "details": details or {},
        }
    }


def _http_status_to_default_code(http_status: int) -> str:
    mapping = {
        400: "VALIDATION_ERROR",
        401: "UNAUTHORIZED",
        403: "FORBIDDEN",
        404: "RESOURCE_NOT_FOUND",
        409: "CONFLICT",
        410: "EVENT_EXPIRED",
        413: "PAYLOAD_TOO_LARGE",
        422: "VALIDATION_ERROR",
        429: "RATE_LIMITED",
        503: "STORAGE_PROVIDER_NOT_CONFIGURED",
    }
    return mapping.get(http_status, "INTERNAL_ERROR")


def register_exception_handlers(app: FastAPI) -> None:
    """Register global exception handlers enforcing the canonical API error envelope."""

    @app.exception_handler(httpx.HTTPError)
    async def upstream_error_handler(_request: Request, exc: httpx.HTTPError) -> JSONResponse:
        return JSONResponse(
            status_code=502,
            content=error_envelope("UPSTREAM_ERROR", "External service request failed."),
        )

    @app.exception_handler(SnapSphereError)
    async def snapsphere_error_handler(_request: Request, exc: SnapSphereError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=error_envelope(exc.code, exc.message, exc.details),
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
        errors = []
        for err in exc.errors():
            loc = ".".join(str(part) for part in err.get("loc", []))
            errors.append(
                {
                    "field": loc,
                    "message": err.get("msg", "Invalid value"),
                    "type": err.get("type", "value_error"),
                }
            )
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content=error_envelope(
                "VALIDATION_ERROR",
                "Request validation failed.",
                {"errors": errors},
            ),
        )

    @app.exception_handler(HTTPException)
    async def http_exception_handler(_request: Request, exc: HTTPException) -> JSONResponse:
        if isinstance(exc.detail, dict) and "error" in exc.detail:
            return JSONResponse(status_code=exc.status_code, content=exc.detail)
        code = _http_status_to_default_code(exc.status_code)
        message = str(exc.detail) if exc.detail else "Request failed."
        return JSONResponse(
            status_code=exc.status_code,
            content=error_envelope(code, message, {}),
        )
