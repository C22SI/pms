from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import secrets
import sqlite3
import subprocess
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .calculator import build_result, parse_time
from .database import connect, dumps, init_db, loads
from .models import (
    ActualRevenueImportRowIn,
    AuthSession,
    CalculationResult,
    ChargeElement,
    ChargeElementIn,
    CodexHistoryTurn,
    CodexProcessOut,
    CodexRuntimeStatus,
    CodexSessionSummary,
    CodexTestIn,
    CodexTestOut,
    ConsolidationCostValue,
    ConsolidationImportResult,
    ConsolidationLink,
    ConsolidationLinkIn,
    CostItem,
    CostItemIn,
    Currency,
    CurrencyIn,
    FuelSurchargeRule,
    FuelSurchargeRuleIn,
    Order,
    OrderIn,
    Product,
    ProductIn,
    ProductRateCard,
    ProductRateCardIn,
    ProductRateCardImportIn,
    ProductRateCardLine,
    ProductRateCardLineIn,
    RateCard,
    RateCardIn,
    RateCardImportIn,
    RateCardLine,
    RateCardLineIn,
    LoginIn,
    OfflineCostImportRowIn,
    PasswordChangeIn,
    ProfileUpdateIn,
    RecalculateIn,
    ServiceSegment,
    ServiceSegmentIn,
    ServiceGroup,
    ServiceGroupIn,
    ServiceGroupMember,
    ServiceGroupMemberIn,
    ServiceInstance,
    ServiceInstanceIn,
    User,
    UserCreateIn,
    Zone,
    ZoneImportResult,
    ZoneIn,
    ZoneRange,
    ZoneRangeImportRow,
    ZoneRangeIn,
)

app = FastAPI(title="PMS Demo API")
logger = logging.getLogger(__name__)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def startup() -> None:
    init_db()
    ensure_default_admin()
    ensure_dimension_charge_elements()
    ensure_fuel_cost_item()


@app.middleware("http")
async def require_api_auth(request: Request, call_next):
    path = request.url.path
    public_paths = {"/api/health", "/api/auth/login"}
    if request.method == "OPTIONS" or not path.startswith("/api") or path in public_paths:
        return await call_next(request)

    token = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    if not token:
        return JSONResponse(status_code=401, content={"detail": "请先登录"})

    with connect() as conn:
        row = conn.execute(
            """
            SELECT users.* FROM sessions
            JOIN users ON users.id = sessions.user_id
            WHERE sessions.token = ? AND users.status = 'active'
            """,
            (token,),
        ).fetchone()
    if not row:
        return JSONResponse(status_code=401, content={"detail": "登录已失效，请重新登录"})

    if path.startswith("/api/ai/"):
        if os.getenv("PMS_ENABLE_CODEX") != "1":
            return JSONResponse(status_code=404, content={"detail": "Codex 助手未启用"})
        if row["role"] != "admin":
            return JSONResponse(status_code=403, content={"detail": "需要管理员权限"})

    request.state.user = row_to_user(row)
    return await call_next(request)


def current_user(request: Request) -> dict[str, Any]:
    user = getattr(request.state, "user", None)
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    return user


def require_admin(request: Request) -> dict[str, Any]:
    user = current_user(request)
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="只有管理员可以管理员工")
    return user


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid4().hex[:10]}"


def project_root() -> Path:
    return Path(__file__).resolve().parents[2]


def default_codex_home() -> Path:
    return project_root() / "codex-home"


def task_root(task_id: str, codex_home: Path | None = None) -> Path:
    home = codex_home or Path(os.getenv("PMS_CODEX_HOME", str(default_codex_home()))).resolve()
    return home / "tasks" / task_id


def sessions_root(codex_home: Path | None = None) -> Path:
    home = codex_home or Path(os.getenv("PMS_CODEX_HOME", str(default_codex_home()))).resolve()
    return home / "sessions"


def session_root(session_id: str, codex_home: Path | None = None) -> Path:
    return sessions_root(codex_home) / session_id


def session_upload_dir(session_id: str, codex_home: Path | None = None) -> Path:
    return session_root(session_id, codex_home) / "uploads"


def session_meta_path(session_id: str, codex_home: Path | None = None) -> Path:
    return session_root(session_id, codex_home) / "meta.json"


def session_history_path(session_id: str, codex_home: Path | None = None) -> Path:
    return session_root(session_id, codex_home) / "history.json"


def task_upload_dir(task_id: str, codex_home: Path | None = None) -> Path:
    return task_root(task_id, codex_home) / "uploads"


def task_output_dir(task_id: str, codex_home: Path | None = None) -> Path:
    return task_root(task_id, codex_home) / "output"


def read_codex_cli_path_from_config(codex_home: Path) -> str:
    config_path = codex_home / "config.toml"
    if not config_path.exists():
        return ""
    for line in config_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        stripped = line.strip()
        if not stripped.startswith("CODEX_CLI_PATH"):
            continue
        _, _, value = stripped.partition("=")
        return value.strip().strip("'\"")
    return ""


def codex_command(codex_home: Path) -> str:
    configured = os.getenv("CODEX_CLI_PATH", "").strip()
    if configured:
        return configured
    configured = read_codex_cli_path_from_config(codex_home).strip()
    if configured:
        return configured
    return "codex"


def codex_exec_mode() -> str:
    mode = os.getenv("PMS_CODEX_EXEC_MODE", "workspace-write").strip().lower()
    if mode in {"read-only", "workspace-write"}:
        return mode
    return "workspace-write"


def codex_exec_timeout_seconds() -> int:
    raw = os.getenv("PMS_CODEX_TIMEOUT_SECONDS", "").strip()
    if raw:
        try:
            value = int(raw)
            if value > 0:
                return value
        except ValueError:
            pass
    return 420


def inspect_codex_runtime(codex_home: Path | None = None) -> CodexRuntimeStatus:
    resolved_home = Path(os.getenv("PMS_CODEX_HOME", str(codex_home or default_codex_home()))).resolve()
    config_path = resolved_home / "config.toml"
    command = codex_command(resolved_home)
    executable = shutil.which(command) if command else None
    available = config_path.exists() and bool(executable)
    detail = ""
    if not config_path.exists():
        detail = f"Codex config missing: {config_path}"
    elif not executable:
        detail = f"Codex CLI not found: {command}"
    return CodexRuntimeStatus(
        available=available,
        detail=detail,
        codex_home=str(resolved_home),
        command=command,
    )


def list_generated_files(folder: Path) -> list[dict[str, Any]]:
    if not folder.exists():
        return []
    files: list[dict[str, Any]] = []
    for file in sorted(folder.rglob("*")):
        if not file.is_file():
            continue
        files.append(
            {
                "name": file.name,
                "relative_path": str(file.relative_to(folder)).replace("\\", "/"),
                "size": file.stat().st_size,
            }
        )
    return files


def now_iso() -> str:
    return datetime.utcnow().isoformat(timespec="seconds") + "Z"


def load_session_meta(session_id: str, codex_home: Path | None = None) -> dict[str, Any]:
    path = session_meta_path(session_id, codex_home)
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def save_session_meta(session_id: str, data: dict[str, Any], codex_home: Path | None = None) -> None:
    root = session_root(session_id, codex_home)
    root.mkdir(parents=True, exist_ok=True)
    path = session_meta_path(session_id, codex_home)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def load_session_history(session_id: str, codex_home: Path | None = None) -> list[dict[str, Any]]:
    path = session_history_path(session_id, codex_home)
    if not path.exists():
        return []
    return json.loads(path.read_text(encoding="utf-8"))


def save_session_history(session_id: str, items: list[dict[str, Any]], codex_home: Path | None = None) -> None:
    root = session_root(session_id, codex_home)
    root.mkdir(parents=True, exist_ok=True)
    path = session_history_path(session_id, codex_home)
    path.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")


def list_sessions(codex_home: Path | None = None, limit: int = 5) -> list[dict[str, Any]]:
    root = sessions_root(codex_home)
    if not root.exists():
        return []
    items: list[dict[str, Any]] = []
    for folder in root.iterdir():
        if not folder.is_dir():
            continue
        meta = load_session_meta(folder.name, codex_home)
        if not meta:
            continue
        items.append(meta)
    items.sort(key=lambda item: item.get("updated_at", ""), reverse=True)
    return items[:limit]


def ensure_session(session_id: str, instruction: str, codex_home: Path | None = None) -> dict[str, Any]:
    meta = load_session_meta(session_id, codex_home)
    if meta:
        return meta
    meta = {
        "session_id": session_id,
        "title": instruction.strip()[:40] or "New session",
        "updated_at": now_iso(),
        "file_count": 0,
    }
    save_session_meta(session_id, meta, codex_home)
    return meta


def build_session_context(session_id: str, codex_home: Path | None = None) -> str:
    history = load_session_history(session_id, codex_home)
    if not history:
        return ""
    recent = history[-10:]
    parts = ["\n\nConversation history:"]
    for item in recent:
        parts.append(f"- user: {item.get('instruction', '')}")
        parts.append(f"- assistant: {item.get('output_text', '')}")
    return "\n".join(parts)


def session_history_preview(session_id: str, codex_home: Path | None = None) -> list[dict[str, Any]]:
    history = load_session_history(session_id, codex_home)
    return history[-5:]


