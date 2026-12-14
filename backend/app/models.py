from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

PricingRuleType = Literal["fixed", "cost_plus_amount", "cost_plus_margin", "tier_price", "product_rate_card"]
BillingMethod = Literal["fixed", "unit", "first", "continued", "flat", "conditional_fixed", "allocated", "allocated_fixed", "allocated_unit", "allocated_first", "allocated_continued"]
ProductNodeType = Literal["service_instance", "service_group"]
ServiceGroupStrategy = Literal["priority", "lowest_cost", "fastest_sla", "density_ratio", "daily_capacity"]
UserRole = Literal["admin", "employee"]
FuelTargetType = Literal["cost", "product"]


class ProductNode(BaseModel):
    type: ProductNodeType
    id: str


class LoginIn(BaseModel):
    username: str
    password: str


class UserCreateIn(BaseModel):
    username: str
    display_name: str = ""
    role: UserRole = "employee"
    initial_password: str


class PasswordChangeIn(BaseModel):
    old_password: str
    new_password: str


class ProfileUpdateIn(BaseModel):
    display_name: str = ""


class User(BaseModel):
    id: str
    username: str
    display_name: str = ""
    role: UserRole
    status: str = "active"
    created_at: str | None = None


class AuthSession(BaseModel):
    token: str
    user: User


class CostItemIn(BaseModel):
    name: str
    category: str = ""
    status: str = "active"
    notes: str = ""


class CostItem(CostItemIn):
    id: str


class ZoneIn(BaseModel):
    name: str
    country: str = ""
    postcode_start: str = ""
    postcode_end: str = ""
    zone_type: str = "postcode"
    status: str = "active"
    notes: str = ""


class Zone(ZoneIn):
    id: str


class ZoneRangeIn(BaseModel):
    zone_id: str
    postcode_start: str = ""
    postcode_end: str = ""
    notes: str = ""


class ZoneRange(ZoneRangeIn):
    id: str


class ZoneRangeImportRow(BaseModel):
    zone_name: str
    country: str = "US"
    zone_type: str = "postcode"
    postcode_start: str = ""
    postcode_end: str = ""
    notes: str = ""


class ZoneImportResult(BaseModel):
    zones: list[Zone]
    zone_ranges: list[ZoneRange]
    created_zone_count: int = 0
    saved_range_count: int = 0


class ChargeElementIn(BaseModel):
    code: str
    name: str
    show_on_order: bool = True
    status: str = "active"
    notes: str = ""


class ChargeElement(ChargeElementIn):
    id: str


class CurrencyIn(BaseModel):
    code: str
    name: str
    rate_to_base: float = 1
    status: str = "active"
    notes: str = ""


class Currency(CurrencyIn):
    id: str


class ServiceSegmentIn(BaseModel):
    name: str
    status: str = "active"
    notes: str = ""


class ServiceSegment(ServiceSegmentIn):
    id: str


class ServiceInstanceIn(BaseModel):
    name: str
    module: str
    supplier: str
    use_billing_weight: bool = False
    dim_factor: int = 0
    status: str = "active"
    notes: str = ""

    @model_validator(mode="after")
    def validate_billing_weight(self) -> "ServiceInstanceIn":
        if self.use_billing_weight and self.dim_factor <= 0:
            raise ValueError("启用计费重时必须填写泡比")
        return self


class ServiceInstance(ServiceInstanceIn):
    id: str


class ServiceGroupIn(BaseModel):
    name: str
    module: str = "服务组"
    selection_strategy: ServiceGroupStrategy = "priority"
    status: str = "active"
    notes: str = ""


class ServiceGroup(ServiceGroupIn):
    id: str


class ServiceGroupMemberIn(BaseModel):
    service_group_id: str
    service_instance_id: str
    upstream_service_instance_id: str = ""
    density_start: float = 0
    density_end: float = 0
    daily_capacity_kg: float = 0
    priority: int = 100
    notes: str = ""


class ServiceGroupMember(ServiceGroupMemberIn):
    id: str


class RateCardIn(BaseModel):
    name: str
    service_instance_id: str
    effective_start: str
    effective_end: str
    status: str = "active"
    notes: str = ""


class RateCard(RateCardIn):
    id: str


class RateCardImportIn(BaseModel):
    header: RateCardIn
    lines: list[RateCardLineIn]


class RateCardLineIn(BaseModel):
    rate_card_id: str
    cost_item_id: str
    origin_zone_id: str
    destination_zone_id: str
    sla: str = ""
    charge_element_id: str
    allocation_charge_element_id: str = ""
    currency_code: str
    billing_method: BillingMethod
    condition_expression: str = ""
    fuel_surcharge_enabled: bool = False
    price: float = 0
    element_start: float = 0
    element_end: float = 0
    step: float = 0
    notes: str = ""


class RateCardLine(RateCardLineIn):
    id: str


class ProductRateCardIn(BaseModel):
    name: str
    product_id: str
    effective_start: str
    effective_end: str
    status: str = "active"
    notes: str = ""


class ProductRateCard(ProductRateCardIn):
    id: str


class ProductRateCardImportIn(BaseModel):
    header: ProductRateCardIn
    lines: list[ProductRateCardLineIn]


