from __future__ import annotations

import ast
import math
from datetime import datetime
from typing import Any

from .database import loads
from .models import SegmentCost

CONDITION_VARIABLES = {"a", "b", "c", "w", "bw"}


def parse_time(value: str) -> str:
    normalized = value.strip().replace("：", ":").replace("T", " ")
    if len(normalized) >= 8 and normalized[:8].isdigit() and (len(normalized) == 8 or normalized[8] == " "):
        normalized = f"{normalized[:4]}-{normalized[4:6]}-{normalized[6:8]}{normalized[8:]}"
    if len(normalized) == 16:
        normalized = f"{normalized}:00"
    datetime.fromisoformat(normalized)
    return normalized


def charge_value(order: dict[str, Any], code: str, billing_weight: dict[str, Any] | None = None) -> float:
    values = order.get("charge_values") or {}
    if code == "weight" and billing_weight and billing_weight.get("enabled"):
        return float(billing_weight.get("billing_weight") or 0)
    return float(values.get(code) or 0)


def billing_weight_info(order: dict[str, Any], owner: dict[str, Any]) -> dict[str, Any]:
    values = order.get("charge_values") or {}
    actual_weight = float(values.get("weight") or 0)
    a = float(values.get("a") or 0)
    b = float(values.get("b") or 0)
    c = float(values.get("c") or 0)
    enabled = bool(owner.get("use_billing_weight"))
    dim_factor = int(owner.get("dim_factor") or 0)
    info = {
        "enabled": enabled,
        "actual_weight": actual_weight,
        "a": a,
        "b": b,
        "c": c,
        "dim_factor": dim_factor,
        "volume_weight": 0.0,
        "billing_weight": actual_weight,
        "fallback": False,
    }
    if not enabled:
        return info
    if dim_factor <= 0 or a <= 0 or b <= 0 or c <= 0:
        info["fallback"] = True
        return info
    volume_weight = round(a * b * c / dim_factor, 4)
    info["volume_weight"] = volume_weight
    info["billing_weight"] = max(actual_weight, volume_weight)
    return info


def billing_weight_explanation(info: dict[str, Any]) -> str:
    if not info.get("enabled"):
        return ""
    if info.get("fallback"):
        return (
            f"；计费重：实重w={info['actual_weight']:g}kg，尺寸"
            f"{info['a']:g}*{info['b']:g}*{info['c']:g}cm或泡比无效，bw退回实重{info['billing_weight']:g}kg"
        )
    return (
        f"；计费重：实重w={info['actual_weight']:g}kg，尺寸"
        f"{info['a']:g}*{info['b']:g}*{info['c']:g}cm，泡比{info['dim_factor']}，"
        f"体积重{info['volume_weight']:g}kg，最终bw={info['billing_weight']:g}kg"
    )


def order_density_info(order: dict[str, Any]) -> dict[str, Any]:
    values = order.get("charge_values") or {}
    a = float(values.get("a") or 0)
    b = float(values.get("b") or 0)
    c = float(values.get("c") or 0)
    w = float(values.get("weight") or 0)
    if a <= 0 or b <= 0 or c <= 0 or w <= 0:
        return {"valid": False, "a": a, "b": b, "c": c, "w": w, "cbm": 0.0, "density": 0.0}
    cbm = a * b * c / 1000000
    density = w / cbm
    return {"valid": True, "a": a, "b": b, "c": c, "w": w, "cbm": cbm, "density": density}


def order_actual_weight(order: dict[str, Any]) -> float:
    values = order.get("charge_values") or {}
    return float(values.get("weight") or 0)


def condition_variables(order: dict[str, Any], billing_weight: dict[str, Any] | None = None) -> dict[str, float]:
    values = order.get("charge_values") or {}
    actual_weight = float(values.get("weight") or 0)
    return {
        "a": float(values.get("a") or 0),
        "b": float(values.get("b") or 0),
        "c": float(values.get("c") or 0),
        "w": actual_weight,
        "bw": float((billing_weight or {}).get("billing_weight") or actual_weight),
    }


def eval_numeric_node(node: ast.AST, variables: dict[str, float]) -> float:
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return float(node.value)
    if isinstance(node, ast.Name) and node.id in CONDITION_VARIABLES:
        return variables[node.id]
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        value = eval_numeric_node(node.operand, variables)
        return value if isinstance(node.op, ast.UAdd) else -value
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Div)):
        left = eval_numeric_node(node.left, variables)
        right = eval_numeric_node(node.right, variables)
        if isinstance(node.op, ast.Add):
            return left + right
        if isinstance(node.op, ast.Sub):
            return left - right
        if isinstance(node.op, ast.Mult):
            return left * right
        if right == 0:
            raise ZeroDivisionError
        return left / right
    raise ValueError("Unsupported condition expression")


def eval_condition_node(node: ast.AST, variables: dict[str, float]) -> bool:
    if isinstance(node, ast.BoolOp) and isinstance(node.op, (ast.And, ast.Or)):
        values = [eval_condition_node(value, variables) for value in node.values]
        return all(values) if isinstance(node.op, ast.And) else any(values)
    if isinstance(node, ast.Compare):
        left = eval_numeric_node(node.left, variables)
        for operator, comparator in zip(node.ops, node.comparators):
            right = eval_numeric_node(comparator, variables)
            if isinstance(operator, ast.Gt):
                ok = left > right
            elif isinstance(operator, ast.GtE):
                ok = left >= right
            elif isinstance(operator, ast.Lt):
                ok = left < right
            elif isinstance(operator, ast.LtE):
                ok = left <= right
            elif isinstance(operator, ast.Eq):
                ok = left == right
            elif isinstance(operator, ast.NotEq):
                ok = left != right
            else:
                raise ValueError("Unsupported comparison operator")
            if not ok:
                return False
            left = right
        return True
    raise ValueError("Condition must be a comparison")


def evaluate_condition(expression: str, order: dict[str, Any], billing_weight: dict[str, Any] | None = None) -> bool:
    expression = (expression or "").strip().replace("&&", " and ").replace("||", " or ")
    if not expression:
        return False
    try:
        parsed = ast.parse(expression, mode="eval")
        return eval_condition_node(parsed.body, condition_variables(order, billing_weight))
    except (SyntaxError, ValueError, ZeroDivisionError, TypeError):
        return False