def run_codex_exec(instruction: str, model: str, task_id: str | None = None, codex_home: Path | None = None, session_id: str | None = None) -> dict[str, Any]:
    codex_home = Path(os.getenv("PMS_CODEX_HOME", str(default_codex_home()))).resolve()
    if not (codex_home / "config.toml").exists():
        raise HTTPException(status_code=400, detail=f"Codex config.toml not found: {codex_home / 'config.toml'}")

    prompt = (
        "You are the PMS configuration assistant. Analyze the request, use uploaded files when relevant, "
        "and write generated artifacts into the output directory when helpful. Do not modify the database or source code.\n\n"
        f"Output directory: {task_output_dir(task_id or 'adhoc', codex_home)}\n"
        f"User instruction: {instruction}"
    )
    if session_id:
        prompt += build_session_context(session_id, codex_home)
    if task_id:
        upload_dir = task_upload_dir(task_id, codex_home)
        uploaded = [f"codex-home/tasks/{task_id}/uploads/{item['relative_path']}" for item in list_generated_files(upload_dir)]
        if uploaded:
            prompt += "\n\nUploaded files:\n" + "\n".join(f"- {item}" for item in uploaded)
    output_dir = task_output_dir(task_id or uuid4().hex, codex_home)
    output_dir.mkdir(parents=True, exist_ok=True)
    output_file = output_dir / f"last-message-{uuid4().hex}.txt"
    cmd = [
        codex_command(codex_home),
        "exec",
        "--cd",
        str(project_root()),
        "--output-last-message",
        str(output_file),
    ]
    cmd.extend(["--sandbox", codex_exec_mode()])
    if model.strip():
        cmd.extend(["--model", model.strip()])
    cmd.append(prompt)

    env = os.environ.copy()
    env.pop("PMS_ADMIN_PASSWORD", None)
    env["CODEX_HOME"] = str(codex_home)
    try:
        completed = subprocess.run(
            cmd,
            cwd=str(project_root()),
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=codex_exec_timeout_seconds(),
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail="Codex CLI not found. Set CODEX_CLI_PATH or add codex to PATH") from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(
            status_code=504,
            detail=f"Codex CLI timed out after {codex_exec_timeout_seconds()}s",
        ) from exc

    output = output_file.read_text(encoding="utf-8", errors="replace").strip() if output_file.exists() else ""
    error_output = (completed.stderr or "").strip()
    if completed.returncode != 0:
        detail = error_output or output or f"Codex CLI exited with code {completed.returncode}"
        raise HTTPException(status_code=502, detail=detail)

    return {
        "output_text": output,
        "raw_id": None,
    }


def hash_password(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    iterations = 120_000
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations).hex()
    return f"pbkdf2_sha256${iterations}${salt}${digest}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, iterations_text, salt, digest = stored_hash.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        iterations = int(iterations_text)
    except ValueError:
        return False
    candidate = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations).hex()
    return hmac.compare_digest(candidate, digest)


def row_dict(row) -> dict[str, Any]:
    return dict(row)


def row_to_user(row) -> dict[str, Any]:
    item = dict(row)
    item.pop("password_hash", None)
    return item


def row_to_bool(item: dict[str, Any], key: str) -> dict[str, Any]:
    item[key] = bool(item[key])
    return item


def normalize_optional_time(value: str) -> str:
    value = (value or "").strip()
    return parse_time(value) if value else ""


def replace_named_rate_card(
    conn: sqlite3.Connection,
    card_table: str,
    line_table: str,
    line_fk: str,
    card_prefix: str,
    line_prefix: str,
    header: dict[str, Any],
    lines: list[Any],
) -> dict[str, Any]:
    created_lines: list[dict[str, Any]] = []
    existing_cards = conn.execute(
        f"""
        SELECT id
        FROM {card_table}
        WHERE name = ?
        ORDER BY datetime(created_at) DESC, rowid DESC
        """,
        (header["name"],),
    ).fetchall()
    card_id = existing_cards[0]["id"] if existing_cards else new_id(card_prefix)
    duplicate_ids = [row["id"] for row in existing_cards[1:]]
    card = {"id": card_id, **header}
    if existing_cards:
        conn.execute(
            f"""
            UPDATE {card_table}
            SET effective_start = :effective_start,
                effective_end = :effective_end,
                status = :status,
                notes = :notes,
                name = :name,
                {('service_instance_id' if card_table == 'rate_cards' else 'product_id')} = :{('service_instance_id' if card_table == 'rate_cards' else 'product_id')}
            WHERE id = :id
            """,
            card,
        )
    else:
        owner_field = "service_instance_id" if card_table == "rate_cards" else "product_id"
        conn.execute(
            f"""
            INSERT INTO {card_table} (id, name, {owner_field}, effective_start, effective_end, status, notes)
            VALUES (:id, :name, :{owner_field}, :effective_start, :effective_end, :status, :notes)
            """,
            card,
        )
    conn.execute(f"DELETE FROM {line_table} WHERE {line_fk} = ?", (card_id,))
    if duplicate_ids:
        placeholders = ",".join("?" for _ in duplicate_ids)
        conn.execute(f"DELETE FROM {line_table} WHERE {line_fk} IN ({placeholders})", duplicate_ids)
        conn.execute(f"DELETE FROM {card_table} WHERE id IN ({placeholders})", duplicate_ids)
    for payload_line in lines:
        item = normalize_rate_line_item(payload_line)
        line = {"id": new_id(line_prefix), **item, line_fk: card_id}
        if line_table == "rate_card_lines":
            conn.execute(
                """
                INSERT INTO rate_card_lines
                (id, rate_card_id, cost_item_id, origin_zone_id, destination_zone_id,
                 sla, charge_element_id, allocation_charge_element_id, currency_code, billing_method, condition_expression,
                 fuel_surcharge_enabled, price, element_start, element_end, step, notes)
                VALUES
                (:id, :rate_card_id, :cost_item_id, :origin_zone_id, :destination_zone_id,
                 :sla, :charge_element_id, :allocation_charge_element_id, :currency_code, :billing_method, :condition_expression,
                 :fuel_surcharge_enabled, :price, :element_start, :element_end, :step, :notes)
                """,
                line,
            )
        else:
            conn.execute(
                """
                INSERT INTO product_rate_card_lines
                (id, product_rate_card_id, cost_item_id, origin_zone_id, destination_zone_id,
                 sla, service_instance_id, charge_element_id, allocation_charge_element_id, currency_code, billing_method,
                 condition_expression, fuel_surcharge_enabled, price, element_start, element_end, step, notes)
                VALUES
                (:id, :product_rate_card_id, :cost_item_id, :origin_zone_id, :destination_zone_id,
                 :sla, :service_instance_id, :charge_element_id, :allocation_charge_element_id, :currency_code, :billing_method,
                 :condition_expression, :fuel_surcharge_enabled, :price, :element_start, :element_end, :step, :notes)
                """,
                line,
            )
        created_lines.append(row_to_bool(line, "fuel_surcharge_enabled"))
    return {"card": card, "lines": created_lines}


def row_to_product(row) -> dict[str, Any]:
    item = dict(row)
    item["service_instance_ids"] = loads(item["service_instance_ids"], [])
    item["nodes"] = loads(item.get("nodes"), [])
    item["pricing_rule_config"] = loads(item["pricing_rule_config"], {})
    item["use_billing_weight"] = bool(item.get("use_billing_weight"))
    return item


def row_to_order(row) -> dict[str, Any]:
    item = dict(row)
    item["charge_values"] = loads(item["charge_values"], {})
    return item


def calculation_context(conn) -> dict[str, Any]:
    services = [row_dict(row) for row in conn.execute("SELECT * FROM service_instances").fetchall()]
    consolidation_links = [row_dict(row) for row in conn.execute("SELECT * FROM consolidation_links").fetchall()]
    consolidation_charge_values = [
        {
            "service_instance_id": row["service_instance_id"],
            "reference_no": "",
            "consolidation_no": row["consolidation_no"],
            "consolidation_cost_item_id": row["cost_item_id"],
            "consolidation_charge_value": row["charge_value"],
        }
        for row in conn.execute("SELECT * FROM consolidation_cost_values").fetchall()
    ]
    return {
        "services": services,
        "zones": [row_dict(row) for row in conn.execute("SELECT * FROM zones").fetchall()],
        "zone_ranges": [row_dict(row) for row in conn.execute("SELECT * FROM zone_ranges").fetchall()],
        "rate_cards": [row_dict(row) for row in conn.execute("SELECT * FROM rate_cards").fetchall()],
        "rate_card_lines": [row_dict(row) for row in conn.execute("SELECT * FROM rate_card_lines").fetchall()],
        "product_rate_cards": [row_dict(row) for row in conn.execute("SELECT * FROM product_rate_cards").fetchall()],
        "product_rate_card_lines": [row_dict(row) for row in conn.execute("SELECT * FROM product_rate_card_lines").fetchall()],
        "fuel_surcharge_rules": [row_dict(row) for row in conn.execute("SELECT * FROM fuel_surcharge_rules").fetchall()],
        "cost_items": {row["id"]: row_dict(row) for row in conn.execute("SELECT * FROM cost_items").fetchall()},
        "charge_elements": {row["id"]: row_dict(row) for row in conn.execute("SELECT * FROM charge_elements").fetchall()},
        "currencies": {row["code"]: row_dict(row) for row in conn.execute("SELECT * FROM currencies").fetchall()},
        "service_groups": {row["id"]: row_dict(row) for row in conn.execute("SELECT * FROM service_groups").fetchall()},
        "service_group_members": [row_dict(row) for row in conn.execute("SELECT * FROM service_group_members").fetchall()],
        "service_group_daily_usage": [row_dict(row) for row in conn.execute("SELECT * FROM service_group_daily_usage").fetchall()],
        "orders": [row_to_order(row) for row in conn.execute("SELECT * FROM orders").fetchall()],
        "consolidation_links": consolidation_links + consolidation_charge_values,
        "offline_costs": [row_dict(row) for row in conn.execute("SELECT * FROM offline_costs").fetchall()],
        "actual_revenue_rules": [row_dict(row) for row in conn.execute("SELECT * FROM actual_revenue_rules").fetchall()],
    }


def calculate_with_context(order: dict[str, Any], product: dict[str, Any], context: dict[str, Any]) -> dict[str, Any]:
    return build_result(
        order,
        product,
        context["services"],
        context["zones"],
        context["zone_ranges"],
        context["rate_cards"],
        context["rate_card_lines"],
        context["cost_items"],
        context["charge_elements"],
        context["currencies"],
        context["service_groups"],
        context["service_group_members"],
        context["product_rate_cards"],
        context["product_rate_card_lines"],
        context["fuel_surcharge_rules"],
        context["service_group_daily_usage"],
        context["orders"],
        context["consolidation_links"],
        context["offline_costs"],
        context["actual_revenue_rules"],
    )


