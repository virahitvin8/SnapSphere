"""Unit and integration tests for SnapSphere card_watcher.py."""

from __future__ import annotations

import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import logging
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
from typing import Any, Optional
import unittest
from unittest import mock
from urllib.parse import parse_qs, urlparse

WATCHER_DIR = Path(__file__).resolve().parent
if str(WATCHER_DIR) not in sys.path:
    sys.path.insert(0, str(WATCHER_DIR))

import card_watcher  # noqa: E402


class MockSnapSphereBackend:
    """In-memory SnapSphere upload backend paired with a local ThreadingHTTPServer."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.tokens: dict[str, dict[str, Any]] = {
            "ss_inv_photographer_secret_7890": {
                "access_token": "jwt_scoped_event_alpha_secret",
                "event_id": "evt-alpha-001",
                "event_title": "Alpha Reception",
                "member_id": "mem-alpha-01",
                "revoked": False,
            },
            "ss_inv_photographer_beta_4321": {
                "access_token": "jwt_scoped_event_beta_secret",
                "event_id": "evt-beta-002",
                "event_title": "Beta Gala",
                "member_id": "mem-beta-02",
                "revoked": False,
            },
        }
        self.batches: dict[str, dict[str, Any]] = {}
        self.uploads: dict[str, dict[str, Any]] = {}
        self.completed_by_key: dict[tuple[str, str], dict[str, Any]] = {}
        self.active_by_key: dict[tuple[str, str], str] = {}
        self.request_log: list[dict[str, Any]] = []
        # Map chunk_index -> list of HTTP status codes to inject before succeeding,
        # or int status code to fail permanently.
        self.chunk_faults: dict[int, list[int] | int] = {}
        self.omit_received_chunks_on_init: bool = False
        self._seq = 0

    def next_id(self, prefix: str) -> str:
        self._seq += 1
        return f"{prefix}_{self._seq:04d}"

    def auth_event_for_header(self, auth_header: Optional[str]) -> Optional[str]:
        if not auth_header or not auth_header.startswith("Bearer "):
            return None
        token = auth_header[len("Bearer ") :]
        for info in self.tokens.values():
            if info["access_token"] == token and not info["revoked"]:
                return str(info["event_id"])
        return None


def make_handler(backend: MockSnapSphereBackend) -> type[BaseHTTPRequestHandler]:
    """Create a request handler bound to a MockSnapSphereBackend instance."""

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Silence default stderr server logging during tests.
            return

        def _read_body(self) -> bytes:
            length = int(self.headers.get("Content-Length") or "0")
            return self.rfile.read(length) if length > 0 else b""

        def _send_json(self, status: int, payload: dict[str, Any]) -> None:
            encoded = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def _send_error_json(
            self,
            status: int,
            code: str,
            message: str,
        ) -> None:
            self._send_json(
                status,
                {"error": {"code": code, "message": message, "details": {}}},
            )

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            raw_body = self._read_body()
            payload = json.loads(raw_body.decode("utf-8")) if raw_body else {}

            with backend.lock:
                backend.request_log.append(
                    {
                        "method": "POST",
                        "path": parsed.path,
                        "query": parsed.query,
                        "payload": payload,
                    }
                )

                if parsed.path == "/api/photographer/verify-token":
                    invite_token = payload.get("invite_token")
                    info = backend.tokens.get(str(invite_token))
                    if info is None:
                        self._send_error_json(
                            404, "RESOURCE_NOT_FOUND", "Invite token not found"
                        )
                        return
                    if info["revoked"]:
                        self._send_error_json(
                            403,
                            "INVITE_REVOKED_OR_EXPIRED",
                            "Invite has been revoked or expired",
                        )
                        return
                    self._send_json(
                        200,
                        {
                            "access_token": info["access_token"],
                            "token_type": "bearer",
                            "expires_in": 43200,
                            "role": "photographer",
                            "event": {
                                "id": info["event_id"],
                                "title": info["event_title"],
                            },
                            "member": {"id": info["member_id"]},
                        },
                    )
                    return

                authed_event_id = backend.auth_event_for_header(
                    self.headers.get("Authorization")
                )
                parts = [p for p in parsed.path.split("/") if p]
                if len(parts) >= 4 and parts[0] == "api" and parts[1] == "uploads":
                    event_id = parts[2]
                    if authed_event_id is None:
                        self._send_error_json(401, "UNAUTHORIZED", "Invalid token")
                        return
                    if authed_event_id != event_id:
                        self._send_error_json(403, "FORBIDDEN", "Wrong event scope")
                        return

                    action = parts[3]
                    if action == "batch" and len(parts) == 4:
                        batch_id = backend.next_id("batch")
                        batch = {
                            "id": batch_id,
                            "event_id": event_id,
                            "label": payload.get("label"),
                            "source_type": payload.get("source_type"),
                            "source_path_hint": payload.get("source_path_hint"),
                            "total_files": payload.get("total_files"),
                            "total_bytes": payload.get("total_bytes"),
                        }
                        backend.batches[batch_id] = batch
                        self._send_json(201, {"batch": batch})
                        return

                    if action == "init" and len(parts) == 4:
                        sha = str(payload["sha256_checksum"])
                        key = (event_id, sha)
                        if key in backend.completed_by_key:
                            existing_media = backend.completed_by_key[key]["media"]
                            self._send_json(
                                200,
                                {
                                    "upload_required": False,
                                    "duplicate": True,
                                    "resumed": False,
                                    "upload_id": None,
                                    "media_id": existing_media["id"],
                                    "received_chunks": [],
                                    "media": existing_media,
                                },
                            )
                            return

                        if key in backend.active_by_key:
                            upload_id = backend.active_by_key[key]
                            session = backend.uploads[upload_id]
                            received = sorted(session["chunks"].keys())
                            resp: dict[str, Any] = {
                                "upload_required": True,
                                "duplicate": False,
                                "resumed": True,
                                "upload_id": upload_id,
                                "media_id": session["media_id"],
                                "media": {"id": session["media_id"], "processing_status": "uploading"},
                            }
                            if not backend.omit_received_chunks_on_init:
                                resp["received_chunks"] = received
                            self._send_json(201, resp)
                            return

                        upload_id = backend.next_id("upl")
                        media_id = backend.next_id("med")
                        backend.uploads[upload_id] = {
                            "upload_id": upload_id,
                            "media_id": media_id,
                            "event_id": event_id,
                            "batch_id": payload.get("batch_id"),
                            "original_filename": payload["original_filename"],
                            "mime_type": payload["mime_type"],
                            "file_size_bytes": int(payload["file_size_bytes"]),
                            "sha256_checksum": sha,
                            "total_chunks": int(payload["total_chunks"]),
                            "chunk_size_bytes": int(payload["chunk_size_bytes"]),
                            "chunks": {},
                        }
                        backend.active_by_key[key] = upload_id
                        resp = {
                            "upload_required": True,
                            "duplicate": False,
                            "resumed": False,
                            "upload_id": upload_id,
                            "media_id": media_id,
                            "media": {"id": media_id, "processing_status": "created"},
                        }
                        if not backend.omit_received_chunks_on_init:
                            resp["received_chunks"] = []
                        self._send_json(201, resp)
                        return

                    if action == "complete" and len(parts) == 5:
                        upload_id = parts[4]
                        session = backend.uploads.get(upload_id)
                        if session is None or session["event_id"] != event_id:
                            self._send_error_json(404, "RESOURCE_NOT_FOUND", "Upload not found")
                            return

                        expected_chunks = session["total_chunks"]
                        if len(session["chunks"]) != expected_chunks:
                            self._send_error_json(
                                400,
                                "CHECKSUM_MISMATCH",
                                f"Missing chunks: got {len(session['chunks'])}/{expected_chunks}",
                            )
                            return

                        assembled = b"".join(
                            session["chunks"][i] for i in range(expected_chunks)
                        )
                        actual_sha = hashlib.sha256(assembled).hexdigest()
                        requested_sha = payload.get("sha256_checksum") or session["sha256_checksum"]
                        if (
                            actual_sha != session["sha256_checksum"]
                            or actual_sha != requested_sha
                            or len(assembled) != session["file_size_bytes"]
                        ):
                            self._send_error_json(
                                400,
                                "CHECKSUM_MISMATCH",
                                "Reassembled payload SHA-256 mismatch",
                            )
                            return

                        media_dto = {
                            "id": session["media_id"],
                            "event_id": event_id,
                            "batch_id": session["batch_id"],
                            "original_filename": session["original_filename"],
                            "mime_type": session["mime_type"],
                            "file_size_bytes": len(assembled),
                            "sha256_checksum": actual_sha,
                            "processing_status": "verified",
                        }
                        key = (event_id, actual_sha)
                        backend.completed_by_key[key] = {
                            "media": media_dto,
                            "bytes": assembled,
                        }
                        backend.active_by_key.pop(key, None)
                        self._send_json(200, {"media": media_dto})
                        return

                self._send_error_json(404, "RESOURCE_NOT_FOUND", "Unknown route")

        def do_PUT(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            raw_body = self._read_body()
            query_params = parse_qs(parsed.query)
            chunk_index = int(query_params["chunk_index"][0])

            with backend.lock:
                backend.request_log.append(
                    {
                        "method": "PUT",
                        "path": parsed.path,
                        "query": parsed.query,
                        "chunk_index": chunk_index,
                        "content_type": self.headers.get("Content-Type"),
                        "byte_len": len(raw_body),
                    }
                )

                authed_event_id = backend.auth_event_for_header(
                    self.headers.get("Authorization")
                )
                parts = [p for p in parsed.path.split("/") if p]
                if (
                    len(parts) == 5
                    and parts[0] == "api"
                    and parts[1] == "uploads"
                    and parts[3] == "chunk"
                ):
                    event_id = parts[2]
                    upload_id = parts[4]
                    if authed_event_id is None:
                        self._send_error_json(401, "UNAUTHORIZED", "Invalid token")
                        return
                    if authed_event_id != event_id:
                        self._send_error_json(403, "FORBIDDEN", "Wrong event scope")
                        return

                    session = backend.uploads.get(upload_id)
                    if session is None or session["event_id"] != event_id:
                        self._send_error_json(404, "RESOURCE_NOT_FOUND", "Upload not found")
                        return

                    fault = backend.chunk_faults.get(chunk_index)
                    if isinstance(fault, int):
                        self._send_error_json(fault, "INJECTED_FAILURE", "Simulated error")
                        return
                    if isinstance(fault, list) and fault:
                        status_code = fault.pop(0)
                        self._send_error_json(
                            status_code, "TRANSIENT_FAILURE", f"Simulated {status_code}"
                        )
                        return

                    session["chunks"][chunk_index] = raw_body
                    self._send_json(
                        200,
                        {
                            "upload_id": upload_id,
                            "media_id": session["media_id"],
                            "chunk_index": chunk_index,
                            "uploaded_chunks": len(session["chunks"]),
                            "total_chunks": session["total_chunks"],
                            "bytes_received": len(raw_body),
                        },
                    )
                    return

                self._send_error_json(404, "RESOURCE_NOT_FOUND", "Unknown route")

    return Handler


class CardWatcherTestCase(unittest.TestCase):
    """Integration and unit tests for card_watcher.py."""

    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tmpdir.name)
        self.watch_dir = self.root / "DCIM"
        self.watch_dir.mkdir(parents=True, exist_ok=True)
        self.state_db = self.root / "state" / "state.db"

        self.backend = MockSnapSphereBackend()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.backend))
        self.server_thread = threading.Thread(
            target=self.server.serve_forever,
            kwargs={"poll_interval": 0.05},
            daemon=True,
        )
        self.server_thread.start()
        host, port = self.server.server_address
        self.api_url = f"http://{host}:{port}"

        self.log_stream = io.StringIO()
        self.logger = logging.getLogger("snapsphere.watcher")
        self.logger.handlers.clear()
        handler = logging.StreamHandler(self.log_stream)
        handler.setFormatter(logging.Formatter("%(levelname)s %(message)s"))
        self.logger.addHandler(handler)
        self.logger.setLevel(logging.DEBUG)
        self.logger.propagate = False

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.server_thread.join(timeout=2.0)
        self.logger.handlers.clear()
        self.tmpdir.cleanup()

    def _run_cli(
        self,
        *,
        token: Optional[str] = "ss_inv_photographer_secret_7890",
        label: str = "Canon R5 Test",
        chunk_size: int = 1000,
        stable_wait: float = 0.05,
        retry_delay: float = 0.01,
        max_retries: int = 3,
        once: bool = True,
        watch_dir: Optional[Path] = None,
    ) -> int:
        argv = [
            "--api-url",
            self.api_url,
            "--watch-dir",
            str(watch_dir or self.watch_dir),
            "--label",
            label,
            "--chunk-size",
            str(chunk_size),
            "--state-db",
            str(self.state_db),
            "--stable-wait",
            str(stable_wait),
            "--retry-delay",
            str(retry_delay),
            "--max-retries",
            str(max_retries),
        ]
        if token is not None:
            argv.extend(["--token", token])
        if once:
            argv.append("--once")
        return card_watcher.main(argv)

    def test_token_env_fallback_and_never_logs_full_token(self) -> None:
        img = self.watch_dir / "100CANON" / "SHOT_01.JPG"
        img.parent.mkdir(parents=True, exist_ok=True)
        img.write_bytes(b"\xff\xd8\xff\xe0" + b"A" * 512)

        prev_env = os.environ.get(card_watcher.ENV_TOKEN_KEY)
        os.environ[card_watcher.ENV_TOKEN_KEY] = "ss_inv_photographer_secret_7890"
        try:
            exit_code = self._run_cli(token=None)
        finally:
            if prev_env is None:
                os.environ.pop(card_watcher.ENV_TOKEN_KEY, None)
            else:
                os.environ[card_watcher.ENV_TOKEN_KEY] = prev_env

        self.assertEqual(exit_code, 0)
        logs = self.log_stream.getvalue()
        self.assertIn("***7890", logs)
        self.assertNotIn("ss_inv_photographer_secret_7890", logs)
        self.assertNotIn("photographer_secret", logs)
        self.assertNotIn("jwt_scoped_event_alpha_secret", logs)

    def test_revoked_invite_aborts_immediately_without_retries(self) -> None:
        self.backend.tokens["ss_inv_photographer_secret_7890"]["revoked"] = True
        (self.watch_dir / "A.JPG").write_bytes(b"jpgdata123")

        exit_code = self._run_cli()
        self.assertEqual(exit_code, 2)
        verify_calls = [
            r for r in self.backend.request_log if r["path"] == "/api/photographer/verify-token"
        ]
        self.assertEqual(len(verify_calls), 1)

    def test_chunked_upload_sequence_and_exact_byte_fidelity(self) -> None:
        photo_bytes = b"\xff\xd8\xff\xe0" + os.urandom(2496)  # 2500 bytes -> 3 chunks
        png_bytes = b"\x89PNG\r\n\x1a\n" + os.urandom(992)  # 1000 bytes -> 1 chunk
        video_bytes = b"\x00\x00\x00\x18ftypmp42" + os.urandom(3188)  # 3200 bytes -> 4 chunks

        (self.watch_dir / "100CANON").mkdir(parents=True, exist_ok=True)
        (self.watch_dir / "101NIKON").mkdir(parents=True, exist_ok=True)
        (self.watch_dir / "100CANON" / "DSC_0001.JPG").write_bytes(photo_bytes)
        (self.watch_dir / "100CANON" / "logo.png").write_bytes(png_bytes)
        (self.watch_dir / "101NIKON" / "CLIP_01.MP4").write_bytes(video_bytes)

        # Ignored files: non-supported extension, macOS AppleDouble, empty file, hidden folder
        (self.watch_dir / "100CANON" / "RAW_FILE.CR3").write_bytes(b"rawbytes")
        (self.watch_dir / "100CANON" / "._DSC_0001.JPG").write_bytes(b"appledouble")
        (self.watch_dir / "100CANON" / "EMPTY.JPG").write_bytes(b"")
        (self.watch_dir / ".Trashes").mkdir(exist_ok=True)
        (self.watch_dir / ".Trashes" / "DELETED.JPG").write_bytes(b"trash")

        exit_code = self._run_cli(chunk_size=1000)
        self.assertEqual(exit_code, 0)

        # Verify request sequence: verify-token -> batch -> (init -> chunks -> complete) x3
        paths = [(r["method"], r["path"]) for r in self.backend.request_log]
        self.assertEqual(paths[0], ("POST", "/api/photographer/verify-token"))
        self.assertEqual(paths[1], ("POST", "/api/uploads/evt-alpha-001/batch"))

        batch_payload = self.backend.request_log[1]["payload"]
        self.assertEqual(batch_payload["source_type"], "folder_watcher")
        self.assertEqual(batch_payload["label"], "Canon R5 Test")
        self.assertEqual(batch_payload["total_files"], 3)
        self.assertEqual(batch_payload["total_bytes"], 2500 + 1000 + 3200)

        put_requests = [r for r in self.backend.request_log if r["method"] == "PUT"]
        self.assertEqual(len(put_requests), 3 + 1 + 4)
        for req in put_requests:
            self.assertEqual(req["content_type"], "application/octet-stream")

        # Verify bit-for-bit integrity on server
        for expected in (photo_bytes, png_bytes, video_bytes):
            sha = hashlib.sha256(expected).hexdigest()
            stored = self.backend.completed_by_key[("evt-alpha-001", sha)]
            self.assertEqual(stored["bytes"], expected)

        # Verify local SQLite state DB
        with card_watcher.StateStore(self.state_db) as store:
            photo_sha = hashlib.sha256(photo_bytes).hexdigest()
            rec = store.get_file_record("evt-alpha-001", photo_sha)
            self.assertIsNotNone(rec)
            assert rec is not None
            self.assertEqual(rec.status, "completed")
            self.assertEqual(rec.uploaded_chunks, [0, 1, 2])
            self.assertEqual(rec.total_chunks, 3)

    def test_stable_file_detection_waits_for_active_writer(self) -> None:
        target = self.watch_dir / "100CANON" / "GROWING.JPG"
        target.parent.mkdir(parents=True, exist_ok=True)

        chunk_a = b"\xff\xd8\xff\xe0" + b"1" * 700
        chunk_b = b"2" * 700
        chunk_c = b"3" * 700
        expected_bytes = chunk_a + chunk_b + chunk_c
        expected_sha = hashlib.sha256(expected_bytes).hexdigest()

        # Start writing the initial chunk before starting the watcher
        fh = target.open("wb")
        fh.write(chunk_a)
        fh.flush()

        def finish_copying() -> None:
            try:
                time.sleep(0.08)
                fh.write(chunk_b)
                fh.flush()
                time.sleep(0.08)
                fh.write(chunk_c)
                fh.flush()
            finally:
                fh.close()

        writer = threading.Thread(target=finish_copying, daemon=True)
        writer.start()

        exit_code = self._run_cli(chunk_size=1000, stable_wait=0.14)
        writer.join(timeout=2.0)

        self.assertEqual(exit_code, 0)
        self.assertIn(("evt-alpha-001", expected_sha), self.backend.completed_by_key)
        self.assertEqual(
            self.backend.completed_by_key[("evt-alpha-001", expected_sha)]["bytes"],
            expected_bytes,
        )

    def test_sha256_local_deduplication_and_event_scoping(self) -> None:
        payload = b"\xff\xd8\xff\xe0" + os.urandom(1500)
        sha = hashlib.sha256(payload).hexdigest()
        card1 = self.watch_dir / "CARD1" / "IMG_0001.JPG"
        card1.parent.mkdir(parents=True, exist_ok=True)
        card1.write_bytes(payload)

        # Run 1: uploads IMG_0001.JPG to evt-alpha-001
        self.assertEqual(self._run_cli(chunk_size=1000), 0)
        self.assertEqual(len(self.backend.batches), 1)

        # Add duplicate bytes under a different filename/card path
        card2_dup = self.watch_dir / "CARD2" / "COPY_IMG_0001.JPG"
        card2_dup.parent.mkdir(parents=True, exist_ok=True)
        card2_dup.write_bytes(payload)

        self.backend.request_log.clear()

        # Run 2 (same event): both original and renamed duplicate are skipped locally
        self.assertEqual(self._run_cli(chunk_size=1000), 0)
        upload_calls = [
            r for r in self.backend.request_log if "/api/uploads/" in r["path"]
        ]
        self.assertEqual(upload_calls, [])

        # Run 3 (different event): same file MUST upload to evt-beta-002
        self.backend.request_log.clear()
        self.assertEqual(
            self._run_cli(token="ss_inv_photographer_beta_4321", chunk_size=1000),
            0,
        )
        self.assertIn(("evt-beta-002", sha), self.backend.completed_by_key)

        # Run 4: server-side duplicate (pre-existing on server, unknown locally)
        server_dup_bytes = b"\x89PNG\r\n\x1a\n" + os.urandom(800)
        server_dup_sha = hashlib.sha256(server_dup_bytes).hexdigest()
        self.backend.completed_by_key[("evt-alpha-001", server_dup_sha)] = {
            "media": {"id": "med_preexisting", "processing_status": "ready"},
            "bytes": server_dup_bytes,
        }
        (self.watch_dir / "CARD2" / "ALREADY_ON_SERVER.PNG").write_bytes(server_dup_bytes)

        self.backend.request_log.clear()
        self.assertEqual(self._run_cli(chunk_size=1000), 0)
        put_calls = [r for r in self.backend.request_log if r["method"] == "PUT"]
        self.assertEqual(put_calls, [])

        with card_watcher.StateStore(self.state_db) as store:
            dup_rec = store.get_file_record("evt-alpha-001", server_dup_sha)
            self.assertIsNotNone(dup_rec)
            assert dup_rec is not None
            self.assertEqual(dup_rec.status, "duplicate")

    def test_transient_chunk_errors_retry_with_exponential_backoff(self) -> None:
        data = b"\xff\xd8\xff\xe0" + os.urandom(2400)  # 3 chunks at 1000 bytes
        sha = hashlib.sha256(data).hexdigest()
        (self.watch_dir / "RETRY.JPG").write_bytes(data)

        # Fail chunk 1 three times (503, 429, 500), then succeed on 4th attempt (3 retries)
        self.backend.chunk_faults[1] = [503, 429, 500]

        sleeps: list[float] = []
        config = card_watcher.WatcherConfig(
            api_url=self.api_url,
            token="ss_inv_photographer_secret_7890",
            watch_dir=self.watch_dir,
            label="Retry Test",
            once=True,
            chunk_size=1000,
            state_db=self.state_db,
            stable_wait=0.0,
            max_retries=3,
            retry_delay=0.25,
        )
        watcher = card_watcher.CardWatcher(
            config, logger=self.logger, sleep_fn=sleeps.append
        )
        try:
            summary = watcher.run()
        finally:
            watcher.close()

        self.assertEqual(summary.exit_code, 0)
        self.assertEqual(summary.stats.uploaded, 1)
        self.assertEqual(sleeps, [0.25, 0.5, 1.0])
        self.assertEqual(
            self.backend.completed_by_key[("evt-alpha-001", sha)]["bytes"],
            data,
        )

    def test_refresh_rejects_changed_event(self) -> None:
        token = "ss_inv_photographer_secret_7890"
        config = card_watcher.WatcherConfig(
            api_url=self.api_url, token=token, watch_dir=self.watch_dir,
            label="Refresh", state_db=self.state_db,
        )
        watcher = card_watcher.CardWatcher(config)
        try:
            watcher.authenticate()
            self.backend.tokens[token]["event_id"] = "evt-beta-002"
            with self.assertRaises(card_watcher.AuthError):
                watcher.authenticate()
        finally:
            watcher.close()

    def test_resume_after_interrupted_state(self) -> None:
        data = b"\xff\xd8\xff\xe0" + os.urandom(3496)  # 3500 bytes -> 4 chunks (0,1,2,3)
        sha = hashlib.sha256(data).hexdigest()
        (self.watch_dir / "BIG_SHOT.JPG").write_bytes(data)

        # Run 1: persistent 500 on chunk 2 interrupts upload after chunks 0 and 1 succeed
        self.backend.chunk_faults[2] = 500
        exit_code_1 = self._run_cli(chunk_size=1000, max_retries=1)
        self.assertEqual(exit_code_1, 1)

        with card_watcher.StateStore(self.state_db) as store:
            rec = store.get_file_record("evt-alpha-001", sha)
            self.assertIsNotNone(rec)
            assert rec is not None
            self.assertEqual(rec.status, "failed")
            self.assertFalse(rec.permanent_failure)
            self.assertEqual(rec.uploaded_chunks, [0, 1])
            self.assertIsNotNone(rec.upload_id)

        # Clear fault & logs, then Run 2 resumes from chunk 2
        self.backend.chunk_faults.clear()
        self.backend.request_log.clear()

        exit_code_2 = self._run_cli(chunk_size=1000, max_retries=3)
        self.assertEqual(exit_code_2, 0)

        put_indices = [
            r["chunk_index"]
            for r in self.backend.request_log
            if r["method"] == "PUT"
        ]
        # Chunks 0 and 1 MUST NOT be re-uploaded!
        self.assertEqual(put_indices, [2, 3])
        self.assertEqual(
            self.backend.completed_by_key[("evt-alpha-001", sha)]["bytes"],
            data,
        )

        with card_watcher.StateStore(self.state_db) as store:
            rec_done = store.get_file_record("evt-alpha-001", sha)
            self.assertIsNotNone(rec_done)
            assert rec_done is not None
            self.assertEqual(rec_done.status, "completed")
            self.assertEqual(rec_done.uploaded_chunks, [0, 1, 2, 3])

    def test_state_store_persistence_and_local_checkpoint_fallback(self) -> None:
        # Verify StateStore directly persists across close/reopen and supports
        # local checkpoint fallback if init omits received_chunks for same upload_id.
        data = b"\xff\xd8\xff\xe0" + os.urandom(2496)
        sha = hashlib.sha256(data).hexdigest()
        (self.watch_dir / "FALLBACK.JPG").write_bytes(data)

        self.backend.omit_received_chunks_on_init = True
        self.backend.chunk_faults[1] = 500
        self.assertEqual(self._run_cli(chunk_size=1000, max_retries=0), 1)

        # Re-open fresh StateStore to verify disk persistence
        with card_watcher.StateStore(self.state_db) as store:
            persisted = store.get_file_record("evt-alpha-001", sha)
            self.assertIsNotNone(persisted)
            assert persisted is not None
            self.assertEqual(persisted.uploaded_chunks, [0])

        self.backend.chunk_faults.clear()
        self.backend.request_log.clear()

        self.assertEqual(self._run_cli(chunk_size=1000, max_retries=1), 0)
        put_indices = [
            r["chunk_index"]
            for r in self.backend.request_log
            if r["method"] == "PUT"
        ]
        self.assertEqual(put_indices, [1, 2])

    def test_missing_watch_dir_once_fails_and_continuous_waits_for_card_mount(self) -> None:
        unmounted_card = self.root / "REMOVABLE_SD" / "DCIM"

        # --once with missing watch-dir fails cleanly
        self.assertEqual(self._run_cli(watch_dir=unmounted_card, once=True), 2)

        # Continuous mode waits cleanly until the SD card mounts, then uploads and stops
        events: list[dict[str, Any]] = []
        config = card_watcher.WatcherConfig(
            api_url=self.api_url,
            token="ss_inv_photographer_secret_7890",
            watch_dir=unmounted_card,
            label="Swappable Card",
            interval=0.05,
            once=False,
            chunk_size=1000,
            state_db=self.state_db,
            stable_wait=0.05,
            retry_delay=0.01,
        )

        watcher_holder: list[card_watcher.CardWatcher] = []

        def on_progress(evt: dict[str, Any]) -> None:
            events.append(evt)
            if evt["type"] == "file_completed" and watcher_holder:
                watcher_holder[0].stop()

        watcher = card_watcher.CardWatcher(
            config, logger=self.logger, progress_callback=on_progress
        )
        watcher_holder.append(watcher)

        def mount_card_soon() -> None:
            time.sleep(0.12)
            unmounted_card.mkdir(parents=True, exist_ok=True)
            (unmounted_card / "CARD_SHOT.JPG").write_bytes(b"\xff\xd8\xff\xe0" + b"X" * 800)

        mounter = threading.Thread(target=mount_card_soon, daemon=True)
        mounter.start()
        try:
            summary = watcher.run()
        finally:
            watcher.close()
            mounter.join(timeout=2.0)

        self.assertEqual(summary.exit_code, 0)
        self.assertEqual(summary.stats.uploaded, 1)
        self.assertTrue(any(e["type"] == "file_completed" for e in events))

    def test_schema_bounds_clamping_long_label_and_max_chunks(self) -> None:
        # 25 bytes with chunk_size=1 would exceed a 5-chunk limit; watcher auto-scales chunk_size.
        data = b"\xff\xd8\xff\xe0" + os.urandom(21)
        sha = hashlib.sha256(data).hexdigest()
        (self.watch_dir / "HUGE_SIM.JPG").write_bytes(data)

        long_label = "L" * 220
        with mock.patch.object(card_watcher, "MAX_CHUNKS_PER_UPLOAD", 5):
            exit_code = self._run_cli(label=long_label, chunk_size=1)
        self.assertEqual(exit_code, 0)

        batch = next(iter(self.backend.batches.values()))
        self.assertEqual(len(batch["label"]), card_watcher.MAX_BATCH_LABEL_LEN)

        init_req = next(
            r["payload"]
            for r in self.backend.request_log
            if r["path"] == "/api/uploads/evt-alpha-001/init"
        )
        self.assertLessEqual(init_req["total_chunks"], 5)
        self.assertEqual(init_req["chunk_size_bytes"], 5)
        self.assertEqual(
            self.backend.completed_by_key[("evt-alpha-001", sha)]["bytes"],
            data,
        )


if __name__ == "__main__":
    unittest.main()
