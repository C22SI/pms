from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path
from typing import Any
from uuid import uuid4

DB_PATH = Path(os.environ.get("PMS_DB_PATH", Path(__file__).resolve().parents[1] / "data" / "pms.db"))
SCHEMA_VERSION = 23


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def loads(value: str | None, fallback: Any) -> Any:
    if not value:
        return fallback
    return json.loads(value)


def _deduplicate_cards_by_name(
    conn: sqlite3.Connection,
    card_table: str,
    line_table: str,
    line_fk: str,
) -> None:
    duplicates = conn.execute(
        f"""
        SELECT name
        FROM {card_table}
        GROUP BY name
        HAVING COUNT(*) > 1
        """
    ).fetchall()
    for row in duplicates:
        cards = conn.execute(
            f"""
            SELECT id
            FROM {card_table}
            WHERE name = ?
            ORDER BY datetime(created_at) DESC, rowid DESC
            """,
            (row["name"],),
        ).fetchall()
        keep_id = cards[0]["id"]
        drop_ids = [card["id"] for card in cards[1:]]
        if not drop_ids:
            continue
        placeholders = ",".join("?" for _ in drop_ids)
        conn.execute(
            f"DELETE FROM {line_table} WHERE {line_fk} IN ({placeholders})",
            drop_ids,
        )
        conn.execute(
            f"DELETE FROM {card_table} WHERE id IN ({placeholders})",
            drop_ids,
        )