def normalize_rate_line_item(payload: RateCardLineIn | ProductRateCardLineIn) -> dict[str, Any]:
    item = payload.model_dump()
    item["condition_expression"] = item.get("condition_expression", "").strip()
    item["allocation_charge_element_id"] = item.get("allocation_charge_element_id", "").strip()
    if item.get("billing_method") == "allocated":
        item["billing_method"] = "allocated_fixed"
    has_condition = bool(item["condition_expression"])
    is_conditional = item["billing_method"] == "conditional_fixed"
    if has_condition and not is_conditional:
        raise HTTPException(status_code=400, detail="填写条件表达式时，计费方式必须选择条件计费")
    if is_conditional and not has_condition:
        raise HTTPException(status_code=400, detail="条件计费必须填写条件表达式")
    if "service_instance_id" in item:
        item["service_instance_id"] = item.get("service_instance_id", "").strip()
        if str(item["billing_method"]).startswith("allocated_") and not item["service_instance_id"]:
            raise HTTPException(status_code=400, detail="产品价卡使用均摊计费时必须选择均摊单元")
    item["fuel_surcharge_enabled"] = int(item["fuel_surcharge_enabled"])
    return item


def validate_consolidation_link_rows(rows: list[dict[str, Any]]) -> None:
    if not rows:
        raise HTTPException(status_code=400, detail="请至少导入一条合单映射")
    per_service_reference: dict[tuple[str, str], str] = {}
    consolidation_service: dict[str, str] = {}
    consolidation_charge_values: dict[tuple[str, str, str], float] = {}
    with connect() as conn:
        existing_rows = [row_dict(row) for row in conn.execute("SELECT * FROM consolidation_links").fetchall()]
        valid_service_ids = {str(row["id"]) for row in conn.execute("SELECT id FROM service_instances").fetchall()}
        valid_cost_item_ids = {str(row["id"]) for row in conn.execute("SELECT id FROM cost_items").fetchall()}
        existing_charge_values = [row_dict(row) for row in conn.execute("SELECT * FROM consolidation_cost_values").fetchall()]
    for row in existing_rows:
        service_id = str(row["service_instance_id"]).strip()
        reference_no = str(row["reference_no"]).strip()
        consolidation_no = str(row["consolidation_no"]).strip()
        if service_id and reference_no and consolidation_no:
            per_service_reference[(service_id, reference_no)] = consolidation_no
            consolidation_service.setdefault(consolidation_no, service_id)
    for row in existing_charge_values:
        consolidation_service.setdefault(str(row["consolidation_no"]), str(row["service_instance_id"]))
        consolidation_charge_values[(row["service_instance_id"], row["consolidation_no"], row["cost_item_id"])] = float(row["charge_value"])
    for row_index, row in enumerate(rows, start=2):
        service_id = row["service_instance_id"].strip()
        reference_no = row["reference_no"].strip()
        consolidation_no = row["consolidation_no"].strip()
        cost_item_id = row.get("consolidation_cost_item_id", "").strip()
        charge_value = row.get("consolidation_charge_value")
        if not service_id or not consolidation_no:
            raise HTTPException(status_code=400, detail=f"第 {row_index} 行：服务单元和合单号不能为空")
        if not reference_no and not cost_item_id:
            raise HTTPException(status_code=400, detail=f"第 {row_index} 行：合单号 {consolidation_no} 的分单号和费用项不能同时为空")
        if charge_value is not None and not cost_item_id:
            raise HTTPException(status_code=400, detail=f"第 {row_index} 行：填写合单计费要素值时必须填写费用项")
        if service_id not in valid_service_ids:
            raise HTTPException(status_code=400, detail=f"第 {row_index} 行：服务单元不存在：{service_id}")
        if cost_item_id and cost_item_id not in valid_cost_item_ids:
            raise HTTPException(status_code=400, detail=f"第 {row_index} 行：费用项不存在：{cost_item_id}")
        if reference_no:
            key = (service_id, reference_no)
            existing_consolidation = per_service_reference.get(key)
            if existing_consolidation and existing_consolidation != consolidation_no:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：同一服务单元下分单号 {reference_no} 不能对应多个合单号")
            per_service_reference[key] = consolidation_no
        mapped_service = consolidation_service.get(consolidation_no)
        if mapped_service and mapped_service != service_id:
            raise HTTPException(status_code=400, detail=f"第 {row_index} 行：合单号 {consolidation_no} 不能同时对应多个服务单元")
        consolidation_service[consolidation_no] = service_id
        if cost_item_id and charge_value is not None:
            charge_value = float(charge_value)
            group_key = (service_id, consolidation_no, cost_item_id)
            existing_value = consolidation_charge_values.get(group_key)
            if existing_value is not None and abs(existing_value - charge_value) > 0.000001:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：合单号 {consolidation_no} 的同一费用项存在不同合单计费要素值")
            consolidation_charge_values[group_key] = charge_value


def insert_calculation_result(conn, result_id: str, order_id: str, product_id: str, calculation: dict[str, Any]) -> None:
    conn.execute("DELETE FROM calculation_results WHERE order_id = ?", (order_id,))
    conn.execute(
        """
        INSERT INTO calculation_results
        (id, order_id, product_id, segment_costs, revenue_segments, total_cost, revenue, profit, margin_rate)
        VALUES (:id, :order_id, :product_id, :segment_costs, :revenue_segments, :total_cost, :revenue, :profit, :margin_rate)
        """,
        {
            "id": result_id,
            "order_id": order_id,
            "product_id": product_id,
            "segment_costs": dumps(calculation["segment_costs"]),
            "revenue_segments": dumps(calculation.get("revenue_segments", [])),
            "total_cost": calculation["total_cost"],
            "revenue": calculation["revenue"],
            "profit": calculation["profit"],
            "margin_rate": calculation["margin_rate"],
        },
    )


def apply_capacity_allocations(conn, allocations: list[dict[str, Any]]) -> None:
    for allocation in allocations:
        conn.execute(
            """
            INSERT INTO service_group_daily_usage
            (id, service_group_id, service_group_member_id, usage_date, used_weight, updated_at)
            VALUES (:id, :service_group_id, :service_group_member_id, :usage_date, :used_weight, CURRENT_TIMESTAMP)
            ON CONFLICT(service_group_id, service_group_member_id, usage_date)
            DO UPDATE SET used_weight = used_weight + excluded.used_weight, updated_at = CURRENT_TIMESTAMP
            """,
            {"id": new_id("sgu"), **allocation},
        )


def merge_capacity_allocations(context: dict[str, Any], allocations: list[dict[str, Any]]) -> None:
    usage_rows = context.setdefault("service_group_daily_usage", [])
    for allocation in allocations:
        for row in usage_rows:
            if (
                row["service_group_id"] == allocation["service_group_id"]
                and row["service_group_member_id"] == allocation["service_group_member_id"]
                and row["usage_date"] == allocation["usage_date"]
            ):
                row["used_weight"] = float(row.get("used_weight") or 0) + float(allocation.get("used_weight") or 0)
                break
        else:
            usage_rows.append({**allocation})


def table_list(table: str, order_by: str = "created_at DESC") -> list[dict[str, Any]]:
    with connect() as conn:
        return [row_dict(row) for row in conn.execute(f"SELECT * FROM {table} ORDER BY {order_by}").fetchall()]


def insert_row(table: str, item: dict[str, Any], prefix: str) -> dict[str, Any]:
    item = {"id": new_id(prefix), **item}
    columns = list(item.keys())
    values = ", ".join(f":{column}" for column in columns)
    with connect() as conn:
        conn.execute(f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({values})", item)
    return item


def update_row(table: str, item_id: str, item: dict[str, Any]) -> dict[str, Any]:
    assignments = ", ".join(f"{column}=:{column}" for column in item.keys())
    with connect() as conn:
        result = conn.execute(f"UPDATE {table} SET {assignments} WHERE id=:id", {"id": item_id, **item})
        if result.rowcount == 0:
            raise HTTPException(status_code=404, detail="Record not found")
    return {"id": item_id, **item}


def delete_row(table: str, item_id: str) -> dict[str, str]:
    try:
        with connect() as conn:
            conn.execute(f"DELETE FROM {table} WHERE id = ?", (item_id,))
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="该数据已被价卡明细或其他业务数据引用，不能直接删除") from exc
    return {"status": "deleted"}


def ensure_default_admin() -> None:
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if conn.execute("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").fetchone():
            return

        username = os.getenv("PMS_ADMIN_USERNAME", "admin").strip()
        password = os.getenv("PMS_ADMIN_PASSWORD", "")
        if not username or not password.strip() or len(password) < 12:
            raise RuntimeError(
                "First startup requires a non-empty admin username and PMS_ADMIN_PASSWORD "
                "with at least 12 characters."
            )

        conn.execute(
            """
            INSERT INTO users (id, username, display_name, role, password_hash)
            VALUES (?, ?, ?, ?, ?)
            """,
            (new_id("user"), username, username, "admin", hash_password(password)),
        )


def ensure_dimension_charge_elements() -> None:
    defaults = [
        ("ce-length-a", "a", "长"),
        ("ce-width-b", "b", "宽"),
        ("ce-height-c", "c", "高"),
    ]
    with connect() as conn:
        existing_codes = {row["code"] for row in conn.execute("SELECT code FROM charge_elements").fetchall()}
        for item_id, code, name in defaults:
            if code in existing_codes:
                continue
            conn.execute(
                """
                INSERT INTO charge_elements (id, code, name, show_on_order)
                VALUES (?, ?, ?, 1)
                """,
                (item_id, code, name),
            )


def ensure_fuel_cost_item() -> None:
    with connect() as conn:
        existing = conn.execute("SELECT id FROM cost_items WHERE name = ?", ("燃油费",)).fetchone()
        if existing:
            return
        conn.execute(
            """
            INSERT INTO cost_items (id, name, category, status, notes)
            VALUES (?, ?, ?, 'active', ?)
            """,
            ("ci-fuel-surcharge", "燃油费", "附加费", "系统自动创建，用于汇总燃油附加费"),
        )


@app.post("/api/auth/login", response_model=AuthSession)
def login(payload: LoginIn) -> dict[str, Any]:
    username = payload.username.strip()
    with connect() as conn:
        user = conn.execute("SELECT * FROM users WHERE username = ? AND status = 'active'", (username,)).fetchone()
        if not user or not verify_password(payload.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="用户名或密码错误")
        token = secrets.token_urlsafe(32)
        conn.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (token, user["id"]))
        return {"token": token, "user": row_to_user(user)}


@app.get("/api/auth/me", response_model=User)
def me(request: Request) -> dict[str, Any]:
    return current_user(request)