def postcode_matches(postcode: str, start: str, end: str) -> bool:
    if not start and not end:
        return True
    if not postcode:
        return False
    if start.isdigit() and end.isdigit() and postcode.isdigit():
        width = max(len(start), len(end), len(postcode))
        value = int(postcode.zfill(width))
        return int(start.zfill(width)) <= value <= int(end.zfill(width))
    if start and end:
        return start <= postcode <= end
    if start:
        return postcode == start
    return postcode == end


def ranges_by_zone_id(zone_ranges: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    grouped: dict[str, list[dict[str, Any]]] = {}
    for item in zone_ranges:
        grouped.setdefault(item["zone_id"], []).append(item)
    return grouped


def zone_matches(
    zone: dict[str, Any] | None,
    ranges_by_zone: dict[str, list[dict[str, Any]]],
    country: str,
    postcode: str,
) -> bool:
    if not zone or zone["status"] != "active":
        return False
    if zone["country"] and zone["country"].upper() != country.upper():
        return False
    ranges = ranges_by_zone.get(zone["id"], [{"postcode_start": zone["postcode_start"], "postcode_end": zone["postcode_end"]}])
    return any(postcode_matches(postcode, item["postcode_start"], item["postcode_end"]) for item in ranges)


def find_zone(zones: list[dict[str, Any]], zone_ranges: list[dict[str, Any]], country: str, postcode: str) -> dict[str, Any] | None:
    ranges_by_zone = ranges_by_zone_id(zone_ranges)

    candidates = [
        zone
        for zone in zones
        if zone_matches(zone, ranges_by_zone, country, postcode)
    ]
    if not candidates:
        return None
    candidates.sort(key=lambda zone: (len(zone["postcode_start"]), len(zone["postcode_end"])), reverse=True)
    return candidates[0]


def active_rate_card(rate_cards: list[dict[str, Any]], service_id: str, billing_time: str) -> dict[str, Any] | None:
    matched = [
        card
        for card in rate_cards
        if card["service_instance_id"] == service_id
        and card["status"] == "active"
        and is_effective(card, billing_time)
    ]
    if not matched:
        return None
    matched.sort(key=lambda card: card["effective_start"], reverse=True)
    return matched[0]


def active_product_rate_card(rate_cards: list[dict[str, Any]], product_id: str, billing_time: str) -> dict[str, Any] | None:
    matched = [
        card
        for card in rate_cards
        if card["product_id"] == product_id
        and card["status"] == "active"
        and is_effective(card, billing_time)
    ]
    if not matched:
        return None
    matched.sort(key=lambda card: card["effective_start"], reverse=True)
    return matched[0]


def is_effective(item: dict[str, Any], billing_time: str) -> bool:
    if item.get("effective_start", "") > billing_time:
        return False
    effective_end = item.get("effective_end") or ""
    return not effective_end or billing_time <= effective_end


def active_fuel_rule(rules: list[dict[str, Any]], target_type: str, target_card_id: str, billing_time: str) -> dict[str, Any] | None:
    matched = [
        rule
        for rule in rules
        if rule["target_type"] == target_type
        and rule["target_card_id"] == target_card_id
        and rule["status"] == "active"
        and is_effective(rule, billing_time)
    ]
    if not matched:
        return None
    matched.sort(key=lambda rule: rule["effective_start"], reverse=True)
    return matched[0]


def fuel_cost_item(cost_items_by_id: dict[str, Any]) -> dict[str, Any] | None:
    for item in cost_items_by_id.values():
        if item.get("name") == "燃油费":
            return item
    return cost_items_by_id.get("ci-fuel-surcharge")


def overlap_quantity(total: float, start: float, end: float) -> float:
    upper = min(total, end)
    lower = min(total, start)
    return max(0.0, upper - lower)


def round_step(quantity: float, step: float) -> float:
    effective_step = step if step > 0 else 1
    return math.ceil(quantity / effective_step)


def consolidation_indexes(
    consolidation_links: list[dict[str, Any]],
) -> tuple[dict[tuple[str, str], str], dict[tuple[str, str], set[str]], dict[tuple[str, str, str], float]]:
    by_service_reference: dict[tuple[str, str], str] = {}
    references_by_group: dict[tuple[str, str], set[str]] = {}
    charge_values_by_group: dict[tuple[str, str, str], float] = {}
    for row in consolidation_links:
        service_id = str(row.get("service_instance_id") or "").strip()
        reference_no = str(row.get("reference_no") or "").strip()
        consolidation_no = str(row.get("consolidation_no") or "").strip()
        if not service_id or not consolidation_no:
            continue
        if reference_no:
            by_service_reference[(service_id, reference_no)] = consolidation_no
            references_by_group.setdefault((service_id, consolidation_no), set()).add(reference_no)
        if row.get("consolidation_charge_value") is not None:
            cost_item_id = str(row.get("consolidation_cost_item_id") or "").strip()
            charge_values_by_group[(service_id, consolidation_no, cost_item_id)] = float(row["consolidation_charge_value"])
    return by_service_reference, references_by_group, charge_values_by_group


def is_allocated_method(method: str) -> bool:
    return method == "allocated" or method.startswith("allocated_")


def normalize_allocated_method(method: str) -> str:
    return "allocated_fixed" if method == "allocated" else method


def order_basis_quantity(order: dict[str, Any], element_code: str, owner: dict[str, Any]) -> tuple[float, dict[str, Any]]:
    weight_info = billing_weight_info(order, owner)
    return charge_value(order, element_code, weight_info), weight_info


def consolidated_group_context(
    order: dict[str, Any],
    service_instance_id: str,
    all_orders: list[dict[str, Any]],
    by_service_reference: dict[tuple[str, str], str],
    references_by_group: dict[tuple[str, str], set[str]],
) -> tuple[str, list[dict[str, Any]], str]:
    reference_no = str(order.get("reference_no") or "").strip()
    if not reference_no:
        return "", [], "订单未填写参考单号"
    consolidation_no = by_service_reference.get((service_instance_id, reference_no), "")
    if not consolidation_no:
        return "", [], f"未找到服务单元对应的合单映射；参考单号={reference_no}"
    member_references = references_by_group.get((service_instance_id, consolidation_no), set())
    if not member_references:
        return consolidation_no, [], f"合单号 {consolidation_no} 没有可参与分摊的参考单号"
    orders: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    current_order_id = str(order.get("id") or "")
    if reference_no in member_references:
        orders.append(order)
        if current_order_id:
            seen_ids.add(current_order_id)
    for candidate in all_orders:
        candidate_id = str(candidate.get("id") or "")
        if candidate_id and candidate_id in seen_ids:
            continue
        if str(candidate.get("reference_no") or "").strip() not in member_references:
            continue
        orders.append(candidate)
        if candidate_id:
            seen_ids.add(candidate_id)
    return consolidation_no, orders, ""


def calculate_allocated_cost(
    line: dict[str, Any],
    order: dict[str, Any],
    cost_item: dict[str, Any],
    charge_element: dict[str, Any],
    allocation_element: dict[str, Any],
    owner: dict[str, Any],
    allocation_service_id: str,
    allocation_service_name: str,
    all_orders: list[dict[str, Any]],
    by_service_reference: dict[tuple[str, str], str],
    references_by_group: dict[tuple[str, str], set[str]],
    charge_values_by_group: dict[tuple[str, str, str], float],
) -> tuple[float, float, str]:
    current_quantity, current_weight_info = order_basis_quantity(order, allocation_element["code"], owner)
    consolidation_no, grouped_orders, reason = consolidated_group_context(
        order,
        allocation_service_id,
        all_orders,
        by_service_reference,
        references_by_group,
    )
    if not grouped_orders:
        return 0, current_quantity, reason or "未找到可参与均摊的订单"
    method = normalize_allocated_method(str(line["billing_method"]))
    start = float(line["element_start"])
    end = float(line["element_end"])
    group_key = (allocation_service_id, consolidation_no, str(line["cost_item_id"]))
    if method == "allocated_fixed":
        consolidation_amount = round(float(line["price"]), 2)
        charge_quantity = 1.0
        charge_explanation = f"均摊固定，总金额{consolidation_amount:g}"
    else:
        legacy_group_key = (allocation_service_id, consolidation_no, "")
        if group_key not in charge_values_by_group and legacy_group_key not in charge_values_by_group:
            return 0, current_quantity, f"合单号 {consolidation_no} 缺少费用项“{cost_item['name']}”的合单计费要素值"
        charge_quantity = float(
            charge_values_by_group[group_key]
            if group_key in charge_values_by_group
            else charge_values_by_group[legacy_group_key]
        )
        synthetic_line = {**line, "billing_method": method.replace("allocated_", "")}
        consolidation_amount, _, charge_explanation = calculate_line_cost(
            synthetic_line,
            charge_quantity,
            order,
            None,
        )
        if consolidation_amount <= 0:
            return 0, current_quantity, f"合单号 {consolidation_no} 合单{charge_element['name']}数量{charge_quantity:g}；{charge_explanation}"
    total_quantity = 0.0
    for member in grouped_orders:
        member_quantity, _ = order_basis_quantity(member, allocation_element["code"], owner)
        total_quantity += member_quantity
    total_quantity = round(total_quantity, 4)
    if total_quantity <= 0:
        return 0, current_quantity, f"合单号 {consolidation_no} 的分摊基数合计为0，无法均摊"
    if current_quantity <= 0:
        return 0, current_quantity, f"当前订单分摊基数为0，合单号 {consolidation_no} 不分摊"
    allocated = round(consolidation_amount * current_quantity / total_quantity, 2)
    detail = billing_weight_explanation(current_weight_info) if allocation_element["code"] == "weight" else ""
    return (
        allocated,
        current_quantity,
        (
            f"{charge_explanation}；均摊单元{allocation_service_name}，"
            f"合单号{consolidation_no}，参考单号{str(order.get('reference_no') or '').strip()}，"
            f"合单{charge_element['name']}数量{charge_quantity:g}，"
            f"按{allocation_element['name']}分摊，当前分摊基数{current_quantity:g}，"
            f"合计分摊基数{total_quantity:g}，共{len(grouped_orders)}票{detail}"
        ),
    )


def calculate_line_cost(
    line: dict[str, Any],
    quantity: float,
    order: dict[str, Any],
    billing_weight: dict[str, Any] | None = None,
) -> tuple[float, float, str]:
    start = float(line["element_start"])
    end = float(line["element_end"])
    method = line["billing_method"]
    if method == "flat":
        method = "fixed"
    price = float(line["price"])
    step = float(line["step"] or 0)

    if method == "conditional_fixed":
        condition = str(line.get("condition_expression") or "")
        if not condition:
            return 0, 0, "条件计费未命中"
        if not evaluate_condition(condition, order, billing_weight):
            return 0, 0, "条件计费未命中"
        return round(price, 2), 1, f"条件计费命中：{condition}"

    if method == "first":
        if quantity <= start:
            return 0, 0, "未超过首重起点"
        return round(price, 2), 1, f"首重计费，首重区间({start:g}, {end:g}]"

    if not (start < quantity <= end):
        return 0, 0, "未命中区间"

    if method == "fixed":
        return round(price, 2), 1, f"固定计费命中区间({start:g}, {end:g}]"

    if method == "continued":
        continued_qty = max(0.0, quantity - start)
        units = round_step(continued_qty, step)
        return round(units * price, 2), units, f"续重计费，超出{start:g}部分{continued_qty:g}，步长{step or 1:g}"

    units = round_step(quantity, step)
    return round(units * price, 2), units, f"单价计费命中区间({start:g}, {end:g}]，数量{quantity:g}，步长{step or 1:g}"


def calculate_revenue(
    pricing_type: str,
    config: dict[str, Any],
    total_cost: float,
    order: dict[str, Any],
    billing_weight: dict[str, Any] | None = None,
) -> float:
    if pricing_type == "fixed":
        return float(config.get("amount") or 0)
    if pricing_type == "cost_plus_amount":
        return total_cost + float(config.get("amount") or 0)
    if pricing_type == "cost_plus_margin":
        margin = float(config.get("margin_rate") or 0)
        if margin >= 1:
            margin = margin / 100
        return total_cost / (1 - margin) if margin < 1 else total_cost
    if pricing_type == "tier_price":
        unit = str(config.get("unit") or "weight")
        quantity = charge_value(order, unit, billing_weight)
        for tier in config.get("tiers") or []:
            start = float(tier.get("min") or 0)
            end = math.inf if tier.get("max") in (None, "") else float(tier.get("max"))
            if start < quantity <= end:
                return float(tier.get("price") or 0)
        return 0
    return total_cost


def add_fuel_bucket(
    buckets: dict[tuple[str, ...], dict[str, Any]],
    key: tuple[str, ...],
    segment_template: dict[str, Any],
    rule: dict[str, Any],
    fuel_item: dict[str, Any],
    currency_code: str,
    exchange_rate: float,
    source_item_name: str,
    source_original_cost: float,
) -> None:
    percentage = float(rule.get("percentage") or 0)
    original_fuel = round(source_original_cost * percentage / 100, 2)
    if original_fuel <= 0:
        return
    base_fuel = round(original_fuel * exchange_rate, 2)
    bucket = buckets.setdefault(
        key,
        {
            **segment_template,
            "cost_item_id": fuel_item["id"],
            "cost_item_name": fuel_item["name"],
            "currency_code": currency_code,
            "original_cost": 0.0,
            "exchange_rate": exchange_rate,
            "cost": 0.0,
            "sources": [],
            "percentage": percentage,
        },
    )
    bucket["original_cost"] = round(float(bucket["original_cost"]) + original_fuel, 2)
    bucket["cost"] = round(float(bucket["cost"]) + base_fuel, 2)
    bucket["sources"].append(f"{source_item_name}{source_original_cost:.2f}{currency_code}")


def fuel_segments_from_buckets(buckets: dict[tuple[str, ...], dict[str, Any]]) -> list[SegmentCost]:
    segments: list[SegmentCost] = []
    for bucket in buckets.values():
        sources = "、".join(bucket.pop("sources"))
        percentage = bucket.pop("percentage")
        segments.append(
            SegmentCost(
                **bucket,
                billing_method="fuel",
                explanation=f"燃油费{percentage:g}%，来源：{sources}；原币燃油{bucket['original_cost']:.2f}{bucket['currency_code']}，折人民币{bucket['cost']:.2f}",
            )
        )
    return segments


def calculate_product_rate_card_revenue(
    order: dict[str, Any],
    product: dict[str, Any],
    billing_time: str,
    services_by_id: dict[str, dict[str, Any]],
    zones_by_id: dict[str, dict[str, Any]],
    ranges_by_zone: dict[str, list[dict[str, Any]]],
    product_rate_cards: list[dict[str, Any]],
    product_rate_card_lines: list[dict[str, Any]],
    cost_items_by_id: dict[str, dict[str, Any]],
    charge_elements_by_id: dict[str, dict[str, Any]],
    currencies_by_code: dict[str, dict[str, Any]],
    fuel_surcharge_rules: list[dict[str, Any]],
    all_orders: list[dict[str, Any]],
    consolidation_links: list[dict[str, Any]],
) -> tuple[float, list[SegmentCost]]:
    card = active_product_rate_card(product_rate_cards, product["id"], billing_time)
    if not card:
        return 0, [
            SegmentCost(
                sequence=1,
                service_instance_id=product["id"],
                service_name=product["name"],
                module="收入",
                supplier="产品价卡",
                node_type="revenue",
                cost=0,
                explanation="未找到当前计费时间有效的产品价卡",
            )
        ]
    lines = [
        line
        for line in product_rate_card_lines
        if line["product_rate_card_id"] == card["id"]
        and zone_matches(zones_by_id.get(line["origin_zone_id"]), ranges_by_zone, order["origin_country"], order["origin_postcode"])
        and zone_matches(zones_by_id.get(line["destination_zone_id"]), ranges_by_zone, order["destination_country"], order["destination_postcode"])
    ]
    if not lines:
        return 0, [
            SegmentCost(
                sequence=1,
                service_instance_id=product["id"],
                service_name=product["name"],
                module="收入",
                supplier="产品价卡",
                node_type="revenue",
                rate_card_id=card["id"],
                rate_card_name=card["name"],
                cost=0,
                explanation="产品价卡没有覆盖当前起终点邮编的分区明细",
            )
        ]
    revenue = 0.0
    segments: list[SegmentCost] = []
    fuel_buckets: dict[tuple[str, ...], dict[str, Any]] = {}
    fuel_rule = active_fuel_rule(fuel_surcharge_rules, "product", card["id"], billing_time)
    fuel_item = fuel_cost_item(cost_items_by_id)
    product_billing_weight = billing_weight_info(order, product)
    by_service_reference, references_by_group, charge_values_by_group = consolidation_indexes(consolidation_links)
    skipped_explanations: list[str] = []
    for line in lines:
        element = charge_elements_by_id[line["charge_element_id"]]
        cost_item = cost_items_by_id[line["cost_item_id"]]
        line_origin_zone = zones_by_id.get(line["origin_zone_id"])
        line_destination_zone = zones_by_id.get(line["destination_zone_id"])
        quantity = charge_value(order, element["code"], product_billing_weight)
        if is_allocated_method(str(line["billing_method"])):
            allocation_service_id = str(line.get("service_instance_id") or "").strip()
            allocation_service = services_by_id.get(allocation_service_id)
            if not allocation_service:
                skipped_explanations.append(f"{cost_item['name']} / {element['name']} 缺少均摊单元，无法均摊计费")
                continue
            allocation_element = charge_elements_by_id.get(line.get("allocation_charge_element_id") or line["charge_element_id"], element)
            cost, billable_quantity, explanation = calculate_allocated_cost(
                line,
                order,
                cost_item,
                element,
                allocation_element,
                product,
                allocation_service_id,
                allocation_service["name"],
                all_orders,
                by_service_reference,
                references_by_group,
                charge_values_by_group,
            )
        else:
            cost, billable_quantity, explanation = calculate_line_cost(line, quantity, order, product_billing_weight)
        if cost <= 0:
            skipped_explanations.append(f"{cost_item['name']} / {element['name']} 数量{quantity:g}{billing_weight_explanation(product_billing_weight) if element['code'] == 'weight' else ''}；{explanation}")
            continue
        currency = currencies_by_code.get(line["currency_code"], {"rate_to_base": 1})
        exchange_rate = float(currency.get("rate_to_base") or 1)
        base_revenue = round(cost * exchange_rate, 2)
        revenue += base_revenue
        segments.append(
            SegmentCost(
                sequence=len(segments) + 1,
                service_instance_id=product["id"],
                service_name=product["name"],
                module="收入",
                supplier="产品价卡",
                node_type="revenue",
                rate_card_id=card["id"],
                rate_card_name=card["name"],
                cost_item_id=cost_item["id"],
                cost_item_name=cost_item["name"],
                origin_zone_name=line_origin_zone["name"] if line_origin_zone else None,
                destination_zone_name=line_destination_zone["name"] if line_destination_zone else None,
                charge_element_code=element["code"],
                charge_element_name=element["name"],
                billing_method=line["billing_method"],
                currency_code=line["currency_code"],
                original_cost=round(cost, 2),
                exchange_rate=exchange_rate,
                interval_start=float(line["element_start"]),
                interval_end=float(line["element_end"]),
                billable_quantity=round(billable_quantity, 4),
                price=float(line["price"]),
                cost=base_revenue,
                explanation=f"产品价卡：{explanation}{billing_weight_explanation(product_billing_weight) if element['code'] == 'weight' else ''}；原币收入{cost:.2f}{line['currency_code']}，折人民币{base_revenue:.2f}",
            )
        )
        if line.get("fuel_surcharge_enabled") and fuel_rule and fuel_item:
            add_fuel_bucket(
                fuel_buckets,
                (product["id"], card["id"], fuel_item["id"], line["currency_code"]),
                {
                    "sequence": 9000,
                    "service_instance_id": product["id"],
                    "service_name": product["name"],
                    "module": "收入",
                    "supplier": "产品价卡",
                    "node_type": "revenue",
                    "rate_card_id": card["id"],
                    "rate_card_name": card["name"],
                },
                fuel_rule,
                fuel_item,
                line["currency_code"],
                exchange_rate,
                f"{cost_item['name']}",
                cost,
            )
    if not segments:
        return 0, [
            SegmentCost(
                sequence=1,
                service_instance_id=product["id"],
                service_name=product["name"],
                module="收入",
                supplier="产品价卡",
                node_type="revenue",
                rate_card_id=card["id"],
                rate_card_name=card["name"],
                cost=0,
                explanation="；".join(skipped_explanations[:5]) if skipped_explanations else "产品价卡没有命中当前计费要素区间",
            )
        ]
    fuel_segments = fuel_segments_from_buckets(fuel_buckets)
    if fuel_segments:
        for fuel_segment in fuel_segments:
            fuel_segment.sequence = len(segments) + 1
            revenue += fuel_segment.cost
            segments.append(fuel_segment)
    return round(revenue, 2), segments


def pricing_summary_segment(product: dict[str, Any], revenue: float, explanation: str) -> SegmentCost:
    return SegmentCost(
        sequence=1,
        service_instance_id=product["id"],
        service_name=product["name"],
        module="收入",
        supplier="产品定价",
        node_type="revenue",
        cost=revenue,
        explanation=explanation,
    )


def service_zero_segment(
    sequence: int,
    service: dict[str, Any],
    explanation: str,
    group: dict[str, Any] | None = None,
) -> SegmentCost:
    return SegmentCost(
        sequence=sequence,
        service_instance_id=service["id"],
        service_name=service["name"],
        module=service["module"],
        supplier=service["supplier"],
        node_type="service_group_member" if group else "service_instance",
        service_group_id=group["id"] if group else None,
        service_group_name=group["name"] if group else None,
        cost=0,
        explanation=explanation,
    )


def calculate_service_segments(
    sequence: int,
    service: dict[str, Any],
    order: dict[str, Any],
    billing_time: str,
    origin_zone: dict[str, Any] | None,
    destination_zone: dict[str, Any] | None,
    zones_by_id: dict[str, dict[str, Any]],
    ranges_by_zone: dict[str, list[dict[str, Any]]],
    rate_cards: list[dict[str, Any]],
    rate_card_lines: list[dict[str, Any]],
    cost_items_by_id: dict[str, dict[str, Any]],
    charge_elements_by_id: dict[str, dict[str, Any]],
    currencies_by_code: dict[str, dict[str, Any]],
    fuel_surcharge_rules: list[dict[str, Any]],
    all_orders: list[dict[str, Any]],
    consolidation_links: list[dict[str, Any]],
    group: dict[str, Any] | None = None,
    explanation_prefix: str = "",
) -> tuple[list[SegmentCost], float]:
    origin_has_zone = any(zone_matches(zone, ranges_by_zone, order["origin_country"], order["origin_postcode"]) for zone in zones_by_id.values())
    destination_has_zone = any(zone_matches(zone, ranges_by_zone, order["destination_country"], order["destination_postcode"]) for zone in zones_by_id.values())
    if not origin_has_zone or not destination_has_zone:
        return [service_zero_segment(sequence, service, f"{explanation_prefix}起点或终点分区未匹配，不计算该服务成本", group)], 0

    card = active_rate_card(rate_cards, service["id"], billing_time)
    if not card:
        return [service_zero_segment(sequence, service, f"{explanation_prefix}未找到当前计费时间有效的成本价卡", group)], 0

    lines = [
        line
        for line in rate_card_lines
        if line["rate_card_id"] == card["id"]
        and zone_matches(zones_by_id.get(line["origin_zone_id"]), ranges_by_zone, order["origin_country"], order["origin_postcode"])
        and zone_matches(zones_by_id.get(line["destination_zone_id"]), ranges_by_zone, order["destination_country"], order["destination_postcode"])
    ]
    lines.sort(key=lambda line: (line["cost_item_id"], line["charge_element_id"], line["element_start"]))

    if not lines:
        return [service_zero_segment(sequence, service, f"{explanation_prefix}价卡没有覆盖当前起终点邮编的分区明细", group)], 0

    segments: list[SegmentCost] = []
    skipped_explanations: list[str] = []
    fuel_buckets: dict[tuple[str, ...], dict[str, Any]] = {}
    fuel_rule = active_fuel_rule(fuel_surcharge_rules, "cost", card["id"], billing_time)
    fuel_item = fuel_cost_item(cost_items_by_id)
    service_billing_weight = billing_weight_info(order, service)
    by_service_reference, references_by_group, charge_values_by_group = consolidation_indexes(consolidation_links)
    service_cost = 0.0
    for line in lines:
        element = charge_elements_by_id[line["charge_element_id"]]
        cost_item = cost_items_by_id[line["cost_item_id"]]
        line_origin_zone = zones_by_id.get(line["origin_zone_id"])
        line_destination_zone = zones_by_id.get(line["destination_zone_id"])
        quantity = charge_value(order, element["code"], service_billing_weight)
        if is_allocated_method(str(line["billing_method"])):
            allocation_element = charge_elements_by_id.get(line.get("allocation_charge_element_id") or line["charge_element_id"], element)
            cost, billable_quantity, explanation = calculate_allocated_cost(
                line,
                order,
                cost_item,
                element,
                allocation_element,
                service,
                service["id"],
                service["name"],
                all_orders,
                by_service_reference,
                references_by_group,
                charge_values_by_group,
            )
        else:
            cost, billable_quantity, explanation = calculate_line_cost(line, quantity, order, service_billing_weight)
        if cost <= 0:
            skipped_explanations.append(f"{cost_item['name']} / {element['name']} 数量{quantity:g}{billing_weight_explanation(service_billing_weight) if element['code'] == 'weight' else ''}：{explanation}")
            continue
        currency = currencies_by_code.get(line["currency_code"], {"rate_to_base": 1})
        exchange_rate = float(currency.get("rate_to_base") or 1)
        base_cost = round(cost * exchange_rate, 2)
        service_cost += base_cost
        segments.append(
            SegmentCost(
                sequence=sequence,
                service_instance_id=service["id"],
                service_name=service["name"],
                module=service["module"],
                supplier=service["supplier"],
                node_type="service_group_member" if group else "service_instance",
                service_group_id=group["id"] if group else None,
                service_group_name=group["name"] if group else None,
                rate_card_id=card["id"],
                rate_card_name=card["name"],
                cost_item_id=cost_item["id"],
                cost_item_name=cost_item["name"],
                origin_zone_name=line_origin_zone["name"] if line_origin_zone else None,
                destination_zone_name=line_destination_zone["name"] if line_destination_zone else None,
                charge_element_code=element["code"],
                charge_element_name=element["name"],
                billing_method=line["billing_method"],
                currency_code=line["currency_code"],
                original_cost=round(cost, 2),
                exchange_rate=exchange_rate,
                interval_start=float(line["element_start"]),
                interval_end=float(line["element_end"]),
                billable_quantity=round(billable_quantity, 4),
                price=float(line["price"]),
                cost=base_cost,
                explanation=f"{explanation_prefix}{explanation}{billing_weight_explanation(service_billing_weight) if element['code'] == 'weight' else ''}；原币成本{cost:.2f}{line['currency_code']}，折人民币{base_cost:.2f}",
            )
        )
        if line.get("fuel_surcharge_enabled") and fuel_rule and fuel_item:
            add_fuel_bucket(
                fuel_buckets,
                (service["id"], card["id"], fuel_item["id"], line["currency_code"]),
                {
                    "sequence": sequence,
                    "service_instance_id": service["id"],
                    "service_name": service["name"],
                    "module": service["module"],
                    "supplier": service["supplier"],
                    "node_type": "service_group_member" if group else "service_instance",
                    "service_group_id": group["id"] if group else None,
                    "service_group_name": group["name"] if group else None,
                    "rate_card_id": card["id"],
                    "rate_card_name": card["name"],
                },
                fuel_rule,
                fuel_item,
                line["currency_code"],
                exchange_rate,
                f"{cost_item['name']}",
                cost,
            )

    if not segments:
        detail = "；".join(skipped_explanations[:5]) if skipped_explanations else "没有命中可计费明细"
        return [service_zero_segment(sequence, service, f"{explanation_prefix}{detail}", group)], 0

    fuel_segments = fuel_segments_from_buckets(fuel_buckets)
    if fuel_segments:
        for fuel_segment in fuel_segments:
            service_cost += fuel_segment.cost
            segments.append(fuel_segment)

    return segments, round(service_cost, 2)


def build_result(
    order: dict[str, Any],
    product: dict[str, Any],
    services: list[dict[str, Any]],
    zones: list[dict[str, Any]],
    zone_ranges: list[dict[str, Any]],
    rate_cards: list[dict[str, Any]],
    rate_card_lines: list[dict[str, Any]],
    cost_items_by_id: dict[str, dict[str, Any]],
    charge_elements_by_id: dict[str, dict[str, Any]],
    currencies_by_code: dict[str, dict[str, Any]],
    service_groups_by_id: dict[str, dict[str, Any]] | None = None,
    service_group_members: list[dict[str, Any]] | None = None,
    product_rate_cards: list[dict[str, Any]] | None = None,
    product_rate_card_lines: list[dict[str, Any]] | None = None,
    fuel_surcharge_rules: list[dict[str, Any]] | None = None,
    service_group_daily_usage: list[dict[str, Any]] | None = None,
    all_orders: list[dict[str, Any]] | None = None,
    consolidation_links: list[dict[str, Any]] | None = None,
    offline_costs: list[dict[str, Any]] | None = None,
    actual_revenue_rules: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    billing_time = parse_time(order["created_at"])
    usage_date = billing_time.split(" ", 1)[0]
    origin_zone = find_zone(zones, zone_ranges, order["origin_country"], order["origin_postcode"])
    destination_zone = find_zone(zones, zone_ranges, order["destination_country"], order["destination_postcode"])
    zones_by_id = {zone["id"]: zone for zone in zones}
    ranges_by_zone = ranges_by_zone_id(zone_ranges)

    segments: list[SegmentCost] = []
    total_cost = 0.0

    services_by_id = {service["id"]: service for service in services}
    groups_by_id = service_groups_by_id or {}
    members_by_group: dict[str, list[dict[str, Any]]] = {}
    for member in service_group_members or []:
        members_by_group.setdefault(member["service_group_id"], []).append(member)
    for members in members_by_group.values():
        members.sort(key=lambda item: (int(item.get("priority") or 100), item["service_instance_id"]))
    capacity_usage: dict[tuple[str, str, str], float] = {}
    for usage in service_group_daily_usage or []:
        key = (usage["service_group_id"], usage["service_group_member_id"], usage["usage_date"])
        capacity_usage[key] = float(usage.get("used_weight") or 0)
    capacity_allocations: list[dict[str, Any]] = []
    all_orders = all_orders or []
    consolidation_links = consolidation_links or []
    offline_costs = offline_costs or []
    actual_revenue_rules = actual_revenue_rules or []

    legacy_service_ids = product.get("service_instance_ids") or [service["id"] for service in services]
    nodes = product.get("nodes") or [{"type": "service_instance", "id": service_id} for service_id in legacy_service_ids]
    previous_service_id = ""

    for node_index, node in enumerate(nodes, start=1):
        if node.get("type") == "service_group":
            group = groups_by_id.get(node.get("id"))
            if not group:
                segments.append(
                    SegmentCost(
                        sequence=node_index,
                        service_instance_id=str(node.get("id") or ""),
                        service_name="未知服务组",
                        module="服务组",
                        supplier="",
                        node_type="service_group",
                        service_group_id=str(node.get("id") or ""),
                        cost=0,
                        explanation="产品节点引用的服务组不存在",
                    )
                )
                continue
            all_members = members_by_group.get(group["id"], [])
            strategy = group.get("selection_strategy") or "priority"
            density_info = order_density_info(order)
            if strategy == "density_ratio":
                if not density_info["valid"]:
                    segments.append(
                        SegmentCost(
                            sequence=node_index,
                            service_instance_id=group["id"],
                            service_name=group["name"],
                            module=group["module"],
                            supplier="",
                            node_type="service_group",
                            service_group_id=group["id"],
                            service_group_name=group["name"],
                            cost=0,
                            explanation=(
                                f"服务组“{group['name']}”按泡比分配，但订单无法计算kg/CBM；"
                                f"w={density_info['w']:g}kg，尺寸{density_info['a']:g}*{density_info['b']:g}*{density_info['c']:g}cm"
                            ),
                        )
                    )
                    continue
                density = float(density_info["density"])
                candidates = [
                    member
                    for member in all_members
                    if float(member.get("density_start") or 0) < density <= float(member.get("density_end") or 0)
                ]
            elif strategy == "daily_capacity":
                order_weight = order_actual_weight(order)
                upstream_candidates = [
                    member
                    for member in all_members
                    if not member.get("upstream_service_instance_id") or member["upstream_service_instance_id"] == previous_service_id
                ]
                candidates = []
                if order_weight > 0:
                    for member in upstream_candidates:
                        capacity = float(member.get("daily_capacity_kg") or 0)
                        used = capacity_usage.get((group["id"], member["id"], usage_date), 0.0)
                        if capacity > 0 and used + order_weight <= capacity:
                            candidates.append(member)
            else:
                candidates = [
                    member
                    for member in all_members
                    if not member.get("upstream_service_instance_id") or member["upstream_service_instance_id"] == previous_service_id
                ]
            if not candidates:
                if strategy == "density_ratio":
                    explanation = (
                        f"服务组“{group['name']}”按泡比分配未命中成员；"
                        f"订单密度{density_info['density']:.2f}kg/CBM，"
                        f"体积{density_info['cbm']:.4f}CBM，w={density_info['w']:g}kg"
                    )
                elif strategy == "daily_capacity":
                    order_weight = order_actual_weight(order)
                    if order_weight <= 0:
                        explanation = f"服务组合“{group['name']}”按每天货量能力分配，但订单重量为0，无法分配"
                    else:
                        usage_parts = []
                        for member in all_members:
                            capacity = float(member.get("daily_capacity_kg") or 0)
                            used = capacity_usage.get((group["id"], member["id"], usage_date), 0.0)
                            usage_parts.append(f"{member['service_instance_id']} 已用{used:g}/{capacity:g}kg")
                        explanation = (
                            f"服务组合“{group['name']}”按每天货量能力分配未命中；"
                            f"本单重量{order_weight:g}kg，当前日期{usage_date}，容量不足或未配置能力；"
                            f"{'；'.join(usage_parts)}"
                        )
                else:
                    explanation = f"服务组没有符合上游依赖的候选成员；当前上游服务实例：{previous_service_id or '无'}"
                segments.append(
                    SegmentCost(
                        sequence=node_index,
                        service_instance_id=group["id"],
                        service_name=group["name"],
                        module=group["module"],
                        supplier="",
                        node_type="service_group",
                        service_group_id=group["id"],
                        service_group_name=group["name"],
                        cost=0,
                        explanation=explanation,
                    )
                )
                continue
            selected_member = candidates[0]
            selected_service = services_by_id.get(selected_member["service_instance_id"])
            if not selected_service:
                segments.append(
                    SegmentCost(
                        sequence=node_index,
                        service_instance_id=selected_member["service_instance_id"],
                        service_name="未知服务实例",
                        module=group["module"],
                        supplier="",
                        node_type="service_group_member",
                        service_group_id=group["id"],
                        service_group_name=group["name"],
                        cost=0,
                        explanation="服务组成员引用的服务实例不存在",
                    )
                )
                continue
            filtered_count = len(all_members) - len(candidates)
            if strategy == "density_ratio":
                prefix = (
                    f"服务组“{group['name']}”按泡比分配选择“{selected_service['name']}”，"
                    f"订单密度{density_info['density']:.2f}kg/CBM，"
                    f"成员区间({float(selected_member.get('density_start') or 0):g}, {float(selected_member.get('density_end') or 0):g}]，"
                    f"排除{filtered_count}个未命中候选；"
                )
            else:
                prefix = f"服务组“{group['name']}”按优先级选择“{selected_service['name']}”，排除{filtered_count}个上游不匹配候选；"
            if strategy == "daily_capacity":
                order_weight = order_actual_weight(order)
                capacity = float(selected_member.get("daily_capacity_kg") or 0)
                key = (group["id"], selected_member["id"], usage_date)
                used_before = capacity_usage.get(key, 0.0)
                used_after = used_before + order_weight
                capacity_usage[key] = used_after
                capacity_allocations.append(
                    {
                        "service_group_id": group["id"],
                        "service_group_member_id": selected_member["id"],
                        "usage_date": usage_date,
                        "used_weight": order_weight,
                    }
                )
                prefix = (
                    f"服务组合“{group['name']}”按每天货量能力选择“{selected_service['name']}”，"
                    f"本单重量{order_weight:g}kg，成员能力{capacity:g}kg/天，"
                    f"计算前已用{used_before:g}kg，计算后已用{used_after:g}kg；"
                )
            service_segments, service_cost = calculate_service_segments(
                node_index,
                selected_service,
                order,
                billing_time,
                origin_zone,
                destination_zone,
                zones_by_id,
                ranges_by_zone,
                rate_cards,
                rate_card_lines,
                cost_items_by_id,
                charge_elements_by_id,
                currencies_by_code,
                fuel_surcharge_rules or [],
                all_orders,
                consolidation_links,
                group=group,
                explanation_prefix=prefix,
            )
            segments.extend(service_segments)
            total_cost += service_cost
            previous_service_id = selected_service["id"]
            continue

        service = services_by_id.get(node.get("id"))
        if not service:
            continue
        service_segments, service_cost = calculate_service_segments(
            node_index,
            service,
            order,
            billing_time,
            origin_zone,
            destination_zone,
            zones_by_id,
            ranges_by_zone,
            rate_cards,
            rate_card_lines,
            cost_items_by_id,
            charge_elements_by_id,
            currencies_by_code,
            fuel_surcharge_rules or [],
            all_orders,
            consolidation_links,
        )
        segments.extend(service_segments)
        total_cost += service_cost
        previous_service_id = service["id"]

    for offline_cost in offline_costs:
        if str(offline_cost.get("order_id") or "") != str(order.get("id") or ""):
            continue
        cost_item = cost_items_by_id.get(str(offline_cost.get("cost_item_id") or ""))
        if not cost_item:
            continue
        currency_code = str(offline_cost.get("currency_code") or "CNY")
        currency = currencies_by_code.get(currency_code, {"rate_to_base": 1})
        exchange_rate = float(currency.get("rate_to_base") or 1)
        original_cost = round(float(offline_cost.get("amount") or 0), 2)
        base_cost = round(original_cost * exchange_rate, 2)
        segments.append(
            SegmentCost(
                sequence=len(segments) + 1,
                service_instance_id="offline-cost",
                service_name="线下成本",
                module="线下成本",
                supplier="线下导入",
                node_type="offline_cost",
                cost_item_id=cost_item["id"],
                cost_item_name=cost_item["name"],
                billing_method="offline",
                currency_code=currency_code,
                original_cost=original_cost,
                exchange_rate=exchange_rate,
                billable_quantity=1,
                price=original_cost,
                cost=base_cost,
                explanation=f"线下成本导入，原币金额{original_cost:.2f}{currency_code}，折人民币{base_cost:.2f}",
            )
        )
        total_cost += base_cost

    total_cost = round(total_cost, 2)
    order_revenue_rules = [rule for rule in actual_revenue_rules if str(rule.get("order_id") or "") == str(order.get("id") or "")]
    if order_revenue_rules:
        revenue = 0.0
        revenue_segments = []
        for rule in order_revenue_rules:
            currency_code = str(rule.get("currency_code") or "CNY")
            currency = currencies_by_code.get(currency_code, {"rate_to_base": 1})
            exchange_rate = float(currency.get("rate_to_base") or 1)
            method = str(rule.get("billing_method") or "fixed")
            price = float(rule.get("price") or 0)
            element = charge_elements_by_id.get(str(rule.get("charge_element_id") or ""))
            quantity, weight_info = (1.0, {}) if method == "fixed" else order_basis_quantity(order, str(element["code"]), product)
            original_revenue = round(price * quantity, 2)
            base_revenue = round(original_revenue * exchange_rate, 2)
            revenue += base_revenue
            if method == "fixed":
                explanation = f"真实价格导入：固定计费{price:.2f}{currency_code}，折人民币{base_revenue:.2f}"
            else:
                weight_detail = billing_weight_explanation(weight_info) if element and element["code"] == "weight" else ""
                explanation = f"真实价格导入：{element['name']} {quantity:g} x {price:g}{currency_code} = {original_revenue:.2f}{currency_code}，折人民币{base_revenue:.2f}{weight_detail}"
            revenue_segments.append(
                SegmentCost(
                    sequence=len(revenue_segments) + 1,
                    service_instance_id="actual-revenue",
                    service_name="真实价格",
                    module="收入",
                    supplier="线下导入",
                    node_type="actual_revenue",
                    cost_item_name="实际收入",
                    charge_element_code=element["code"] if element else None,
                    charge_element_name=element["name"] if element else None,
                    billing_method=method,
                    currency_code=currency_code,
                    original_cost=original_revenue,
                    exchange_rate=exchange_rate,
                    billable_quantity=quantity,
                    price=price,
                    cost=base_revenue,
                    explanation=explanation,
                )
            )
        revenue = round(revenue, 2)
    else:
        pricing_config = product.get("pricing_rule_config") or {}
        if isinstance(pricing_config, str):
            pricing_config = loads(pricing_config, {})
        if product["pricing_rule_type"] == "product_rate_card":
            revenue, revenue_segments = calculate_product_rate_card_revenue(order, product, billing_time, services_by_id, zones_by_id, ranges_by_zone, product_rate_cards or [], product_rate_card_lines or [], cost_items_by_id, charge_elements_by_id, currencies_by_code, fuel_surcharge_rules or [], all_orders, consolidation_links)
        else:
            product_billing_weight = billing_weight_info(order, product)
            revenue = round(calculate_revenue(product["pricing_rule_type"], pricing_config, total_cost, order, product_billing_weight), 2)
            if product["pricing_rule_type"] == "cost_plus_margin":
                explanation = f"成本加毛利率，成本{total_cost:.2f}，毛利率{float(pricing_config.get('margin_rate') or 0):g}"
            elif product["pricing_rule_type"] == "cost_plus_amount":
                explanation = f"成本加固定加价，成本{total_cost:.2f}，加价{float(pricing_config.get('amount') or 0):g}"
            elif product["pricing_rule_type"] == "fixed":
                explanation = f"固定价，金额{revenue:.2f}"
            elif product["pricing_rule_type"] == "tier_price":
                explanation = f"产品阶梯价规则计算收入{billing_weight_explanation(product_billing_weight)}"
            else:
                explanation = "产品定价规则计算收入"
            revenue_segments = [pricing_summary_segment(product, revenue, explanation)]
    profit = round(revenue - total_cost, 2)
    margin_rate = round(profit / revenue, 4) if revenue else 0
    return {
        "segment_costs": [segment.model_dump() for segment in segments],
        "revenue_segments": [segment.model_dump() for segment in revenue_segments],
        "total_cost": total_cost,
        "revenue": revenue,
        "profit": profit,
        "margin_rate": margin_rate,
        "capacity_allocations": capacity_allocations,
    }