def init_db() -> None:
    with connect() as conn:
        current_version = conn.execute("PRAGMA user_version").fetchone()[0]
        old_service_columns = []
        try:
            old_service_columns = [row["name"] for row in conn.execute("PRAGMA table_info(service_instances)").fetchall()]
        except sqlite3.OperationalError:
            old_service_columns = []
        needs_rebuild = "cost_rule_type" in old_service_columns
        if needs_rebuild:
            conn.executescript(
                """
                DROP TABLE IF EXISTS calculation_results;
                DROP TABLE IF EXISTS orders;
                DROP TABLE IF EXISTS rate_card_lines;
                DROP TABLE IF EXISTS rate_cards;
                DROP TABLE IF EXISTS products;
                DROP TABLE IF EXISTS service_instances;
                DROP TABLE IF EXISTS cost_items;
                DROP TABLE IF EXISTS zones;
                DROP TABLE IF EXISTS charge_elements;
                DROP TABLE IF EXISTS currencies;
                """
            )

        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS cost_items (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                category TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS zones (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                country TEXT NOT NULL DEFAULT '',
                postcode_start TEXT NOT NULL DEFAULT '',
                postcode_end TEXT NOT NULL DEFAULT '',
                zone_type TEXT NOT NULL DEFAULT 'postcode',
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS zone_ranges (
                id TEXT PRIMARY KEY,
                zone_id TEXT NOT NULL,
                postcode_start TEXT NOT NULL DEFAULT '',
                postcode_end TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(zone_id) REFERENCES zones(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS charge_elements (
                id TEXT PRIMARY KEY,
                code TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                show_on_order INTEGER NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS currencies (
                id TEXT PRIMARY KEY,
                code TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                rate_to_base REAL NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS service_segments (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS service_instances (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                module TEXT NOT NULL,
                supplier TEXT NOT NULL,
                use_billing_weight INTEGER NOT NULL DEFAULT 0,
                dim_factor INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS service_groups (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                module TEXT NOT NULL DEFAULT '服务组',
                selection_strategy TEXT NOT NULL DEFAULT 'priority',
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS service_group_members (
                id TEXT PRIMARY KEY,
                service_group_id TEXT NOT NULL,
                service_instance_id TEXT NOT NULL,
                upstream_service_instance_id TEXT NOT NULL DEFAULT '',
                density_start REAL NOT NULL DEFAULT 0,
                density_end REAL NOT NULL DEFAULT 0,
                daily_capacity_kg REAL NOT NULL DEFAULT 0,
                priority INTEGER NOT NULL DEFAULT 100,
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(service_group_id) REFERENCES service_groups(id) ON DELETE CASCADE,
                FOREIGN KEY(service_instance_id) REFERENCES service_instances(id)
            );

            CREATE TABLE IF NOT EXISTS service_group_daily_usage (
                id TEXT PRIMARY KEY,
                service_group_id TEXT NOT NULL,
                service_group_member_id TEXT NOT NULL,
                usage_date TEXT NOT NULL,
                used_weight REAL NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(service_group_id, service_group_member_id, usage_date),
                FOREIGN KEY(service_group_id) REFERENCES service_groups(id) ON DELETE CASCADE,
                FOREIGN KEY(service_group_member_id) REFERENCES service_group_members(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS products (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                region TEXT NOT NULL DEFAULT '',
                service_instance_ids TEXT NOT NULL,
                nodes TEXT NOT NULL DEFAULT '[]',
                pricing_rule_type TEXT NOT NULL,
                pricing_rule_config TEXT NOT NULL,
                use_billing_weight INTEGER NOT NULL DEFAULT 0,
                dim_factor INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS rate_cards (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                service_instance_id TEXT NOT NULL,
                effective_start TEXT NOT NULL,
                effective_end TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(service_instance_id) REFERENCES service_instances(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS rate_card_lines (
                id TEXT PRIMARY KEY,
                rate_card_id TEXT NOT NULL,
                cost_item_id TEXT NOT NULL,
                origin_zone_id TEXT NOT NULL,
                destination_zone_id TEXT NOT NULL,
                sla TEXT NOT NULL DEFAULT '',
                charge_element_id TEXT NOT NULL,
                allocation_charge_element_id TEXT NOT NULL DEFAULT '',
                currency_code TEXT NOT NULL,
                billing_method TEXT NOT NULL,
                condition_expression TEXT NOT NULL DEFAULT '',
                fuel_surcharge_enabled INTEGER NOT NULL DEFAULT 0,
                price REAL NOT NULL DEFAULT 0,
                element_start REAL NOT NULL DEFAULT 0,
                element_end REAL NOT NULL DEFAULT 0,
                step REAL NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(rate_card_id) REFERENCES rate_cards(id) ON DELETE CASCADE,
                FOREIGN KEY(cost_item_id) REFERENCES cost_items(id),
                FOREIGN KEY(origin_zone_id) REFERENCES zones(id),
                FOREIGN KEY(destination_zone_id) REFERENCES zones(id),
                FOREIGN KEY(charge_element_id) REFERENCES charge_elements(id),
                FOREIGN KEY(currency_code) REFERENCES currencies(code)
            );

            CREATE TABLE IF NOT EXISTS product_rate_cards (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                product_id TEXT NOT NULL,
                effective_start TEXT NOT NULL,
                effective_end TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS product_rate_card_lines (
                id TEXT PRIMARY KEY,
                product_rate_card_id TEXT NOT NULL,
                cost_item_id TEXT NOT NULL,
                origin_zone_id TEXT NOT NULL,
                destination_zone_id TEXT NOT NULL,
                sla TEXT NOT NULL DEFAULT '',
                service_instance_id TEXT NOT NULL DEFAULT '',
                charge_element_id TEXT NOT NULL,
                allocation_charge_element_id TEXT NOT NULL DEFAULT '',
                currency_code TEXT NOT NULL,
                billing_method TEXT NOT NULL,
                condition_expression TEXT NOT NULL DEFAULT '',
                fuel_surcharge_enabled INTEGER NOT NULL DEFAULT 0,
                price REAL NOT NULL DEFAULT 0,
                element_start REAL NOT NULL DEFAULT 0,
                element_end REAL NOT NULL DEFAULT 0,
                step REAL NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(product_rate_card_id) REFERENCES product_rate_cards(id) ON DELETE CASCADE,
                FOREIGN KEY(cost_item_id) REFERENCES cost_items(id),
                FOREIGN KEY(origin_zone_id) REFERENCES zones(id),
                FOREIGN KEY(destination_zone_id) REFERENCES zones(id),
                FOREIGN KEY(charge_element_id) REFERENCES charge_elements(id),
                FOREIGN KEY(currency_code) REFERENCES currencies(code)
            );

            CREATE TABLE IF NOT EXISTS orders (
                id TEXT PRIMARY KEY,
                customer_name TEXT NOT NULL DEFAULT '',
                product_id TEXT NOT NULL,
                reference_no TEXT NOT NULL DEFAULT '',
                origin_country TEXT NOT NULL DEFAULT '',
                origin_postcode TEXT NOT NULL DEFAULT '',
                destination_country TEXT NOT NULL DEFAULT '',
                destination_postcode TEXT NOT NULL DEFAULT '',
                charge_values TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(product_id) REFERENCES products(id)
            );

            CREATE TABLE IF NOT EXISTS consolidation_links (
                id TEXT PRIMARY KEY,
                service_instance_id TEXT NOT NULL,
                reference_no TEXT NOT NULL,
                consolidation_no TEXT NOT NULL,
                consolidation_charge_value REAL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(service_instance_id, reference_no),
                FOREIGN KEY(service_instance_id) REFERENCES service_instances(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS consolidation_charge_values (
                id TEXT PRIMARY KEY,
                service_instance_id TEXT NOT NULL,
                consolidation_no TEXT NOT NULL,
                charge_element_id TEXT NOT NULL,
                charge_value REAL NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(service_instance_id, consolidation_no, charge_element_id),
                FOREIGN KEY(service_instance_id) REFERENCES service_instances(id) ON DELETE CASCADE,
                FOREIGN KEY(charge_element_id) REFERENCES charge_elements(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS consolidation_cost_values (
                id TEXT PRIMARY KEY,
                service_instance_id TEXT NOT NULL,
                consolidation_no TEXT NOT NULL,
                cost_item_id TEXT NOT NULL,
                charge_value REAL NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(service_instance_id, consolidation_no, cost_item_id),
                FOREIGN KEY(service_instance_id) REFERENCES service_instances(id) ON DELETE CASCADE,
                FOREIGN KEY(cost_item_id) REFERENCES cost_items(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS offline_costs (
                id TEXT PRIMARY KEY,
                order_id TEXT NOT NULL,
                reference_no TEXT NOT NULL,
                cost_item_id TEXT NOT NULL,
                currency_code TEXT NOT NULL,
                amount REAL NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(order_id, cost_item_id, currency_code),
                FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE CASCADE,
                FOREIGN KEY(cost_item_id) REFERENCES cost_items(id),
                FOREIGN KEY(currency_code) REFERENCES currencies(code)
            );

            CREATE TABLE IF NOT EXISTS actual_revenue_rules (
                id TEXT PRIMARY KEY,
                order_id TEXT NOT NULL,
                reference_no TEXT NOT NULL,
                currency_code TEXT NOT NULL,
                billing_method TEXT NOT NULL CHECK(billing_method IN ('fixed', 'unit')),
                price REAL NOT NULL,
                charge_element_id TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(order_id, currency_code, billing_method, charge_element_id),
                FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE CASCADE,
                FOREIGN KEY(currency_code) REFERENCES currencies(code)
            );

            CREATE TABLE IF NOT EXISTS calculation_results (
                id TEXT PRIMARY KEY,
                order_id TEXT NOT NULL,
                product_id TEXT NOT NULL,
                segment_costs TEXT NOT NULL,
                revenue_segments TEXT NOT NULL DEFAULT '[]',
                total_cost REAL NOT NULL,
                revenue REAL NOT NULL,
                profit REAL NOT NULL,
                margin_rate REAL NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(order_id) REFERENCES orders(id),
                FOREIGN KEY(product_id) REFERENCES products(id)
            );

            CREATE TABLE IF NOT EXISTS fuel_surcharge_rules (
                id TEXT PRIMARY KEY,
                target_type TEXT NOT NULL CHECK(target_type IN ('cost', 'product')),
                target_card_id TEXT NOT NULL,
                cost_item_id TEXT NOT NULL,
                percentage REAL NOT NULL DEFAULT 0,
                effective_start TEXT NOT NULL,
                effective_end TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(cost_item_id) REFERENCES cost_items(id)
            );

            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL DEFAULT '',
                role TEXT NOT NULL CHECK(role IN ('admin', 'employee')),
                password_hash TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            """
        )
        service_columns = [row["name"] for row in conn.execute("PRAGMA table_info(service_instances)").fetchall()]
        if "use_billing_weight" not in service_columns:
            conn.execute("ALTER TABLE service_instances ADD COLUMN use_billing_weight INTEGER NOT NULL DEFAULT 0")
        if "dim_factor" not in service_columns:
            conn.execute("ALTER TABLE service_instances ADD COLUMN dim_factor INTEGER NOT NULL DEFAULT 0")
        product_columns = [row["name"] for row in conn.execute("PRAGMA table_info(products)").fetchall()]
        if "nodes" not in product_columns:
            conn.execute("ALTER TABLE products ADD COLUMN nodes TEXT NOT NULL DEFAULT '[]'")
        if "use_billing_weight" not in product_columns:
            conn.execute("ALTER TABLE products ADD COLUMN use_billing_weight INTEGER NOT NULL DEFAULT 0")
        if "dim_factor" not in product_columns:
            conn.execute("ALTER TABLE products ADD COLUMN dim_factor INTEGER NOT NULL DEFAULT 0")
        member_columns = [row["name"] for row in conn.execute("PRAGMA table_info(service_group_members)").fetchall()]
        if "density_start" not in member_columns:
            conn.execute("ALTER TABLE service_group_members ADD COLUMN density_start REAL NOT NULL DEFAULT 0")
        if "density_end" not in member_columns:
            conn.execute("ALTER TABLE service_group_members ADD COLUMN density_end REAL NOT NULL DEFAULT 0")
        if "daily_capacity_kg" not in member_columns:
            conn.execute("ALTER TABLE service_group_members ADD COLUMN daily_capacity_kg REAL NOT NULL DEFAULT 0")
        result_columns = [row["name"] for row in conn.execute("PRAGMA table_info(calculation_results)").fetchall()]
        if "revenue_segments" not in result_columns:
            conn.execute("ALTER TABLE calculation_results ADD COLUMN revenue_segments TEXT NOT NULL DEFAULT '[]'")
        rate_line_columns = [row["name"] for row in conn.execute("PRAGMA table_info(rate_card_lines)").fetchall()]
        if "fuel_surcharge_enabled" not in rate_line_columns:
            conn.execute("ALTER TABLE rate_card_lines ADD COLUMN fuel_surcharge_enabled INTEGER NOT NULL DEFAULT 0")
        if "condition_expression" not in rate_line_columns:
            conn.execute("ALTER TABLE rate_card_lines ADD COLUMN condition_expression TEXT NOT NULL DEFAULT ''")
        if "allocation_charge_element_id" not in rate_line_columns:
            conn.execute("ALTER TABLE rate_card_lines ADD COLUMN allocation_charge_element_id TEXT NOT NULL DEFAULT ''")
        product_rate_line_columns = [row["name"] for row in conn.execute("PRAGMA table_info(product_rate_card_lines)").fetchall()]
        if "service_instance_id" not in product_rate_line_columns:
            conn.execute("ALTER TABLE product_rate_card_lines ADD COLUMN service_instance_id TEXT NOT NULL DEFAULT ''")
        if "fuel_surcharge_enabled" not in product_rate_line_columns:
            conn.execute("ALTER TABLE product_rate_card_lines ADD COLUMN fuel_surcharge_enabled INTEGER NOT NULL DEFAULT 0")
        if "condition_expression" not in product_rate_line_columns:
            conn.execute("ALTER TABLE product_rate_card_lines ADD COLUMN condition_expression TEXT NOT NULL DEFAULT ''")
        if "allocation_charge_element_id" not in product_rate_line_columns:
            conn.execute("ALTER TABLE product_rate_card_lines ADD COLUMN allocation_charge_element_id TEXT NOT NULL DEFAULT ''")
        conn.execute("UPDATE rate_card_lines SET billing_method = 'allocated_fixed' WHERE billing_method = 'allocated'")
        conn.execute("UPDATE product_rate_card_lines SET billing_method = 'allocated_fixed' WHERE billing_method = 'allocated'")
        order_columns = [row["name"] for row in conn.execute("PRAGMA table_info(orders)").fetchall()]
        if "reference_no" not in order_columns:
            conn.execute("ALTER TABLE orders ADD COLUMN reference_no TEXT NOT NULL DEFAULT ''")
        consolidation_columns = [row["name"] for row in conn.execute("PRAGMA table_info(consolidation_links)").fetchall()]
        if "consolidation_charge_value" not in consolidation_columns:
            conn.execute("ALTER TABLE consolidation_links ADD COLUMN consolidation_charge_value REAL")
        conn.execute(
            """
            DELETE FROM calculation_results
            WHERE rowid NOT IN (
                SELECT MAX(rowid)
                FROM calculation_results
                GROUP BY order_id
            )
            """
        )
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_calculation_results_order_id ON calculation_results(order_id)")
        _deduplicate_cards_by_name(conn, "rate_cards", "rate_card_lines", "rate_card_id")
        _deduplicate_cards_by_name(conn, "product_rate_cards", "product_rate_card_lines", "product_rate_card_id")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_rate_cards_name_unique ON rate_cards(name)")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_product_rate_cards_name_unique ON product_rate_cards(name)")
        existing_segments = conn.execute("SELECT COUNT(*) FROM service_segments").fetchone()[0]
        if existing_segments == 0:
            segment_names = ["仓内操作", "干线航空", "清关", "尾程派送", "库内操作"]
            for row in conn.execute("SELECT DISTINCT module FROM service_instances WHERE TRIM(module) <> ''").fetchall():
                segment_names.append(row["module"])
            for row in conn.execute("SELECT DISTINCT module FROM service_groups WHERE TRIM(module) <> ''").fetchall():
                segment_names.append(row["module"])
            seen_segments = set()
            for name in segment_names:
                name = str(name).strip()
                if not name or name in seen_segments:
                    continue
                seen_segments.add(name)
                conn.execute(
                    """
                    INSERT INTO service_segments (id, name)
                    VALUES (?, ?)
                    """,
                    (f"seg-{uuid4().hex[:10]}", name),
                )
        existing_ranges = conn.execute("SELECT COUNT(*) FROM zone_ranges").fetchone()[0]
        if existing_ranges == 0:
            zones = conn.execute("SELECT id, postcode_start, postcode_end FROM zones").fetchall()
            conn.executemany(
                """
                INSERT INTO zone_ranges (id, zone_id, postcode_start, postcode_end, notes)
                VALUES (?, ?, ?, ?, ?)
                """,
                [
                    (
                        f"zr-{row['id']}",
                        row["id"],
                        row["postcode_start"],
                        row["postcode_end"],
                        "由分区原邮编起止自动生成",
                    )
                    for row in zones
                ],
            )
        conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