@app.put("/api/auth/profile", response_model=User)
def update_profile(payload: ProfileUpdateIn, request: Request) -> dict[str, Any]:
    user = current_user(request)
    display_name = payload.display_name.strip() or user["username"]
    with connect() as conn:
        conn.execute("UPDATE users SET display_name = ? WHERE id = ?", (display_name, user["id"]))
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
    return row_to_user(row)


@app.post("/api/auth/logout")
def logout(request: Request) -> dict[str, str]:
    token = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    with connect() as conn:
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
    return {"status": "logged_out"}


@app.post("/api/auth/change-password")
def change_password(payload: PasswordChangeIn, request: Request) -> dict[str, str]:
    if len(payload.new_password) < 6:
        raise HTTPException(status_code=400, detail="新密码至少需要6位")
    user = current_user(request)
    with connect() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        if not row or not verify_password(payload.old_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="旧密码不正确")
        conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(payload.new_password), user["id"]))
        conn.execute("DELETE FROM sessions WHERE user_id = ? AND token != ?", (user["id"], request.headers.get("authorization", "").removeprefix("Bearer ").strip()))
    return {"status": "password_changed"}


@app.get("/api/users", response_model=list[User])
def list_users(request: Request) -> list[dict[str, Any]]:
    require_admin(request)
    with connect() as conn:
        return [row_to_user(row) for row in conn.execute("SELECT * FROM users ORDER BY created_at DESC").fetchall()]


@app.post("/api/users", response_model=User)
def create_user(payload: UserCreateIn, request: Request) -> dict[str, Any]:
    require_admin(request)
    username = payload.username.strip()
    if not username:
        raise HTTPException(status_code=400, detail="用户名不能为空")
    if len(payload.initial_password) < 6:
        raise HTTPException(status_code=400, detail="初始密码至少需要6位")
    item = {
        "id": new_id("usr"),
        "username": username,
        "display_name": payload.display_name.strip() or username,
        "role": payload.role,
        "password_hash": hash_password(payload.initial_password),
    }
    try:
        with connect() as conn:
            conn.execute(
                """
                INSERT INTO users (id, username, display_name, role, password_hash)
                VALUES (:id, :username, :display_name, :role, :password_hash)
                """,
                item,
            )
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="用户名已存在") from exc
    item.pop("password_hash")
    item["status"] = "active"
    return item


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/ai/codex/status", response_model=CodexRuntimeStatus)
def codex_status() -> CodexRuntimeStatus:
    return inspect_codex_runtime()


@app.get("/api/ai/codex/sessions", response_model=list[CodexSessionSummary])
def codex_sessions() -> list[CodexSessionSummary]:
    return [CodexSessionSummary(**item) for item in list_sessions()]


@app.get("/api/ai/codex/sessions/{session_id}/history", response_model=list[CodexHistoryTurn])
def codex_session_history(session_id: str) -> list[CodexHistoryTurn]:
    return [CodexHistoryTurn(**item) for item in session_history_preview(session_id)]


@app.post("/api/ai/codex/sessions", response_model=CodexSessionSummary)
def codex_create_session(payload: CodexTestIn) -> CodexSessionSummary:
    session_id = uuid4().hex
    meta = ensure_session(session_id, payload.instruction or "New session")
    return CodexSessionSummary(**meta)


@app.post("/api/ai/codex/upload")
async def codex_upload(files: list[UploadFile] = File(...), session_id: str = Form("")) -> dict[str, Any]:
    codex_home = Path(os.getenv("PMS_CODEX_HOME", str(default_codex_home()))).resolve()
    if not (codex_home / "config.toml").exists():
        raise HTTPException(status_code=400, detail=f"Codex config.toml not found: {codex_home / 'config.toml'}")
    session_id = session_id.strip() or uuid4().hex
    ensure_session(session_id, "New session", codex_home)
    task_id = uuid4().hex
    upload_dir = task_upload_dir(task_id, codex_home)
    upload_dir.mkdir(parents=True, exist_ok=True)
    session_dir = session_upload_dir(session_id, codex_home)
    session_dir.mkdir(parents=True, exist_ok=True)
    uploaded: list[dict[str, Any]] = []
    for file in files:
        content = await file.read()
        (upload_dir / file.filename).write_bytes(content)
        (session_dir / file.filename).write_bytes(content)
        uploaded.append({"file": file.filename, "size": len(content)})
    meta = ensure_session(session_id, files[0].filename if files else "New session", codex_home)
    meta["file_count"] = len(list_generated_files(session_dir))
    meta["updated_at"] = now_iso()
    save_session_meta(session_id, meta, codex_home)
    return {"session_id": session_id, "task_id": task_id, "files": uploaded}


@app.post("/api/ai/codex/process", response_model=CodexProcessOut)
def codex_process(payload: CodexTestIn) -> CodexProcessOut:
    instruction = payload.instruction.strip()
    if not instruction:
        raise HTTPException(status_code=400, detail="instruction is required")
    codex_home = Path(os.getenv("PMS_CODEX_HOME", str(default_codex_home()))).resolve()
    session_id = payload.session_id.strip() or uuid4().hex
    meta = ensure_session(session_id, instruction, codex_home)
    task_id = payload.task_id.strip() or uuid4().hex
    task_dir = task_upload_dir(task_id, codex_home)
    task_dir.mkdir(parents=True, exist_ok=True)
    session_uploads = session_upload_dir(session_id, codex_home)
    if session_uploads.exists():
        for file in session_uploads.iterdir():
            if file.is_file():
                (task_dir / file.name).write_bytes(file.read_bytes())
    raw = run_codex_exec(instruction, payload.model, task_id=task_id, session_id=session_id)
    output_dir = task_output_dir(task_id)
    files = [
        {
            **item,
            "download_url": f"/api/ai/codex/files/{task_id}/{item['relative_path']}",
        }
        for item in list_generated_files(output_dir)
    ]
    history = load_session_history(session_id, codex_home)
    history.append({"instruction": instruction, "output_text": str(raw.get("output_text") or ""), "task_id": task_id, "created_at": now_iso()})
    save_session_history(session_id, history, codex_home)
    meta["updated_at"] = now_iso()
    meta["file_count"] = len(list_generated_files(session_upload_dir(session_id, codex_home)))
    if len(history) == 1 and instruction:
        meta["title"] = instruction[:40]
    save_session_meta(session_id, meta, codex_home)
    return CodexProcessOut(
        task_id=task_id,
        session_id=session_id,
        model=payload.model,
        output_text=str(raw.get("output_text") or ""),
        raw_id=raw.get("raw_id"),
        files=files,
    )


@app.get("/api/ai/codex/files/{task_id}/{relative_path:path}")
def codex_download_file(task_id: str, relative_path: str):
    output_dir = task_output_dir(task_id).resolve()
    file_path = (output_dir / relative_path).resolve()
    if output_dir not in file_path.parents and file_path != output_dir:
        raise HTTPException(status_code=400, detail="invalid file path")
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="file not found")
    return FileResponse(path=file_path, filename=file_path.name)


@app.post("/api/ai/codex-test", response_model=CodexTestOut)
def codex_test(payload: CodexTestIn) -> CodexTestOut:
    instruction = payload.instruction.strip()
    if not instruction:
        raise HTTPException(status_code=400, detail="instruction is required")
    raw = run_codex_exec(instruction, payload.model)
    return CodexTestOut(
        model=payload.model,
        output_text=str(raw.get("output_text") or ""),
        raw_id=raw.get("raw_id"),
    )


@app.get("/api/cost-items", response_model=list[CostItem])
def list_cost_items() -> list[dict[str, Any]]:
    return table_list("cost_items", "name ASC")


@app.post("/api/cost-items", response_model=CostItem)
def create_cost_item(payload: CostItemIn) -> dict[str, Any]:
    return insert_row("cost_items", payload.model_dump(), "ci")


@app.put("/api/cost-items/{item_id}", response_model=CostItem)
def update_cost_item(item_id: str, payload: CostItemIn) -> dict[str, Any]:
    return update_row("cost_items", item_id, payload.model_dump())


@app.delete("/api/cost-items/{item_id}")
def delete_cost_item(item_id: str) -> dict[str, str]:
    return delete_row("cost_items", item_id)


@app.get("/api/zones", response_model=list[Zone])
def list_zones() -> list[dict[str, Any]]:
    return table_list("zones", "country ASC, name ASC")


@app.post("/api/zones", response_model=Zone)
def create_zone(payload: ZoneIn) -> dict[str, Any]:
    return insert_row("zones", payload.model_dump(), "zone")


@app.put("/api/zones/{zone_id}", response_model=Zone)
def update_zone(zone_id: str, payload: ZoneIn) -> dict[str, Any]:
    return update_row("zones", zone_id, payload.model_dump())


@app.delete("/api/zones/{zone_id}")
def delete_zone(zone_id: str) -> dict[str, str]:
    return delete_row("zones", zone_id)


@app.get("/api/zone-ranges", response_model=list[ZoneRange])
def list_zone_ranges() -> list[dict[str, Any]]:
    return table_list("zone_ranges", "zone_id ASC, postcode_start ASC")


@app.post("/api/zone-ranges/bulk", response_model=list[ZoneRange])
def bulk_upsert_zone_ranges(payload: list[ZoneRangeIn]) -> list[dict[str, Any]]:
    if not payload:
        raise HTTPException(status_code=400, detail="请至少导入一条分区邮编组")
    rows = [
        {
            "zone_id": item.zone_id.strip(),
            "postcode_start": item.postcode_start.strip(),
            "postcode_end": item.postcode_end.strip(),
            "notes": item.notes.strip(),
        }
        for item in payload
    ]
    with connect() as conn:
        valid_zone_ids = {str(row["id"]) for row in conn.execute("SELECT id FROM zones").fetchall()}
        saved: list[dict[str, Any]] = []
        for row in rows:
            if not row["zone_id"]:
                raise HTTPException(status_code=400, detail="分区邮编组必须关联分区")
            if row["zone_id"] not in valid_zone_ids:
                raise HTTPException(status_code=400, detail=f"分区不存在：{row['zone_id']}")
            existing = conn.execute(
                """
                SELECT id FROM zone_ranges
                WHERE zone_id = ? AND postcode_start = ? AND postcode_end = ?
                """,
                (row["zone_id"], row["postcode_start"], row["postcode_end"]),
            ).fetchone()
            if existing:
                conn.execute(
                    """
                    UPDATE zone_ranges
                    SET notes = ?
                    WHERE id = ?
                    """,
                    (row["notes"], existing["id"]),
                )
                saved.append({"id": existing["id"], **row})
            else:
                item = {"id": new_id("zr"), **row}
                conn.execute(
                    """
                    INSERT INTO zone_ranges (id, zone_id, postcode_start, postcode_end, notes)
                    VALUES (:id, :zone_id, :postcode_start, :postcode_end, :notes)
                    """,
                    item,
                )
                saved.append(item)
    return saved