class ProductRateCardLineIn(BaseModel):
    product_rate_card_id: str
    cost_item_id: str
    origin_zone_id: str
    destination_zone_id: str
    sla: str = ""
    service_instance_id: str = ""
    charge_element_id: str
    allocation_charge_element_id: str = ""
    currency_code: str
    billing_method: BillingMethod
    condition_expression: str = ""
    fuel_surcharge_enabled: bool = False
    price: float = 0
    element_start: float = 0
    element_end: float = 0
    step: float = 0
    notes: str = ""


class ProductRateCardLine(ProductRateCardLineIn):
    id: str


class FuelSurchargeRuleIn(BaseModel):
    target_type: FuelTargetType
    target_card_id: str
    cost_item_id: str = ""
    percentage: float = 0
    effective_start: str
    effective_end: str = ""
    status: str = "active"
    notes: str = ""


class FuelSurchargeRule(FuelSurchargeRuleIn):
    id: str


class ConsolidationLinkIn(BaseModel):
    service_instance_id: str
    reference_no: str = ""
    consolidation_no: str
    consolidation_cost_item_id: str = ""
    consolidation_charge_value: float | None = None


class ConsolidationLink(ConsolidationLinkIn):
    id: str


class ConsolidationCostValue(BaseModel):
    id: str
    service_instance_id: str
    consolidation_no: str
    cost_item_id: str
    charge_value: float


class ConsolidationImportResult(BaseModel):
    links: list[ConsolidationLink]
    charge_values: list[ConsolidationCostValue]
    saved_link_count: int
    saved_charge_value_count: int


class ProductIn(BaseModel):
    name: str
    region: str = ""
    service_instance_ids: list[str] = Field(default_factory=list)
    nodes: list[ProductNode] = Field(default_factory=list)
    pricing_rule_type: PricingRuleType
    pricing_rule_config: dict[str, Any] = Field(default_factory=dict)
    use_billing_weight: bool = False
    dim_factor: int = 0
    status: str = "active"
    notes: str = ""

    @model_validator(mode="after")
    def validate_billing_weight(self) -> "ProductIn":
        if self.use_billing_weight and self.dim_factor <= 0:
            raise ValueError("启用计费重时必须填写泡比")
        return self


class Product(ProductIn):
    id: str


class OrderIn(BaseModel):
    customer_name: str = ""
    product_id: str
    reference_no: str = ""
    origin_country: str = ""
    origin_postcode: str = ""
    destination_country: str = ""
    destination_postcode: str = ""
    charge_values: dict[str, float] = Field(default_factory=dict)
    notes: str = ""


class Order(OrderIn):
    id: str


class RecalculateIn(BaseModel):
    order_ids: list[str] = Field(default_factory=list)
    billing_time: str


class OfflineCostImportRowIn(BaseModel):
    reference_no: str
    cost_item_id: str
    currency_code: str
    amount: float


class ActualRevenueImportRowIn(BaseModel):
    reference_no: str
    currency_code: str
    billing_method: Literal["fixed", "unit"]
    price: float
    charge_element_id: str = ""


class CodexTestIn(BaseModel):
    instruction: str
    model: str = ""
    task_id: str = ""
    session_id: str = ""


class CodexTestOut(BaseModel):
    model: str
    output_text: str
    raw_id: str | None = None


class CodexGeneratedFile(BaseModel):
    name: str
    relative_path: str
    download_url: str
    size: int


class CodexSessionSummary(BaseModel):
    session_id: str
    title: str
    updated_at: str
    file_count: int = 0


class CodexRuntimeStatus(BaseModel):
    available: bool
    detail: str = ""
    codex_home: str = ""
    command: str = ""


class CodexHistoryTurn(BaseModel):
    instruction: str
    output_text: str
    task_id: str = ""
    created_at: str = ""


class CodexProcessOut(CodexTestOut):
    task_id: str
    session_id: str = ""
    files: list[CodexGeneratedFile] = Field(default_factory=list)


class SegmentCost(BaseModel):
    sequence: int
    service_instance_id: str
    service_name: str
    module: str
    supplier: str
    node_type: str = "service_instance"
    service_group_id: str | None = None
    service_group_name: str | None = None
    rate_card_id: str | None = None
    rate_card_name: str | None = None
    cost_item_id: str | None = None
    cost_item_name: str | None = None
    origin_zone_name: str | None = None
    destination_zone_name: str | None = None
    charge_element_code: str | None = None
    charge_element_name: str | None = None
    billing_method: str | None = None
    currency_code: str | None = None
    original_cost: float | None = None
    exchange_rate: float | None = None
    interval_start: float | None = None
    interval_end: float | None = None
    billable_quantity: float | None = None
    price: float | None = None
    cost: float
    explanation: str


class CalculationResult(BaseModel):
    id: str
    order_id: str
    product_id: str
    reference_no: str = ""
    customer_name: str = ""
    segment_costs: list[SegmentCost]
    revenue_segments: list[SegmentCost] = Field(default_factory=list)
    total_cost: float
    revenue: float
    profit: float
    margin_rate: float