@app.post("/api/zones/import", response_model=ZoneImportResult)
def import_zones_and_ranges(payload: list[ZoneRangeImportRow]) -> dict[str, Any]:
    if not payload:
        raise HTTPException(status_code=400, detail="请至少导入一条分区邮编数据")

    normalized_rows: list[dict[str, str]] = []
    for item in payload:
        zone_name = item.zone_name.strip()
        if not zone_name:
            raise HTTPException(status_code=400, detail="分区不能为空")
        normalized_rows.append(
            {
                "zone_name": zone_name,
                "country": item.country.strip() or "US",
                "zone_type": item.zone_type.strip() or "postcode",
                "postcode_start": item.postcode_start.strip(),
                "postcode_end": item.postcode_end.strip(),
                "notes": item.notes.strip(),
            }
        )

    with connect() as conn:
        existing_zones = {
            str(row["name"]): dict(row)
            for row in conn.execute("SELECT * FROM zones").fetchall()
        }
        created_zone_count = 0
        touched_zone_ids: set[str] = set()
        saved_ranges: list[dict[str, Any]] = []

        for row in normalized_rows:
            zone = existing_zones.get(row["zone_name"])
            if zone is None:
                zone = {
                    "id": new_id("zone"),
                    "name": row["zone_name"],
                    "country": row["country"],
                    "postcode_start": "",
                    "postcode_end": "",
                    "zone_type": row["zone_type"],
                    "status": "active",
                    "notes": row["notes"],
                }
                conn.execute(
                    """
                    INSERT INTO zones (id, name, country, postcode_start, postcode_end, zone_type, status, notes)
                    VALUES (:id, :name, :country, :postcode_start, :postcode_end, :zone_type, :status, :notes)
                    """,
                    zone,
                )
                existing_zones[row["zone_name"]] = zone
                created_zone_count += 1
            touched_zone_ids.add(str(zone["id"]))

            zone_id = str(zone["id"])
            existing_range = conn.execute(
                """
                SELECT id FROM zone_ranges
                WHERE zone_id = ? AND postcode_start = ? AND postcode_end = ?
                """,
                (zone_id, row["postcode_start"], row["postcode_end"]),
            ).fetchone()
            if existing_range:
                conn.execute(
                    """
                    UPDATE zone_ranges
                    SET notes = ?
                    WHERE id = ?
                    """,
                    (row["notes"], existing_range["id"]),
                )
                saved_ranges.append(
                    {
                        "id": existing_range["id"],
                        "zone_id": zone_id,
                        "postcode_start": row["postcode_start"],
                        "postcode_end": row["postcode_end"],
                        "notes": row["notes"],
                    }
                )
            else:
                zone_range = {
                    "id": new_id("zr"),
                    "zone_id": zone_id,
                    "postcode_start": row["postcode_start"],
                    "postcode_end": row["postcode_end"],
                    "notes": row["notes"],
                }
                conn.execute(
                    """
                    INSERT INTO zone_ranges (id, zone_id, postcode_start, postcode_end, notes)
                    VALUES (:id, :zone_id, :postcode_start, :postcode_end, :notes)
                    """,
                    zone_range,
                )
                saved_ranges.append(zone_range)

        zones = [
            dict(row)
            for row in conn.execute("SELECT * FROM zones ORDER BY country ASC, name ASC").fetchall()
        ]
        zone_ranges = [
            dict(row)
            for row in conn.execute(
                "SELECT * FROM zone_ranges WHERE zone_id IN ({}) ORDER BY zone_id ASC, postcode_start ASC".format(
                    ",".join("?" for _ in touched_zone_ids)
                ),
                tuple(touched_zone_ids),
            ).fetchall()
        ] if touched_zone_ids else []

    return {
        "zones": zones,
        "zone_ranges": zone_ranges,
        "created_zone_count": created_zone_count,
        "saved_range_count": len(saved_ranges),
    }


@app.post("/api/zone-ranges", response_model=ZoneRange)
def create_zone_range(payload: ZoneRangeIn) -> dict[str, Any]:
    return insert_row("zone_ranges", payload.model_dump(), "zr")


@app.put("/api/zone-ranges/{range_id}", response_model=ZoneRange)
def update_zone_range(range_id: str, payload: ZoneRangeIn) -> dict[str, Any]:
    return update_row("zone_ranges", range_id, payload.model_dump())


@app.delete("/api/zone-ranges/{range_id}")
def delete_zone_range(range_id: str) -> dict[str, str]:
    return delete_row("zone_ranges", range_id)


@app.get("/api/charge-elements", response_model=list[ChargeElement])
def list_charge_elements() -> list[dict[str, Any]]:
    return [row_to_bool(item, "show_on_order") for item in table_list("charge_elements", "code ASC")]


@app.post("/api/charge-elements", response_model=ChargeElement)
def create_charge_element(payload: ChargeElementIn) -> dict[str, Any]:
    item = payload.model_dump()
    item["show_on_order"] = int(item["show_on_order"])
    return row_to_bool(insert_row("charge_elements", item, "ce"), "show_on_order")


@app.put("/api/charge-elements/{element_id}", response_model=ChargeElement)
def update_charge_element(element_id: str, payload: ChargeElementIn) -> dict[str, Any]:
    item = payload.model_dump()
    item["show_on_order"] = int(item["show_on_order"])
    return row_to_bool(update_row("charge_elements", element_id, item), "show_on_order")


@app.delete("/api/charge-elements/{element_id}")
def delete_charge_element(element_id: str) -> dict[str, str]:
    return delete_row("charge_elements", element_id)


@app.get("/api/currencies", response_model=list[Currency])
def list_currencies() -> list[dict[str, Any]]:
    return table_list("currencies", "code ASC")


@app.post("/api/currencies", response_model=Currency)
def create_currency(payload: CurrencyIn) -> dict[str, Any]:
    return insert_row("currencies", payload.model_dump(), "cur")


@app.put("/api/currencies/{currency_id}", response_model=Currency)
def update_currency(currency_id: str, payload: CurrencyIn) -> dict[str, Any]:
    return update_row("currencies", currency_id, payload.model_dump())


@app.delete("/api/currencies/{currency_id}")
def delete_currency(currency_id: str) -> dict[str, str]:
    return delete_row("currencies", currency_id)


@app.get("/api/service-segments", response_model=list[ServiceSegment])
def list_service_segments() -> list[dict[str, Any]]:
    return table_list("service_segments", "created_at DESC")


@app.post("/api/service-segments", response_model=ServiceSegment)
def create_service_segment(payload: ServiceSegmentIn) -> dict[str, Any]:
    return insert_row("service_segments", payload.model_dump(), "seg")


@app.put("/api/service-segments/{segment_id}", response_model=ServiceSegment)
def update_service_segment(segment_id: str, payload: ServiceSegmentIn) -> dict[str, Any]:
    return update_row("service_segments", segment_id, payload.model_dump())


@app.delete("/api/service-segments/{segment_id}")
def delete_service_segment(segment_id: str) -> dict[str, str]:
    return delete_row("service_segments", segment_id)


@app.get("/api/service-instances", response_model=list[ServiceInstance])
def list_service_instances() -> list[dict[str, Any]]:
    return [row_to_bool(item, "use_billing_weight") for item in table_list("service_instances")]


@app.post("/api/service-instances", response_model=ServiceInstance)
def create_service_instance(payload: ServiceInstanceIn) -> dict[str, Any]:
    item = payload.model_dump()
    item["use_billing_weight"] = int(item["use_billing_weight"])
    return row_to_bool(insert_row("service_instances", item, "svc"), "use_billing_weight")


@app.put("/api/service-instances/{service_id}", response_model=ServiceInstance)
def update_service_instance(service_id: str, payload: ServiceInstanceIn) -> dict[str, Any]:
    item = payload.model_dump()
    item["use_billing_weight"] = int(item["use_billing_weight"])
    return row_to_bool(update_row("service_instances", service_id, item), "use_billing_weight")


@app.delete("/api/service-instances/{service_id}")
def delete_service_instance(service_id: str) -> dict[str, str]:
    return delete_row("service_instances", service_id)


@app.get("/api/service-groups", response_model=list[ServiceGroup])
def list_service_groups() -> list[dict[str, Any]]:
    return table_list("service_groups", "created_at DESC")


@app.post("/api/service-groups", response_model=ServiceGroup)
def create_service_group(payload: ServiceGroupIn) -> dict[str, Any]:
    return insert_row("service_groups", payload.model_dump(), "sg")


@app.put("/api/service-groups/{group_id}", response_model=ServiceGroup)
def update_service_group(group_id: str, payload: ServiceGroupIn) -> dict[str, Any]:
    return update_row("service_groups", group_id, payload.model_dump())


@app.delete("/api/service-groups/{group_id}")
def delete_service_group(group_id: str) -> dict[str, str]:
    return delete_row("service_groups", group_id)


@app.get("/api/service-group-members", response_model=list[ServiceGroupMember])
def list_service_group_members() -> list[dict[str, Any]]:
    return table_list("service_group_members", "service_group_id ASC, priority ASC")


@app.post("/api/service-group-members", response_model=ServiceGroupMember)
def create_service_group_member(payload: ServiceGroupMemberIn) -> dict[str, Any]:
    return insert_row("service_group_members", payload.model_dump(), "sgm")


@app.put("/api/service-group-members/{member_id}", response_model=ServiceGroupMember)
def update_service_group_member(member_id: str, payload: ServiceGroupMemberIn) -> dict[str, Any]:
    return update_row("service_group_members", member_id, payload.model_dump())


@app.delete("/api/service-group-members/{member_id}")
def delete_service_group_member(member_id: str) -> dict[str, str]:
    return delete_row("service_group_members", member_id)


@app.delete("/api/service-groups/{group_id}/daily-capacity/today")
def clear_service_group_daily_capacity(group_id: str) -> dict[str, Any]:
    usage_date = datetime.now().date().isoformat()
    with connect() as conn:
        deleted = conn.execute(
            "DELETE FROM service_group_daily_usage WHERE service_group_id = ? AND usage_date = ?",
            (group_id, usage_date),
        ).rowcount
    return {"group_id": group_id, "usage_date": usage_date, "deleted": deleted}


@app.get("/api/products", response_model=list[Product])
def list_products() -> list[dict[str, Any]]:
    with connect() as conn:
        return [row_to_product(row) for row in conn.execute("SELECT * FROM products ORDER BY created_at DESC").fetchall()]


@app.post("/api/products", response_model=Product)
def create_product(payload: ProductIn) -> dict[str, Any]:
    item = payload.model_dump()
    if not item["nodes"] and item["service_instance_ids"]:
        item["nodes"] = [{"type": "service_instance", "id": service_id} for service_id in item["service_instance_ids"]]
    if not item["service_instance_ids"] and item["nodes"]:
        item["service_instance_ids"] = [node["id"] for node in item["nodes"] if node["type"] == "service_instance"]
    item["service_instance_ids"] = dumps(item["service_instance_ids"])
    item["nodes"] = dumps(item["nodes"])
    item["pricing_rule_config"] = dumps(item["pricing_rule_config"])
    item["use_billing_weight"] = int(item["use_billing_weight"])
    created = insert_row("products", item, "prod")
    return row_to_product(created)


@app.put("/api/products/{product_id}", response_model=Product)
def update_product(product_id: str, payload: ProductIn) -> dict[str, Any]:
    item = payload.model_dump()
    if not item["nodes"] and item["service_instance_ids"]:
        item["nodes"] = [{"type": "service_instance", "id": service_id} for service_id in item["service_instance_ids"]]
    if not item["service_instance_ids"] and item["nodes"]:
        item["service_instance_ids"] = [node["id"] for node in item["nodes"] if node["type"] == "service_instance"]
    item["service_instance_ids"] = dumps(item["service_instance_ids"])
    item["nodes"] = dumps(item["nodes"])
    item["pricing_rule_config"] = dumps(item["pricing_rule_config"])
    item["use_billing_weight"] = int(item["use_billing_weight"])
    return row_to_product(update_row("products", product_id, item))


@app.delete("/api/products/{product_id}")
def delete_product(product_id: str) -> dict[str, str]:
    return delete_row("products", product_id)


@app.get("/api/rate-cards", response_model=list[RateCard])
def list_rate_cards() -> list[dict[str, Any]]:
    return table_list("rate_cards", "effective_start DESC")


@app.post("/api/rate-cards", response_model=RateCard)
def create_rate_card(payload: RateCardIn) -> dict[str, Any]:
    item = payload.model_dump()
    item["effective_start"] = parse_time(item["effective_start"])
    item["effective_end"] = normalize_optional_time(item["effective_end"])
    try:
        return insert_row("rate_cards", item, "rc")
    except sqlite3.IntegrityError as exc:
        if "idx_rate_cards_name_unique" in str(exc) or "rate_cards.name" in str(exc):
            raise HTTPException(status_code=400, detail="已存在同名成本价卡，请直接覆盖或先修改名称") from exc
        raise


@app.post("/api/rate-cards/import")
def import_rate_card(payload: RateCardImportIn) -> dict[str, Any]:
    header = payload.header.model_dump()
    header["effective_start"] = parse_time(header["effective_start"])
    header["effective_end"] = normalize_optional_time(header["effective_end"])
    with connect() as conn:
        return replace_named_rate_card(
            conn=conn,
            card_table="rate_cards",
            line_table="rate_card_lines",
            line_fk="rate_card_id",
            card_prefix="rc",
            line_prefix="rcl",
            header=header,
            lines=payload.lines,
        )


@app.put("/api/rate-cards/{card_id}", response_model=RateCard)
def update_rate_card(card_id: str, payload: RateCardIn) -> dict[str, Any]:
    item = payload.model_dump()
    item["effective_start"] = parse_time(item["effective_start"])
    item["effective_end"] = normalize_optional_time(item["effective_end"])
    try:
        return update_row("rate_cards", card_id, item)
    except sqlite3.IntegrityError as exc:
        if "idx_rate_cards_name_unique" in str(exc) or "rate_cards.name" in str(exc):
            raise HTTPException(status_code=400, detail="已存在同名成本价卡，请修改名称") from exc
        raise


@app.delete("/api/rate-cards/{card_id}")
def delete_rate_card(card_id: str) -> dict[str, str]:
    return delete_row("rate_cards", card_id)


@app.get("/api/rate-card-lines", response_model=list[RateCardLine])
def list_rate_card_lines() -> list[dict[str, Any]]:
    return [row_to_bool(item, "fuel_surcharge_enabled") for item in table_list("rate_card_lines", "created_at DESC")]


@app.post("/api/rate-card-lines", response_model=RateCardLine)
def create_rate_card_line(payload: RateCardLineIn) -> dict[str, Any]:
    item = normalize_rate_line_item(payload)
    return row_to_bool(insert_row("rate_card_lines", item, "rcl"), "fuel_surcharge_enabled")


@app.post("/api/rate-card-lines/bulk", response_model=list[RateCardLine])
def bulk_create_rate_card_lines(payload: list[RateCardLineIn]) -> list[dict[str, Any]]:
    rows = []
    for payload_item in payload:
        item = normalize_rate_line_item(payload_item)
        rows.append(row_to_bool(insert_row("rate_card_lines", item, "rcl"), "fuel_surcharge_enabled"))
    return rows


@app.put("/api/rate-card-lines/{line_id}", response_model=RateCardLine)
def update_rate_card_line(line_id: str, payload: RateCardLineIn) -> dict[str, Any]:
    item = normalize_rate_line_item(payload)
    return row_to_bool(update_row("rate_card_lines", line_id, item), "fuel_surcharge_enabled")


@app.delete("/api/rate-card-lines/{line_id}")
def delete_rate_card_line(line_id: str) -> dict[str, str]:
    return delete_row("rate_card_lines", line_id)


@app.get("/api/product-rate-cards", response_model=list[ProductRateCard])
def list_product_rate_cards() -> list[dict[str, Any]]:
    return table_list("product_rate_cards", "effective_start DESC")


@app.post("/api/product-rate-cards", response_model=ProductRateCard)
def create_product_rate_card(payload: ProductRateCardIn) -> dict[str, Any]:
    item = payload.model_dump()
    item["effective_start"] = parse_time(item["effective_start"])
    item["effective_end"] = normalize_optional_time(item["effective_end"])
    try:
        return insert_row("product_rate_cards", item, "prc")
    except sqlite3.IntegrityError as exc:
        if "idx_product_rate_cards_name_unique" in str(exc) or "product_rate_cards.name" in str(exc):
            raise HTTPException(status_code=400, detail="已存在同名产品价卡，请直接覆盖或先修改名称") from exc
        raise


@app.post("/api/product-rate-cards/import")
def import_product_rate_card(payload: ProductRateCardImportIn) -> dict[str, Any]:
    header = payload.header.model_dump()
    header["effective_start"] = parse_time(header["effective_start"])
    header["effective_end"] = normalize_optional_time(header["effective_end"])
    with connect() as conn:
        return replace_named_rate_card(
            conn=conn,
            card_table="product_rate_cards",
            line_table="product_rate_card_lines",
            line_fk="product_rate_card_id",
            card_prefix="prc",
            line_prefix="prcl",
            header=header,
            lines=payload.lines,
        )


@app.put("/api/product-rate-cards/{card_id}", response_model=ProductRateCard)
def update_product_rate_card(card_id: str, payload: ProductRateCardIn) -> dict[str, Any]:
    item = payload.model_dump()
    item["effective_start"] = parse_time(item["effective_start"])
    item["effective_end"] = normalize_optional_time(item["effective_end"])
    try:
        return update_row("product_rate_cards", card_id, item)
    except sqlite3.IntegrityError as exc:
        if "idx_product_rate_cards_name_unique" in str(exc) or "product_rate_cards.name" in str(exc):
            raise HTTPException(status_code=400, detail="已存在同名产品价卡，请修改名称") from exc
        raise


@app.delete("/api/product-rate-cards/{card_id}")
def delete_product_rate_card(card_id: str) -> dict[str, str]:
    return delete_row("product_rate_cards", card_id)


@app.get("/api/product-rate-card-lines", response_model=list[ProductRateCardLine])
def list_product_rate_card_lines() -> list[dict[str, Any]]:
    return [row_to_bool(item, "fuel_surcharge_enabled") for item in table_list("product_rate_card_lines", "created_at DESC")]


@app.post("/api/product-rate-card-lines", response_model=ProductRateCardLine)
def create_product_rate_card_line(payload: ProductRateCardLineIn) -> dict[str, Any]:
    item = normalize_rate_line_item(payload)
    return row_to_bool(insert_row("product_rate_card_lines", item, "prcl"), "fuel_surcharge_enabled")


@app.post("/api/product-rate-card-lines/bulk", response_model=list[ProductRateCardLine])
def bulk_create_product_rate_card_lines(payload: list[ProductRateCardLineIn]) -> list[dict[str, Any]]:
    rows = []
    for payload_item in payload:
        item = normalize_rate_line_item(payload_item)
        rows.append(row_to_bool(insert_row("product_rate_card_lines", item, "prcl"), "fuel_surcharge_enabled"))
    return rows


@app.put("/api/product-rate-card-lines/{line_id}", response_model=ProductRateCardLine)
def update_product_rate_card_line(line_id: str, payload: ProductRateCardLineIn) -> dict[str, Any]:
    item = normalize_rate_line_item(payload)
    return row_to_bool(update_row("product_rate_card_lines", line_id, item), "fuel_surcharge_enabled")


@app.delete("/api/product-rate-card-lines/{line_id}")
def delete_product_rate_card_line(line_id: str) -> dict[str, str]:
    return delete_row("product_rate_card_lines", line_id)


@app.get("/api/consolidation-links", response_model=list[ConsolidationLink])
def list_consolidation_links() -> list[dict[str, Any]]:
    return table_list("consolidation_links", "service_instance_id ASC, consolidation_no ASC, reference_no ASC")


@app.post("/api/consolidation-links/bulk", response_model=ConsolidationImportResult)
def bulk_upsert_consolidation_links(payload: list[ConsolidationLinkIn]) -> dict[str, Any]:
    rows = [
        {
            "service_instance_id": item.service_instance_id.strip(),
            "reference_no": item.reference_no.strip(),
            "consolidation_no": item.consolidation_no.strip(),
            "consolidation_cost_item_id": item.consolidation_cost_item_id.strip(),
            "consolidation_charge_value": item.consolidation_charge_value,
        }
        for item in payload
    ]
    try:
        validate_consolidation_link_rows(rows)
    except HTTPException as exc:
        logger.warning("合单导入被拒绝：%s", exc.detail)
        raise
    created: list[dict[str, Any]] = []
    saved_charge_values: list[dict[str, Any]] = []
    affected_groups = {(row["service_instance_id"], row["consolidation_no"]) for row in rows}
    with connect() as conn:
        for row in rows:
            if row["reference_no"]:
                existing = conn.execute(
                    "SELECT id FROM consolidation_links WHERE service_instance_id = ? AND reference_no = ?",
                    (row["service_instance_id"], row["reference_no"]),
                ).fetchone()
                link_item = {
                    "service_instance_id": row["service_instance_id"],
                    "reference_no": row["reference_no"],
                    "consolidation_no": row["consolidation_no"],
                    "consolidation_cost_item_id": "",
                    "consolidation_charge_value": None,
                }
                if existing:
                    conn.execute("UPDATE consolidation_links SET consolidation_no = ? WHERE id = ?", (row["consolidation_no"], existing["id"]))
                    created.append({"id": existing["id"], **link_item})
                else:
                    item = {"id": new_id("con"), **link_item}
                    conn.execute(
                        "INSERT INTO consolidation_links (id, service_instance_id, reference_no, consolidation_no) VALUES (:id, :service_instance_id, :reference_no, :consolidation_no)",
                        item,
                    )
                    created.append(item)
            if row["consolidation_cost_item_id"] and row["consolidation_charge_value"] is not None:
                existing_value = conn.execute(
                    "SELECT id FROM consolidation_cost_values WHERE service_instance_id = ? AND consolidation_no = ? AND cost_item_id = ?",
                    (row["service_instance_id"], row["consolidation_no"], row["consolidation_cost_item_id"]),
                ).fetchone()
                value_item = {
                    "service_instance_id": row["service_instance_id"],
                    "consolidation_no": row["consolidation_no"],
                    "cost_item_id": row["consolidation_cost_item_id"],
                    "charge_value": float(row["consolidation_charge_value"]),
                }
                if existing_value:
                    conn.execute("UPDATE consolidation_cost_values SET charge_value = ? WHERE id = ?", (value_item["charge_value"], existing_value["id"]))
                    saved_charge_values.append({"id": existing_value["id"], **value_item})
                else:
                    value_item = {"id": new_id("conval"), **value_item}
                    conn.execute(
                        "INSERT INTO consolidation_cost_values (id, service_instance_id, consolidation_no, cost_item_id, charge_value) VALUES (:id, :service_instance_id, :consolidation_no, :cost_item_id, :charge_value)",
                        value_item,
                    )
                    saved_charge_values.append(value_item)
        affected_reference_nos = {
            str(row["reference_no"])
            for row in conn.execute("SELECT service_instance_id, reference_no, consolidation_no FROM consolidation_links").fetchall()
            if (row["service_instance_id"], row["consolidation_no"]) in affected_groups
        }
        touched_orders = [
            row_to_order(row)
            for row in conn.execute(
                f"SELECT * FROM orders WHERE reference_no IN ({','.join('?' for _ in affected_reference_nos)})",
                tuple(affected_reference_nos),
            ).fetchall()
        ] if affected_reference_nos else []
        if touched_orders:
            context = calculation_context(conn)
            for order in touched_orders:
                product_row = conn.execute("SELECT * FROM products WHERE id = ?", (order["product_id"],)).fetchone()
                if not product_row:
                    continue
                product = row_to_product(product_row)
                calculation = calculate_with_context(order, product, context)
                insert_calculation_result(conn, new_id("calc"), order["id"], order["product_id"], calculation)
                apply_capacity_allocations(conn, calculation.get("capacity_allocations", []))
                merge_capacity_allocations(context, calculation.get("capacity_allocations", []))
    return {
        "links": created,
        "charge_values": saved_charge_values,
        "saved_link_count": len(created),
        "saved_charge_value_count": len(saved_charge_values),
    }


@app.get("/api/consolidation-cost-values", response_model=list[ConsolidationCostValue])
def list_consolidation_cost_values() -> list[dict[str, Any]]:
    return table_list("consolidation_cost_values", "service_instance_id ASC, consolidation_no ASC, cost_item_id ASC")


@app.get("/api/fuel-surcharge-rules", response_model=list[FuelSurchargeRule])
def list_fuel_surcharge_rules() -> list[dict[str, Any]]:
    return table_list("fuel_surcharge_rules", "effective_start DESC, created_at DESC")


def normalize_fuel_rule(payload: FuelSurchargeRuleIn) -> dict[str, Any]:
    ensure_fuel_cost_item()
    item = payload.model_dump()
    if not item["cost_item_id"]:
        item["cost_item_id"] = "ci-fuel-surcharge"
    item["effective_start"] = parse_time(item["effective_start"])
    item["effective_end"] = normalize_optional_time(item["effective_end"])
    return item


@app.post("/api/fuel-surcharge-rules", response_model=FuelSurchargeRule)
def create_fuel_surcharge_rule(payload: FuelSurchargeRuleIn) -> dict[str, Any]:
    return insert_row("fuel_surcharge_rules", normalize_fuel_rule(payload), "fuel")


@app.put("/api/fuel-surcharge-rules/{rule_id}", response_model=FuelSurchargeRule)
def update_fuel_surcharge_rule(rule_id: str, payload: FuelSurchargeRuleIn) -> dict[str, Any]:
    return update_row("fuel_surcharge_rules", rule_id, normalize_fuel_rule(payload))


@app.delete("/api/fuel-surcharge-rules/{rule_id}")
def delete_fuel_surcharge_rule(rule_id: str) -> dict[str, str]:
    return delete_row("fuel_surcharge_rules", rule_id)


@app.get("/api/orders", response_model=list[Order])
def list_orders() -> list[dict[str, Any]]:
    with connect() as conn:
        return [row_to_order(row) for row in conn.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()]


@app.post("/api/orders/calculate", response_model=CalculationResult)
def calculate_order(payload: OrderIn) -> dict[str, Any]:
    order = payload.model_dump()
    order["created_at"] = datetime.now().replace(microsecond=0).isoformat(sep=" ")
    order_id = new_id("ord")
    result_id = new_id("calc")
    order["id"] = order_id

    with connect() as conn:
        product_row = conn.execute("SELECT * FROM products WHERE id = ?", (order["product_id"],)).fetchone()
        if not product_row:
            raise HTTPException(status_code=404, detail="Product not found")
        product = row_to_product(product_row)

        calculation = calculate_with_context(order, product, calculation_context(conn))

        conn.execute(
            """
            INSERT INTO orders
            (id, customer_name, product_id, reference_no, origin_country, origin_postcode,
             destination_country, destination_postcode, charge_values, notes, created_at)
            VALUES (:id, :customer_name, :product_id, :reference_no, :origin_country, :origin_postcode,
                    :destination_country, :destination_postcode, :charge_values, :notes, :created_at)
            """,
            {**order, "charge_values": dumps(order["charge_values"])},
        )
        insert_calculation_result(conn, result_id, order_id, order["product_id"], calculation)
        apply_capacity_allocations(conn, calculation.get("capacity_allocations", []))

    return {"id": result_id, "order_id": order_id, "product_id": order["product_id"], "reference_no": order.get("reference_no", ""), "customer_name": order.get("customer_name", ""), **calculation}


@app.post("/api/orders/calculate/bulk", response_model=list[CalculationResult])
def calculate_orders_bulk(payload: list[OrderIn]) -> list[dict[str, Any]]:
    if not payload:
        raise HTTPException(status_code=400, detail="请至少导入一条订单")

    created_at = datetime.now().replace(microsecond=0).isoformat(sep=" ")
    orders = []
    for item in payload:
        order = item.model_dump()
        order["id"] = new_id("ord")
        order["created_at"] = created_at
        orders.append(order)

    with connect() as conn:
        product_ids = list({order["product_id"] for order in orders})
        products = {
            row["id"]: row_to_product(row)
            for row in conn.execute(
                f"SELECT * FROM products WHERE id IN ({','.join('?' for _ in product_ids)})",
                product_ids,
            ).fetchall()
        }
        missing_product_ids = [product_id for product_id in product_ids if product_id not in products]
        if missing_product_ids:
            raise HTTPException(status_code=404, detail=f"Product not found: {', '.join(missing_product_ids)}")

        for order in orders:
            conn.execute(
                """
                INSERT INTO orders
                (id, customer_name, product_id, reference_no, origin_country, origin_postcode,
                 destination_country, destination_postcode, charge_values, notes, created_at)
                VALUES (:id, :customer_name, :product_id, :reference_no, :origin_country, :origin_postcode,
                        :destination_country, :destination_postcode, :charge_values, :notes, :created_at)
                """,
                {**order, "charge_values": dumps(order["charge_values"])},
            )

        context = calculation_context(conn)
        created: list[dict[str, Any]] = []
        for order in orders:
            calculation = calculate_with_context(order, products[order["product_id"]], context)
            result_id = new_id("calc")
            insert_calculation_result(conn, result_id, order["id"], order["product_id"], calculation)
            apply_capacity_allocations(conn, calculation.get("capacity_allocations", []))
            merge_capacity_allocations(context, calculation.get("capacity_allocations", []))
            created.append(
                {
                    "id": result_id,
                    "order_id": order["id"],
                    "product_id": order["product_id"],
                    "reference_no": order.get("reference_no", ""),
                    "customer_name": order.get("customer_name", ""),
                    **calculation,
                }
            )

    return created


@app.post("/api/offline-costs/import")
def import_offline_costs(payload: list[OfflineCostImportRowIn]) -> dict[str, Any]:
    if not payload:
        raise HTTPException(status_code=400, detail="请至少导入一条线下成本")

    with connect() as conn:
        order_rows = [row_to_order(row) for row in conn.execute("SELECT * FROM orders WHERE reference_no <> ''").fetchall()]
        orders_by_reference: dict[str, list[dict[str, Any]]] = {}
        for order in order_rows:
            orders_by_reference.setdefault(str(order["reference_no"]).strip(), []).append(order)
        valid_cost_items = {str(row["id"]): row_dict(row) for row in conn.execute("SELECT * FROM cost_items").fetchall()}
        valid_currencies = {str(row["code"]): row_dict(row) for row in conn.execute("SELECT * FROM currencies WHERE status = 'active'").fetchall()}

        grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
        affected_orders: dict[str, dict[str, Any]] = {}
        for row_index, payload_row in enumerate(payload, start=2):
            reference_no = payload_row.reference_no.strip()
            cost_item_id = payload_row.cost_item_id.strip()
            currency_code = payload_row.currency_code.strip().upper()
            matched_orders = orders_by_reference.get(reference_no, [])
            if not reference_no:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：参考单号不能为空")
            if not matched_orders:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：未找到参考单号 {reference_no} 对应的订单")
            if len(matched_orders) > 1:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：参考单号 {reference_no} 对应多个订单，无法确定成本归属")
            if cost_item_id not in valid_cost_items:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：费用项不存在：{cost_item_id}")
            if currency_code not in valid_currencies:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：币种不存在或未启用：{currency_code}")
            order = matched_orders[0]
            key = (order["id"], cost_item_id, currency_code)
            grouped.setdefault(
                key,
                {
                    "order_id": order["id"],
                    "reference_no": reference_no,
                    "cost_item_id": cost_item_id,
                    "currency_code": currency_code,
                    "amount": 0.0,
                },
            )["amount"] += float(payload_row.amount)
            affected_orders[order["id"]] = order

        saved: list[dict[str, Any]] = []
        for item in grouped.values():
            item["amount"] = round(float(item["amount"]), 2)
            existing = conn.execute(
                "SELECT id FROM offline_costs WHERE order_id = ? AND cost_item_id = ? AND currency_code = ?",
                (item["order_id"], item["cost_item_id"], item["currency_code"]),
            ).fetchone()
            if existing:
                conn.execute("UPDATE offline_costs SET reference_no = ?, amount = ? WHERE id = ?", (item["reference_no"], item["amount"], existing["id"]))
                saved.append({"id": existing["id"], **item})
            else:
                saved_item = {"id": new_id("offline"), **item}
                conn.execute(
                    "INSERT INTO offline_costs (id, order_id, reference_no, cost_item_id, currency_code, amount) VALUES (:id, :order_id, :reference_no, :cost_item_id, :currency_code, :amount)",
                    saved_item,
                )
                saved.append(saved_item)

        context = calculation_context(conn)
        recalculated: list[dict[str, Any]] = []
        for order in affected_orders.values():
            product_row = conn.execute("SELECT * FROM products WHERE id = ?", (order["product_id"],)).fetchone()
            if not product_row:
                raise HTTPException(status_code=404, detail=f"Product not found: {order['product_id']}")
            calculation = calculate_with_context(order, row_to_product(product_row), context)
            result_id = new_id("calc")
            insert_calculation_result(conn, result_id, order["id"], order["product_id"], calculation)
            apply_capacity_allocations(conn, calculation.get("capacity_allocations", []))
            merge_capacity_allocations(context, calculation.get("capacity_allocations", []))
            recalculated.append({"id": result_id, "order_id": order["id"], "product_id": order["product_id"], "reference_no": order["reference_no"], "customer_name": order.get("customer_name", ""), **calculation})

    return {"saved_count": len(saved), "results": recalculated}


@app.post("/api/actual-revenues/import")
def import_actual_revenues(payload: list[ActualRevenueImportRowIn]) -> dict[str, Any]:
    if not payload:
        raise HTTPException(status_code=400, detail="请至少导入一条真实价格")

    with connect() as conn:
        order_rows = [row_to_order(row) for row in conn.execute("SELECT * FROM orders WHERE reference_no <> ''").fetchall()]
        orders_by_reference: dict[str, list[dict[str, Any]]] = {}
        for order in order_rows:
            orders_by_reference.setdefault(str(order["reference_no"]).strip(), []).append(order)
        valid_currencies = {str(row["code"]): row_dict(row) for row in conn.execute("SELECT * FROM currencies WHERE status = 'active'").fetchall()}
        valid_elements = {str(row["id"]): row_dict(row) for row in conn.execute("SELECT * FROM charge_elements WHERE status = 'active'").fetchall()}

        grouped: dict[tuple[str, str, str, str], dict[str, Any]] = {}
        affected_orders: dict[str, dict[str, Any]] = {}
        for row_index, payload_row in enumerate(payload, start=2):
            reference_no = payload_row.reference_no.strip()
            currency_code = payload_row.currency_code.strip().upper()
            billing_method = payload_row.billing_method
            charge_element_id = payload_row.charge_element_id.strip() if billing_method == "unit" else ""
            matched_orders = orders_by_reference.get(reference_no, [])
            if not reference_no:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：参考单号不能为空")
            if not matched_orders:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：未找到参考单号 {reference_no} 对应的订单")
            if len(matched_orders) > 1:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：参考单号 {reference_no} 对应多个订单，无法确定收入归属")
            if currency_code not in valid_currencies:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：币种不存在或未启用：{currency_code}")
            if billing_method == "unit" and charge_element_id not in valid_elements:
                raise HTTPException(status_code=400, detail=f"第 {row_index} 行：单价计费必须填写有效要素")
            order = matched_orders[0]
            key = (order["id"], currency_code, billing_method, charge_element_id)
            grouped.setdefault(
                key,
                {
                    "order_id": order["id"],
                    "reference_no": reference_no,
                    "currency_code": currency_code,
                    "billing_method": billing_method,
                    "price": 0.0,
                    "charge_element_id": charge_element_id,
                },
            )["price"] += float(payload_row.price)
            affected_orders[order["id"]] = order

        for order_id in affected_orders:
            conn.execute("DELETE FROM actual_revenue_rules WHERE order_id = ?", (order_id,))
        saved: list[dict[str, Any]] = []
        for item in grouped.values():
            saved_item = {"id": new_id("actual-revenue"), **item, "price": round(float(item["price"]), 4)}
            conn.execute(
                """
                INSERT INTO actual_revenue_rules
                    (id, order_id, reference_no, currency_code, billing_method, price, charge_element_id)
                VALUES
                    (:id, :order_id, :reference_no, :currency_code, :billing_method, :price, :charge_element_id)
                """,
                saved_item,
            )
            saved.append(saved_item)

        context = calculation_context(conn)
        recalculated: list[dict[str, Any]] = []
        for order in affected_orders.values():
            product_row = conn.execute("SELECT * FROM products WHERE id = ?", (order["product_id"],)).fetchone()
            if not product_row:
                raise HTTPException(status_code=404, detail=f"Product not found: {order['product_id']}")
            calculation = calculate_with_context(order, row_to_product(product_row), context)
            result_id = new_id("calc")
            insert_calculation_result(conn, result_id, order["id"], order["product_id"], calculation)
            apply_capacity_allocations(conn, calculation.get("capacity_allocations", []))
            merge_capacity_allocations(context, calculation.get("capacity_allocations", []))
            recalculated.append({"id": result_id, "order_id": order["id"], "product_id": order["product_id"], "reference_no": order["reference_no"], "customer_name": order.get("customer_name", ""), **calculation})

    return {"saved_count": len(saved), "results": recalculated}


@app.delete("/api/orders/{order_id}")
def delete_order(order_id: str) -> dict[str, str]:
    with connect() as conn:
        conn.execute("DELETE FROM offline_costs WHERE order_id = ?", (order_id,))
        conn.execute("DELETE FROM actual_revenue_rules WHERE order_id = ?", (order_id,))
        conn.execute("DELETE FROM calculation_results WHERE order_id = ?", (order_id,))
        conn.execute("DELETE FROM orders WHERE id = ?", (order_id,))
    return {"status": "deleted"}


@app.post("/api/results/recalculate", response_model=list[CalculationResult])
def recalculate_results(payload: RecalculateIn) -> list[dict[str, Any]]:
    if not payload.order_ids:
        raise HTTPException(status_code=400, detail="请选择至少一个订单")
    billing_time = parse_time(payload.billing_time)
    unique_order_ids = list(dict.fromkeys(payload.order_ids))
    created: list[dict[str, Any]] = []

    with connect() as conn:
        context = calculation_context(conn)
        for order_id in unique_order_ids:
            order_row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            if not order_row:
                raise HTTPException(status_code=404, detail=f"Order not found: {order_id}")
            order = row_to_order(order_row)
            product_row = conn.execute("SELECT * FROM products WHERE id = ?", (order["product_id"],)).fetchone()
            if not product_row:
                raise HTTPException(status_code=404, detail=f"Product not found: {order['product_id']}")
            product = row_to_product(product_row)
            calculation_order = {**order, "created_at": billing_time}
            calculation = calculate_with_context(calculation_order, product, context)
            result_id = new_id("calc")
            insert_calculation_result(conn, result_id, order_id, order["product_id"], calculation)
            apply_capacity_allocations(conn, calculation.get("capacity_allocations", []))
            merge_capacity_allocations(context, calculation.get("capacity_allocations", []))
            created.append({"id": result_id, "order_id": order_id, "product_id": order["product_id"], "reference_no": order.get("reference_no", ""), "customer_name": order.get("customer_name", ""), **calculation})

    return created


@app.get("/api/results", response_model=list[CalculationResult])
def list_results() -> list[dict[str, Any]]:
    with connect() as conn:
        return [
            {**dict(row), "segment_costs": loads(row["segment_costs"], []), "revenue_segments": loads(row["revenue_segments"], [])}
            for row in conn.execute(
                """
                SELECT calculation_results.*, orders.reference_no, orders.customer_name
                FROM calculation_results
                LEFT JOIN orders ON orders.id = calculation_results.order_id
                ORDER BY calculation_results.created_at DESC
                """
            ).fetchall()
        ]


STATIC_DIR = Path(os.environ.get("PMS_STATIC_DIR", Path(__file__).resolve().parents[1] / "static"))
if STATIC_DIR.exists():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
