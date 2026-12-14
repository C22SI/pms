import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import {
  Banknote,
  Boxes,
  Calculator,
  Check,
  Download,
  Edit3,
  FileSpreadsheet,
  Flame,
  GripVertical,
  KeyRound,
  Layers,
  LogOut,
  MapPinned,
  Plus,
  RefreshCw,
  Ruler,
  ShieldCheck,
  Tags,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import * as XLSX from "xlsx";
import "./App.css";

const API_BASE =
  import.meta.env.VITE_API_BASE ??
  (import.meta.env.DEV && typeof window !== "undefined"
    ? `${window.location.protocol}//${window.location.hostname}:8000`
    : "");
const AUTH_TOKEN_KEY = "pms_auth_token";

type TabKey = "productModel" | "services" | "serviceGroups" | "masters" | "rateCards" | "productRateCards" | "fuelSurcharges" | "products" | "orders" | "results" | "users";
type NavItem = [TabKey, LucideIcon, string];
type UserRole = "admin" | "employee";
type CurrentUser = { id: string; username: string; display_name: string; role: UserRole; status: string; created_at?: string | null };
type AuthSession = { token: string; user: CurrentUser };
type UserCreateInput = { username: string; display_name: string; role: UserRole; initial_password: string };
type BillingMethod = "fixed" | "unit" | "first" | "continued" | "flat" | "conditional_fixed" | "allocated" | "allocated_fixed" | "allocated_unit" | "allocated_first" | "allocated_continued";
type PricingRuleType = "fixed" | "cost_plus_amount" | "cost_plus_margin" | "tier_price" | "product_rate_card";
type ProductNodeType = "service_instance" | "service_group";
type SelectionStrategy = "priority" | "lowest_cost" | "fastest_sla" | "density_ratio" | "daily_capacity";
type FuelTargetType = "cost" | "product";
type ProductNode = { type: ProductNodeType; id: string };

type CostItem = { id: string; name: string; category: string; status: string; notes: string };
type Zone = { id: string; name: string; country: string; postcode_start: string; postcode_end: string; zone_type: string; status: string; notes: string };
type ZoneRange = { id: string; zone_id: string; postcode_start: string; postcode_end: string; notes: string };
type ZoneImportResult = { zones: Zone[]; zone_ranges: ZoneRange[]; created_zone_count: number; saved_range_count: number };
type ChargeElement = { id: string; code: string; name: string; show_on_order: boolean; status: string; notes: string };
type Currency = { id: string; code: string; name: string; rate_to_base: number; status: string; notes: string };
type ServiceSegment = { id: string; name: string; status: string; notes: string };
type ServiceInstance = { id: string; name: string; module: string; supplier: string; use_billing_weight: boolean; dim_factor: number; status: string; notes: string };
type ServiceGroup = { id: string; name: string; module: string; selection_strategy: SelectionStrategy; status: string; notes: string };
type ServiceGroupMember = { id: string; service_group_id: string; service_instance_id: string; upstream_service_instance_id: string; density_start: number; density_end: number; daily_capacity_kg: number; priority: number; notes: string };
type Product = { id: string; name: string; region: string; service_instance_ids: string[]; nodes: ProductNode[]; pricing_rule_type: PricingRuleType; pricing_rule_config: Record<string, unknown>; use_billing_weight: boolean; dim_factor: number; status: string; notes: string };
type RateCard = { id: string; name: string; service_instance_id: string; effective_start: string; effective_end: string; status: string; notes: string };
type RateCardLine = {
  id: string;
  rate_card_id: string;
  cost_item_id: string;
  origin_zone_id: string;
  destination_zone_id: string;
  sla: string;
  charge_element_id: string;
  allocation_charge_element_id: string;
  currency_code: string;
  billing_method: BillingMethod;
  condition_expression: string;
  fuel_surcharge_enabled: boolean;
  price: number;
  element_start: number;
  element_end: number;
  step: number;
  notes: string;
};
type OrderInput = {
  customer_name: string;
  product_id: string;
  reference_no: string;
  origin_country: string;
  origin_postcode: string;
  destination_country: string;
  destination_postcode: string;
  charge_values: Record<string, number>;
  notes: string;
};
type ProductRateCard = { id: string; name: string; product_id: string; effective_start: string; effective_end: string; status: string; notes: string };
type ProductRateCardLine = Omit<RateCardLine, "rate_card_id"> & { product_rate_card_id: string; service_instance_id: string };
type FuelSurchargeRule = { id: string; target_type: FuelTargetType; target_card_id: string; cost_item_id: string; percentage: number; effective_start: string; effective_end: string; status: string; notes: string };
type ConsolidationLink = { id: string; service_instance_id: string; reference_no: string; consolidation_no: string };
type ConsolidationCostValue = { id: string; service_instance_id: string; consolidation_no: string; cost_item_id: string; charge_value: number };
type ConsolidationImportRow = { service_instance_id: string; reference_no: string; consolidation_no: string; consolidation_cost_item_id: string; consolidation_charge_value: number | null };
type ConsolidationImportResult = { links: ConsolidationLink[]; charge_values: ConsolidationCostValue[]; saved_link_count: number; saved_charge_value_count: number };
type OfflineCostImportResult = { saved_count: number; results: CalculationResult[] };
type ActualRevenueImportResult = { saved_count: number; results: CalculationResult[] };
type CodexTestResult = { model: string; output_text: string; raw_id?: string | null };
type CodexGeneratedFile = { name: string; relative_path: string; download_url: string; size: number };
type CodexProcessResult = CodexTestResult & { task_id: string; session_id: string; files: CodexGeneratedFile[] };
type CodexSessionSummary = { session_id: string; title: string; updated_at: string; file_count: number };
type CodexRuntimeStatus = { available: boolean; detail: string; codex_home: string; command: string };
type CodexHistoryTurn = { instruction: string; output_text: string; task_id: string; created_at: string };
type SegmentCost = {
  sequence: number;
  service_instance_id: string;
  service_name: string;
  module: string;
  supplier: string;
  node_type?: string;
  service_group_id?: string | null;
  service_group_name?: string | null;
  rate_card_name?: string | null;
  cost_item_name?: string | null;
  origin_zone_name?: string | null;
  destination_zone_name?: string | null;
  charge_element_code?: string | null;
  charge_element_name?: string | null;
  billing_method?: string | null;
  currency_code?: string | null;
  original_cost?: number | null;
  exchange_rate?: number | null;
  interval_start?: number | null;
  interval_end?: number | null;
  billable_quantity?: number | null;
  price?: number | null;
  cost: number;
  explanation: string;
};
type CalculationResult = { id: string; order_id: string; product_id: string; reference_no: string; customer_name: string; segment_costs: SegmentCost[]; revenue_segments?: SegmentCost[]; total_cost: number; revenue: number; profit: number; margin_rate: number };

const navItems: NavItem[] = [
  ["productModel", Layers, "产品模型图"],
  ["masters", Tags, "基础数据"],
  ["services", Boxes, "服务单元"],
  ["serviceGroups", Layers, "服务组合"],
  ["rateCards", FileSpreadsheet, "成本价卡"],
  ["products", Layers, "产品配置"],
  ["productRateCards", FileSpreadsheet, "产品价卡"],
  ["fuelSurcharges", Flame, "燃油费"],
  ["orders", Upload, "订单计算"],
  ["results", Calculator, "计算结果"],
  ["users", Users, "员工管理"],
];

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options?.headers ?? {}) },
  });
  if (!response.ok) throw new Error(await readErrorMessage(response));
  return response.json() as Promise<T>;
}

async function readErrorMessage(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { detail?: unknown };
    if (typeof parsed.detail === "string" && parsed.detail.trim()) return parsed.detail;
  } catch {
    // ignore invalid JSON error payloads
  }
  return text || `Request failed with status ${response.status}`;
}

const n = (value: unknown, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const dimToKgPerCbm = (dimFactor: number) => dimFactor > 0 ? Number((1000000 / dimFactor).toFixed(2)) : 0;
const kgPerCbmToDim = (kgPerCbm: number) => kgPerCbm > 0 ? Math.round(1000000 / kgPerCbm) : 0;

function validateBillingWeight(values: { use_billing_weight: boolean; dim_factor: number }) {
  if (values.use_billing_weight && (!values.dim_factor || values.dim_factor <= 0)) {
    throw new Error("启用计费重时必须填写泡比");
  }
}

function validateRateLineConsistency(values: { billing_method: BillingMethod; condition_expression: string; service_instance_id?: string }) {
  const hasCondition = values.condition_expression.trim().length > 0;
  const isConditional = values.billing_method === "conditional_fixed";
  if (hasCondition && !isConditional) {
    throw new Error("填写条件表达式时，计费方式必须选择条件计费");
  }
  if (isConditional && !hasCondition) {
    throw new Error("条件计费必须填写条件表达式");
  }
  if (isAllocatedMethod(values.billing_method) && values.service_instance_id !== undefined && !values.service_instance_id.trim()) {
    throw new Error("均摊计费必须选择均摊单元");
  }
}

function validateRateLineBatch(lines: { billing_method: BillingMethod; condition_expression: string; service_instance_id?: string }[]) {
  lines.forEach((line, index) => {
    try {
      validateRateLineConsistency(line);
    } catch (error) {
      throw new Error(`第 ${index + 1} 条价卡明细：${error instanceof Error ? error.message : "条件配置不一致"}`, { cause: error });
    }
  });
}

function byId<T extends { id: string }>(rows: T[]) {
  return new Map(rows.map((row) => [row.id, row]));
}

function isAllocatedMethod(value: BillingMethod) {
  return value === "allocated" || value.startsWith("allocated_");
}

function parseBillingMethod(value: string): BillingMethod {
  const lower = value.toLowerCase();
  if (value.includes("均摊单价") || lower.includes("allocated_unit")) return "allocated_unit";
  if (value.includes("均摊首重") || lower.includes("allocated_first")) return "allocated_first";
  if (value.includes("均摊续重") || lower.includes("allocated_continued")) return "allocated_continued";
  if (value.includes("均摊固定") || value.includes("均摊") || lower === "allocated" || lower.includes("allocated_fixed")) return "allocated_fixed";
  if (value.includes("首重")) return "first";
  if (value.includes("续重")) return "continued";
  if (value.includes("条件")) return "conditional_fixed";
  if (value.includes("单价")) return "unit";
  if (value.includes("固定") || value.includes("一口价")) return "fixed";
  return "fixed";
}

function billingMethodLabel(value?: string | null) {
  if (value === "unit") return "单价计费";
  if (value === "first") return "首重计费";
  if (value === "continued") return "续重计费";
  if (value === "conditional_fixed") return "条件计费";
  if (value === "allocated" || value === "allocated_fixed") return "均摊固定";
  if (value === "allocated_unit") return "均摊单价";
  if (value === "allocated_first") return "均摊首重";
  if (value === "allocated_continued") return "均摊续重";
  if (value === "fixed" || value === "flat") return "固定计费";
  return "";
}

function BillingMethodOptions() {
  return (
    <>
      <option value="fixed">固定计费</option>
      <option value="conditional_fixed">条件计费</option>
      <option value="unit">单价计费</option>
      <option value="first">首重计费</option>
      <option value="continued">续重计费</option>
      <option value="allocated_fixed">均摊固定</option>
      <option value="allocated_unit">均摊单价</option>
      <option value="allocated_first">均摊首重</option>
      <option value="allocated_continued">均摊续重</option>
    </>
  );
}

function safeFileName(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").trim() || "未命名";
}

function codexDownloadHref(taskId: string, href: string) {
  const trimmed = href.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/api/ai/codex/files/")) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const normalized = trimmed.replace(/^file:\/+/i, "").replace(/\\/g, "/");
  const outputIndex = normalized.toLowerCase().lastIndexOf("/output/");
  const relativePath = outputIndex >= 0 ? normalized.slice(outputIndex + "/output/".length) : normalized.split("/").pop() ?? normalized;
  if (!taskId || !relativePath) return "";
  return `/api/ai/codex/files/${taskId}/${relativePath.replace(/^\/+/, "")}`;
}

function parseCodexOutput(text: string, taskId: string, onDownload: (downloadUrl: string, fileName: string) => void): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\(([^)]+)\)|(file:\/\/\/[^\s)]+|(?:[A-Za-z]:)?[\\/][^\s)]*?(?:\/|\\)output[\\/][^\s)]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(<span key={`text-${index++}`}>{text.slice(lastIndex, match.index)}</span>);
    const label = match[1];
    const href = match[2] || match[3];
    const downloadHref = codexDownloadHref(taskId, href);
    if (downloadHref) {
      nodes.push(
        <a key={`link-${index++}`} href={downloadHref} onClick={(event) => {
          if (downloadHref.startsWith("http")) return;
          event.preventDefault();
          onDownload(downloadHref, safeFileName(label || href.split("/").pop() || "download"));
        }}>
          {label || href.split("/").pop() || "download"}
        </a>,
      );
    } else {
      nodes.push(<span key={`raw-${index++}`}>{label ? `${label}(${href})` : href}</span>);
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) nodes.push(<span key={`text-${index++}`}>{text.slice(lastIndex)}</span>);
  return nodes;
}

function CodexOutputText({ text, taskId, onDownload }: { text: string; taskId: string; onDownload: (downloadUrl: string, fileName: string) => void }) {
  return <>{parseCodexOutput(text, taskId, onDownload)}</>;
}

function replaceRateCardState(cards: RateCard[], savedCard: RateCard) {
  const filtered = cards.filter((card) => card.id !== savedCard.id && card.name !== savedCard.name);
  return [savedCard, ...filtered];
}

function replaceProductRateCardState(cards: ProductRateCard[], savedCard: ProductRateCard) {
  const filtered = cards.filter((card) => card.id !== savedCard.id && card.name !== savedCard.name);
  return [savedCard, ...filtered];
}

function replaceRateCardLinesState(lines: RateCardLine[], cardId: string, nextLines: RateCardLine[]) {
  const filtered = lines.filter((line) => line.rate_card_id !== cardId);
  return [...nextLines, ...filtered];
}

function replaceProductRateCardLinesState(lines: ProductRateCardLine[], cardId: string, nextLines: ProductRateCardLine[]) {
  const filtered = lines.filter((line) => line.product_rate_card_id !== cardId);
  return [...nextLines, ...filtered];
}

function yesNo(value: boolean) {
  return value ? "是" : "否";
}

function parseYes(value: unknown) {
  return String(value ?? "").trim() === "是";
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function formatDateParts(date: Date) {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function normalizeExcelCellText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) return formatDateParts(value);
  return String(value).trim();
}

function normalizeExportDateTime(value?: string | null) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const normalized = text.replace("T", " ").replace(/\//g, "-");
  const match = normalized.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return text;
  const [, year, month, day, hour = "00", minute = "00", second = "00"] = match;
  return `${year}${month}${day} ${hour}:${minute}:${second}`;
}

function normalizeImportDateTime(value: unknown): string {
  const text = normalizeExcelCellText(value).replace(/\//g, "-");
  if (!text) return "";
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return text;
  const [, year, month, day, hour = "00", minute = "00", second = "00"] = match;
  return `${year}${month}${day} ${hour}:${minute}:${second}`;
}

function readSheetCellValue(sheet: XLSX.WorkSheet, rowIndex: number, columnIndex: number): unknown {
  const ref = XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex });
  const cell = sheet[ref];
  if (!cell) return "";
  if (cell.t === "d") return cell.v;
  if (cell.t === "n") {
    const parsed = XLSX.SSF.parse_date_code(cell.v);
    if (parsed) {
      return new Date(parsed.y, parsed.m - 1, parsed.d, parsed.H, parsed.M, parsed.S);
    }
  }
  return cell.v;
}

function nodeKey(node: ProductNode) {
  return `${node.type}:${node.id}`;
}

function nodeLabel(node: ProductNode, services: Map<string, ServiceInstance>, groups: Map<string, ServiceGroup>) {
  if (node.type === "service_group") return groups.get(node.id)?.name ?? node.id;
  return services.get(node.id)?.name ?? node.id;
}

function strategyLabel(value: SelectionStrategy | string) {
  if (value === "density_ratio") return "泡比分配";
  if (value === "daily_capacity") return "每天货量能力";
  if (value === "lowest_cost") return "最低成本";
  if (value === "fastest_sla") return "最快时效";
  return "优先级";
}

function SortableProductNode({
  node,
  services,
  groups,
  memberCount,
  onRemove,
}: {
  node: ProductNode;
  services: Map<string, ServiceInstance>;
  groups: Map<string, ServiceGroup>;
  memberCount: (groupId: string) => number;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: nodeKey(node) });
  const service = node.type === "service_instance" ? services.get(node.id) : undefined;
  const group = node.type === "service_group" ? groups.get(node.id) : undefined;
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className="segment-row">
      <button className="icon-button drag-handle" {...attributes} {...listeners} title="拖拽排序"><GripVertical size={16} /></button>
      <div>
        <strong>{node.type === "service_group" ? group?.name ?? node.id : service?.name ?? node.id}</strong>
        <span>{node.type === "service_group" ? `${group?.module ?? "服务组合"} · ${strategyLabel(group?.selection_strategy ?? "priority")} · ${memberCount(node.id)}个成员` : `${service?.module ?? ""} · ${service?.supplier ?? ""}`}</span>
      </div>
      <button className="icon-button" onClick={onRemove} title="移除"><Trash2 size={16} /></button>
    </div>
  );
}

function ProductModelPage({ onConfigure }: { onConfigure: () => void }) {
  return (
    <section className="workspace model-page">
      <div className="model-hero">
        <div>
          <p className="eyebrow">DEMO CONCEPT</p>
          <h2>产品服务结构示意</h2>
          <p>当前页面直接读取一张模型图，后续替换同名图片即可更新展示。</p>
        </div>
        <button className="secondary" onClick={onConfigure}>进入配置</button>
      </div>
      <div className="model-image-frame">
        <img className="model-image" src="/product-model.svg" alt="产品模型图" />
        <p className="model-image-note">替换 frontend/public/product-model.svg 即可更新此页展示。</p>
      </div>
    </section>
  );
}

function App() {
  const [activeTab, setActiveTab] = useState<TabKey>("productModel");
  const [notice, setNotice] = useState("就绪");
  const [authToken, setAuthToken] = useState(() => localStorage.getItem(AUTH_TOKEN_KEY) ?? "");
  const [authChecked, setAuthChecked] = useState(false);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [users, setUsers] = useState<CurrentUser[]>([]);
  const [costItems, setCostItems] = useState<CostItem[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [zoneRanges, setZoneRanges] = useState<ZoneRange[]>([]);
  const [chargeElements, setChargeElements] = useState<ChargeElement[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [serviceSegments, setServiceSegments] = useState<ServiceSegment[]>([]);
  const [services, setServices] = useState<ServiceInstance[]>([]);
  const [serviceGroups, setServiceGroups] = useState<ServiceGroup[]>([]);
  const [serviceGroupMembers, setServiceGroupMembers] = useState<ServiceGroupMember[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [rateCards, setRateCards] = useState<RateCard[]>([]);
  const [rateCardLines, setRateCardLines] = useState<RateCardLine[]>([]);
  const [productRateCards, setProductRateCards] = useState<ProductRateCard[]>([]);
  const [productRateCardLines, setProductRateCardLines] = useState<ProductRateCardLine[]>([]);
  const [fuelSurchargeRules, setFuelSurchargeRules] = useState<FuelSurchargeRule[]>([]);
  const [consolidationLinks, setConsolidationLinks] = useState<ConsolidationLink[]>([]);
  const [results, setResults] = useState<CalculationResult[]>([]);
  const [selectedRateCardId, setSelectedRateCardId] = useState("");
  const [selectedProductRateCardId, setSelectedProductRateCardId] = useState("");
  const [selectedServiceGroupId, setSelectedServiceGroupId] = useState("");
  const [editingProductId, setEditingProductId] = useState("");
  const [selectedResultIds, setSelectedResultIds] = useState<string[]>([]);
  const [repriceTime, setRepriceTime] = useState("20260602T00:00:00");

  const [serviceForm, setServiceForm] = useState<Omit<ServiceInstance, "id">>({ name: "", module: "尾程派送", supplier: "", use_billing_weight: false, dim_factor: 0, status: "active", notes: "" });
  const [serviceGroupForm, setServiceGroupForm] = useState<Omit<ServiceGroup, "id">>({ name: "", module: "尾程派送", selection_strategy: "priority", status: "active", notes: "" });
  const [serviceGroupMemberForm, setServiceGroupMemberForm] = useState<Omit<ServiceGroupMember, "id">>({ service_group_id: "", service_instance_id: "", upstream_service_instance_id: "", density_start: 0, density_end: 0, daily_capacity_kg: 0, priority: 100, notes: "" });
  const [costItemForm, setCostItemForm] = useState<Omit<CostItem, "id">>({ name: "", category: "", status: "active", notes: "" });
  const [zoneForm, setZoneForm] = useState<Omit<Zone, "id">>({ name: "", country: "", postcode_start: "", postcode_end: "", zone_type: "postcode", status: "active", notes: "" });
  const [zoneRangeForm, setZoneRangeForm] = useState<Omit<ZoneRange, "id">>({ zone_id: "", postcode_start: "", postcode_end: "", notes: "" });
  const [elementForm, setElementForm] = useState<Omit<ChargeElement, "id">>({ code: "", name: "", show_on_order: true, status: "active", notes: "" });
  const [currencyForm, setCurrencyForm] = useState<Omit<Currency, "id">>({ code: "", name: "", rate_to_base: 1, status: "active", notes: "" });
  const [serviceSegmentForm, setServiceSegmentForm] = useState<Omit<ServiceSegment, "id">>({ name: "", status: "active", notes: "" });
  const [rateCardForm, setRateCardForm] = useState<Omit<RateCard, "id">>({ name: "", service_instance_id: "", effective_start: "2024-01-01 00:00:00", effective_end: "2026-12-31 23:59:59", status: "active", notes: "" });
  const [lineForm, setLineForm] = useState<Omit<RateCardLine, "id">>({ rate_card_id: "", cost_item_id: "", origin_zone_id: "", destination_zone_id: "", sla: "", charge_element_id: "", allocation_charge_element_id: "", currency_code: "CNY", billing_method: "fixed", condition_expression: "", fuel_surcharge_enabled: false, price: 0, element_start: 0, element_end: 10, step: 0, notes: "" });
  const [productRateCardForm, setProductRateCardForm] = useState<Omit<ProductRateCard, "id">>({ name: "", product_id: "", effective_start: "2024-01-01 00:00:00", effective_end: "2026-12-31 23:59:59", status: "active", notes: "" });
  const [productRateLineForm, setProductRateLineForm] = useState<Omit<ProductRateCardLine, "id">>({ product_rate_card_id: "", cost_item_id: "", origin_zone_id: "", destination_zone_id: "", sla: "", service_instance_id: "", charge_element_id: "", allocation_charge_element_id: "", currency_code: "CNY", billing_method: "fixed", condition_expression: "", fuel_surcharge_enabled: false, price: 0, element_start: 0, element_end: 10, step: 0, notes: "" });
  const [fuelForm, setFuelForm] = useState<Omit<FuelSurchargeRule, "id">>({ target_type: "cost", target_card_id: "", cost_item_id: "ci-fuel-surcharge", percentage: 0, effective_start: "2024-01-01 00:00:00", effective_end: "", status: "active", notes: "" });
  const [productForm, setProductForm] = useState<Omit<Product, "id">>({ name: "", region: "", service_instance_ids: [], nodes: [], pricing_rule_type: "cost_plus_margin", pricing_rule_config: { margin_rate: 0.3 }, use_billing_weight: false, dim_factor: 0, status: "active", notes: "" });
  const [orderForm, setOrderForm] = useState<OrderInput>({ customer_name: "", product_id: "", reference_no: "", origin_country: "CN", origin_postcode: "518000", destination_country: "US", destination_postcode: "90001", charge_values: {}, notes: "" });
  const [loginForm, setLoginForm] = useState({ username: "", password: "" });
  const [passwordForm, setPasswordForm] = useState({ old_password: "", new_password: "" });
  const [profileForm, setProfileForm] = useState({ display_name: "" });
  const [userForm, setUserForm] = useState<UserCreateInput>({ username: "", display_name: "", role: "employee", initial_password: "" });
  const [codexInstruction, setCodexInstruction] = useState("请用一句话说明你已经接入 PMS 配置助手。");
  const [codexResult, setCodexResult] = useState<CodexTestResult | null>(null);
  const [codexTaskId, setCodexTaskId] = useState("");
  const [codexFiles, setCodexFiles] = useState<CodexGeneratedFile[]>([]);
  const [codexSessions, setCodexSessions] = useState<CodexSessionSummary[]>([]);
  const [codexHistory, setCodexHistory] = useState<CodexHistoryTurn[]>([]);
  const [codexSessionId, setCodexSessionId] = useState("");
  const [codexUploads, setCodexUploads] = useState<File[]>([]);
  const [codexBusy, setCodexBusy] = useState(false);
  const [codexPanelOpen, setCodexPanelOpen] = useState(false);
  const [codexRuntime, setCodexRuntime] = useState<CodexRuntimeStatus>({ available: false, detail: "Checking Codex runtime...", codex_home: "", command: "" });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const serviceMap = useMemo(() => byId(services), [services]);
  const serviceGroupMap = useMemo(() => byId(serviceGroups), [serviceGroups]);
  const costItemMap = useMemo(() => byId(costItems), [costItems]);
  const zoneMap = useMemo(() => byId(zones), [zones]);
  const elementMap = useMemo(() => byId(chargeElements), [chargeElements]);
  const productNodes = productForm.nodes.length ? productForm.nodes : productForm.service_instance_ids.map((id) => ({ type: "service_instance" as const, id }));
  const activeElements = chargeElements.filter((item) => item.show_on_order && item.status === "active");
  const filteredRateCards = selectedRateCardId ? rateCards.filter((card) => card.id === selectedRateCardId) : rateCards;
  const filteredProductRateCards = selectedProductRateCardId ? productRateCards.filter((card) => card.id === selectedProductRateCardId) : productRateCards;
  const selectedGroupMembers = serviceGroupMembers.filter((member) => member.service_group_id === selectedServiceGroupId).sort((a, b) => a.priority - b.priority);
  const memberCount = (groupId: string) => serviceGroupMembers.filter((member) => member.service_group_id === groupId).length;
  const selectServiceGroup = (groupId: string) => {
    const group = serviceGroups.find((item) => item.id === groupId);
    setSelectedServiceGroupId(groupId);
    setServiceGroupMemberForm((form) => ({ ...form, service_group_id: groupId }));
    if (group) setServiceGroupForm({ name: group.name, module: group.module, selection_strategy: group.selection_strategy, status: group.status, notes: group.notes });
  };
  const allResultsSelected = results.length > 0 && selectedResultIds.length === results.length;
  const visibleNavItems = navItems;
  const fuelTargetCards = fuelForm.target_type === "cost" ? rateCards : productRateCards;
  const serviceSegmentNames = useMemo(() => serviceSegments.filter((item) => item.status === "active").map((item) => item.name), [serviceSegments]);
  const serviceSegmentOptions = (current: string) => Array.from(new Set([...(current && !serviceSegmentNames.includes(current) ? [current] : []), ...serviceSegmentNames]));
  const codexDisabled = codexBusy || !codexRuntime.available;
  const refreshCodexHistory = async (sessionId: string) => {
    if (!sessionId) {
      setCodexHistory([]);
      return;
    }
    const history = await api<CodexHistoryTurn[]>(`/api/ai/codex/sessions/${sessionId}/history`).catch(() => []);
    setCodexHistory(history);
  };
  const downloadCodexFile = async (downloadUrl: string, fileName: string) => {
    try {
      const token = localStorage.getItem(AUTH_TOKEN_KEY);
      const response = await fetch(`${API_BASE}${downloadUrl}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) throw new Error(await readErrorMessage(response));
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "文件下载失败");
    }
  };

  function selectRateCard(id: string) {
    setSelectedRateCardId(id);
    if (id) setLineForm((current) => ({ ...current, rate_card_id: id }));
  }

  function productToNodes(product: Product) {
    return product.nodes?.length ? product.nodes : product.service_instance_ids.map((id) => ({ type: "service_instance" as const, id }));
  }

  function resetProductEditor() {
    setEditingProductId("");
    setProductForm({ name: "", region: "", service_instance_ids: [], nodes: [], pricing_rule_type: "cost_plus_margin", pricing_rule_config: { margin_rate: 0.3 }, use_billing_weight: false, dim_factor: 0, status: "active", notes: "" });
  }

  function editProduct(product: Product) {
    setEditingProductId(product.id);
    setProductForm({
      name: product.name,
      region: product.region,
      service_instance_ids: product.service_instance_ids,
      nodes: productToNodes(product),
      pricing_rule_type: product.pricing_rule_type,
      pricing_rule_config: product.pricing_rule_config,
      use_billing_weight: product.use_billing_weight,
      dim_factor: product.dim_factor,
      status: product.status,
      notes: product.notes,
    });
  }

  async function loadAll() {
    const [ci, zo, zr, ce, cu, ss, sv, sg, sgm, pr, rc, rl, prc, prcl, fuel, cons, re] = await Promise.all([
      api<CostItem[]>("/api/cost-items"),
      api<Zone[]>("/api/zones"),
      api<ZoneRange[]>("/api/zone-ranges"),
      api<ChargeElement[]>("/api/charge-elements"),
      api<Currency[]>("/api/currencies"),
      api<ServiceSegment[]>("/api/service-segments"),
      api<ServiceInstance[]>("/api/service-instances"),
      api<ServiceGroup[]>("/api/service-groups"),
      api<ServiceGroupMember[]>("/api/service-group-members"),
      api<Product[]>("/api/products"),
      api<RateCard[]>("/api/rate-cards"),
      api<RateCardLine[]>("/api/rate-card-lines"),
      api<ProductRateCard[]>("/api/product-rate-cards"),
      api<ProductRateCardLine[]>("/api/product-rate-card-lines"),
      api<FuelSurchargeRule[]>("/api/fuel-surcharge-rules"),
      api<ConsolidationLink[]>("/api/consolidation-links"),
      api<CalculationResult[]>("/api/results"),
    ]);
    setCostItems(ci); setZones(zo); setZoneRanges(zr); setChargeElements(ce); setCurrencies(cu); setServiceSegments(ss); setServices(sv); setServiceGroups(sg); setServiceGroupMembers(sgm); setProducts(pr); setRateCards(rc); setRateCardLines(rl); setProductRateCards(prc); setProductRateCardLines(prcl); setFuelSurchargeRules(fuel); setConsolidationLinks(cons); setResults(re);
    const segmentNames = ss.filter((item) => item.status === "active").map((item) => item.name);
    const defaultSegment = segmentNames[0] || ss[0]?.name || "";
    setServiceForm((f) => ({ ...f, module: f.module && (segmentNames.includes(f.module) || !defaultSegment) ? f.module : defaultSegment }));
    setServiceGroupForm((f) => ({ ...f, module: f.module && (segmentNames.includes(f.module) || !defaultSegment) ? f.module : defaultSegment }));
    setZoneRangeForm((f) => ({ ...f, zone_id: f.zone_id || zo[0]?.id || "" }));
    setSelectedServiceGroupId((current) => current || sg[0]?.id || "");
    setServiceGroupMemberForm((f) => ({ ...f, service_group_id: f.service_group_id || sg[0]?.id || "", service_instance_id: f.service_instance_id || sv[0]?.id || "" }));
    setRateCardForm((f) => ({ ...f, service_instance_id: f.service_instance_id || sv[0]?.id || "" }));
    setSelectedRateCardId((current) => current || rc[0]?.id || "");
    setLineForm((f) => ({ ...f, rate_card_id: f.rate_card_id || rc[0]?.id || "", cost_item_id: f.cost_item_id || ci[0]?.id || "", origin_zone_id: f.origin_zone_id || zo[0]?.id || "", destination_zone_id: f.destination_zone_id || zo[1]?.id || zo[0]?.id || "", charge_element_id: f.charge_element_id || ce[0]?.id || "", allocation_charge_element_id: f.allocation_charge_element_id || "", currency_code: f.currency_code || cu[0]?.code || "CNY" }));
    setProductRateCardForm((f) => ({ ...f, product_id: f.product_id || pr[0]?.id || "" }));
    setSelectedProductRateCardId((current) => current || prc[0]?.id || "");
    setProductRateLineForm((f) => ({ ...f, product_rate_card_id: f.product_rate_card_id || prc[0]?.id || "", cost_item_id: f.cost_item_id || ci[0]?.id || "", origin_zone_id: f.origin_zone_id || zo[0]?.id || "", destination_zone_id: f.destination_zone_id || zo[1]?.id || zo[0]?.id || "", service_instance_id: f.service_instance_id || sv[0]?.id || "", charge_element_id: f.charge_element_id || ce[0]?.id || "", allocation_charge_element_id: f.allocation_charge_element_id || "", currency_code: f.currency_code || cu[0]?.code || "CNY" }));
    setFuelForm((f) => ({ ...f, target_card_id: f.target_card_id || rc[0]?.id || prc[0]?.id || "", cost_item_id: f.cost_item_id || "ci-fuel-surcharge" }));
    setOrderForm((f) => {
      const values = { ...f.charge_values };
      for (const item of ce) if (item.show_on_order && values[item.code] === undefined) values[item.code] = 0;
      return { ...f, product_id: f.product_id || pr[0]?.id || "", charge_values: values };
    });
    const runtime = await api<CodexRuntimeStatus>("/api/ai/codex/status").catch((error) => ({
      available: false,
      detail: error instanceof Error ? error.message : "Failed to load Codex runtime status",
      codex_home: "",
      command: "",
    }));
    setCodexRuntime(runtime);
    const sessions = runtime.available ? await api<CodexSessionSummary[]>("/api/ai/codex/sessions").catch(() => []) : [];
    setCodexSessions(sessions);
    const nextSessionId = codexSessionId || sessions[0]?.session_id || "";
    if (nextSessionId) {
      setCodexSessionId(nextSessionId);
      await refreshCodexHistory(nextSessionId);
    } else {
      setCodexHistory([]);
    }
    setNotice("数据已刷新");
  }

  useEffect(() => {
    let ignore = false;
    async function boot() {
      if (!authToken) {
        setAuthChecked(true);
        return;
      }
      try {
        const user = await api<CurrentUser>("/api/auth/me");
        if (ignore) return;
        setCurrentUser(user);
        setProfileForm({ display_name: user.display_name || user.username });
        await loadAll();
        if (user.role === "admin") {
          const rows = await api<CurrentUser[]>("/api/users");
          if (!ignore) setUsers(rows);
        }
      } catch (error) {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        if (!ignore) {
          setAuthToken("");
          setCurrentUser(null);
          setNotice(error instanceof Error ? error.message : "登录已失效");
        }
      } finally {
        if (!ignore) setAuthChecked(true);
      }
    }
    boot();
    return () => {
      ignore = true;
    };
  }, [authToken]);

  useEffect(() => {
    if (!authToken || !codexSessionId) return;
    void refreshCodexHistory(codexSessionId);
  }, [authToken, codexSessionId]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    try {
      const session = await api<AuthSession>("/api/auth/login", { method: "POST", body: JSON.stringify(loginForm) });
      localStorage.setItem(AUTH_TOKEN_KEY, session.token);
      setAuthToken(session.token);
      setCurrentUser(session.user);
      setProfileForm({ display_name: session.user.display_name || session.user.username });
      setNotice("登录成功");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "登录失败");
    }
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      // 本地退出仍会清空浏览器登录态。
    }
    localStorage.removeItem(AUTH_TOKEN_KEY);
    setAuthToken("");
    setCurrentUser(null);
    setActiveTab("services");
    setNotice("已退出登录");
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api("/api/auth/change-password", { method: "POST", body: JSON.stringify(passwordForm) });
      setPasswordForm({ old_password: "", new_password: "" });
      setNotice("密码已修改");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "修改密码失败");
    }
  }

  async function updateProfile(e: React.FormEvent) {
    e.preventDefault();
    try {
      const user = await api<CurrentUser>("/api/auth/profile", { method: "PUT", body: JSON.stringify(profileForm) });
      setCurrentUser(user);
      setProfileForm({ display_name: user.display_name || user.username });
      setUsers((rows) => rows.map((item) => item.id === user.id ? user : item));
      setNotice("姓名已修改");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "修改姓名失败");
    }
  }

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      const item = await api<CurrentUser>("/api/users", { method: "POST", body: JSON.stringify(userForm) });
      setUsers((rows) => [item, ...rows]);
      setUserForm({ username: "", display_name: "", role: "employee", initial_password: "" });
      setNotice("员工账号已创建");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "创建员工失败");
    }
  }

  async function create<T>(path: string, payload: unknown, after: (item: T) => void, message: string) {
    const item = await api<T>(path, { method: "POST", body: JSON.stringify(payload) });
    after(item);
    setNotice(message);
  }

  async function createServiceInstance(event: React.FormEvent) {
    event.preventDefault();
    try {
      validateBillingWeight(serviceForm);
      const item = await api<ServiceInstance>("/api/service-instances", { method: "POST", body: JSON.stringify(serviceForm) });
      setServices((rows) => [item, ...rows]);
      setNotice("服务单元已创建");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "服务单元创建失败");
    }
  }

  async function saveServiceInstance(service: ServiceInstance) {
    try {
      validateBillingWeight(service);
      const saved = await api<ServiceInstance>(`/api/service-instances/${service.id}`, { method: "PUT", body: JSON.stringify(service) });
      setServices((rows) => rows.map((item) => item.id === service.id ? saved : item));
      setNotice("服务单元已保存");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "服务单元保存失败");
    }
  }

  async function createRateCardLine() {
    try {
      validateRateLineConsistency(lineForm);
      const item = await api<RateCardLine>("/api/rate-card-lines", { method: "POST", body: JSON.stringify(lineForm) });
      setRateCardLines((rows) => [item, ...rows]);
      setNotice(rateCardPairNotice([lineForm as RateCardLine, ...rateCardLines]) || "价卡明细已创建");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "价卡明细创建失败");
    }
  }

  async function createProductRateCardLine() {
    try {
      validateRateLineConsistency(productRateLineForm);
      const item = await api<ProductRateCardLine>("/api/product-rate-card-lines", { method: "POST", body: JSON.stringify(productRateLineForm) });
      setProductRateCardLines((rows) => [item, ...rows]);
      setNotice("产品价卡明细已创建");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "产品价卡明细创建失败");
    }
  }

  async function saveSelectedServiceGroup() {
    if (!selectedServiceGroupId) {
      setNotice("请先选择服务组合");
      return;
    }
    await update<ServiceGroup>(
      `/api/service-groups/${selectedServiceGroupId}`,
      serviceGroupForm,
      (saved) => setServiceGroups((rows) => rows.map((group) => group.id === saved.id ? saved : group)),
      "服务组合设置已保存",
    );
  }

  async function clearTodayCapacity() {
    if (!selectedServiceGroupId) {
      setNotice("请先选择服务组合");
      return;
    }
    try {
      const result = await api<{ usage_date: string; deleted: number }>(`/api/service-groups/${selectedServiceGroupId}/daily-capacity/today`, { method: "DELETE" });
      setNotice(`已清空 ${result.usage_date} 当日货量，用量记录 ${result.deleted} 条`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "清空当日货量失败");
    }
  }

  async function remove(path: string, after: () => void) {
    try {
      await api(path, { method: "DELETE" });
      after();
      setNotice("已删除");
    } catch (error) {
      const message = error instanceof Error ? error.message : "删除失败";
      setNotice(message.includes("引用") ? "该数据已被价卡明细引用，不能直接删除" : message);
    }
  }

  async function update<T>(path: string, payload: unknown, after: (item: T) => void, message = "已保存") {
    try {
      const item = await api<T>(path, { method: "PUT", body: JSON.stringify(payload) });
      after(item);
      setNotice(message);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "保存失败");
    }
  }

  async function createCodexSession() {
    if (!codexRuntime.available) {
      setNotice(codexRuntime.detail || "Codex runtime is unavailable");
      return;
    }
    try {
      const created = await api<CodexSessionSummary>("/api/ai/codex/sessions", {
        method: "POST",
        body: JSON.stringify({ instruction: codexInstruction, model: "" }),
      });
      setCodexSessions((rows) => [created, ...rows].slice(0, 5));
      setCodexSessionId(created.session_id);
      setCodexTaskId("");
      setCodexResult(null);
      setCodexFiles([]);
      await refreshCodexHistory(created.session_id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "创建会话失败");
    }
  }

  async function runCodexTask(event: React.FormEvent) {
    event.preventDefault();
    if (!codexRuntime.available) {
      setNotice(codexRuntime.detail || "Codex runtime is unavailable");
      return;
    }
    setCodexBusy(true);
    setCodexResult(null);
    setCodexFiles([]);
    try {
      let sessionId = codexSessionId;
      if (!sessionId) {
        const created = await api<CodexSessionSummary>("/api/ai/codex/sessions", {
          method: "POST",
          body: JSON.stringify({ instruction: codexInstruction, model: "" }),
        });
        sessionId = created.session_id;
        setCodexSessions((rows) => [created, ...rows].slice(0, 5));
        setCodexSessionId(sessionId);
      }
      let taskId = codexTaskId;
      if (codexUploads.length > 0) {
        const form = new FormData();
        for (const file of codexUploads) form.append("files", file);
        form.append("session_id", sessionId);
        const token = localStorage.getItem(AUTH_TOKEN_KEY);
        const response = await fetch(`${API_BASE}/api/ai/codex/upload`, {
          method: "POST",
          ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
          body: form,
        });
        if (!response.ok) throw new Error(await readErrorMessage(response));
        const uploaded = (await response.json()) as { task_id: string; session_id: string };
        taskId = uploaded.task_id;
        sessionId = uploaded.session_id;
        setCodexTaskId(taskId);
        setCodexSessionId(sessionId);
        setCodexUploads([]);
      }
      const result = await api<CodexProcessResult>("/api/ai/codex/process", {
        method: "POST",
        body: JSON.stringify({ instruction: codexInstruction, model: "", task_id: taskId, session_id: sessionId }),
      });
      setCodexResult(result);
      setCodexFiles(result.files || []);
      setCodexTaskId(result.task_id);
      setCodexSessionId(result.session_id || sessionId);
      const sessions = await api<CodexSessionSummary[]>("/api/ai/codex/sessions").catch(() => []);
      setCodexSessions(sessions);
      await refreshCodexHistory(result.session_id || sessionId);
      setNotice("Codex API 已返回结果");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Codex API 调用失败");
    } finally {
      setCodexBusy(false);
    }
  }

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const keys = productNodes.map(nodeKey);
    const oldIndex = keys.indexOf(String(active.id));
    const newIndex = keys.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    setProductForm((current) => ({ ...current, nodes: arrayMove(productNodes, oldIndex, newIndex) }));
  }

  async function saveProduct() {
    try {
      validateBillingWeight(productForm);
      const nodes = productNodes;
      const payload = { ...productForm, nodes, service_instance_ids: nodes.filter((node) => node.type === "service_instance").map((node) => node.id) };
      if (editingProductId) {
        const product = await api<Product>(`/api/products/${editingProductId}`, { method: "PUT", body: JSON.stringify(payload) });
        setProducts((rows) => rows.map((item) => item.id === product.id ? product : item));
        resetProductEditor();
        setNotice("产品已修改");
        return;
      }
      const product = await api<Product>("/api/products", { method: "POST", body: JSON.stringify(payload) });
      setProducts((rows) => [product, ...rows]);
      resetProductEditor();
      setOrderForm((form) => ({ ...form, product_id: product.id }));
      setNotice("产品已保存");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "产品保存失败");
    }
  }

  async function calculateOrder(order: OrderInput) {
    const result = await api<CalculationResult>("/api/orders/calculate", { method: "POST", body: JSON.stringify(order) });
    setResults((rows) => [result, ...rows]);
    setNotice(`已计算订单 ${result.order_id}`);
  }

  function readImportCell(row: Record<string, unknown>, names: string[], fallback = "") {
    for (const name of names) {
      const value = row[name];
      const normalized = normalizeExcelCellText(value);
      if (normalized !== "") return normalized;
    }
    return fallback;
  }

  function readSheetHeaderValue(sheet: XLSX.WorkSheet, label: string) {
    const rows = XLSX.utils.sheet_to_json<(string | number | boolean | null)[]>(sheet, { header: 1, blankrows: false });
    const headerLabels = (rows[1] ?? []).map((item) => normalizeExcelCellText(item));
    const index = headerLabels.indexOf(label);
    return index >= 0 ? normalizeImportDateTime(readSheetCellValue(sheet, 2, index)) : "";
  }

  function readSheetDetailRows(sheet: XLSX.WorkSheet) {
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { range: 4, defval: "" });
  }

  function downloadOrderTemplate() {
    const sample: Record<string, unknown> = {
      产品: products[0]?.name ?? "",
      客户: "示例客户",
      参考单号: "DEMO-ORDER-001",
      起始国家: "CN",
      起始邮编: "518000",
      终点国家: "US",
      终点邮编: "90001",
      备注: "",
    };
    for (const element of activeElements) {
      sample[element.name] = element.code === "weight" ? 1 : 0;
    }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([sample]), "订单导入模板");
    XLSX.writeFile(workbook, "订单导入模板.xlsx");
  }

  async function importOrders(file: File) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[workbook.SheetNames[0]]);
    let skippedRows = 0;
    const payload = rows.map((row) => {
      const productText = readImportCell(row, ["产品", "产品ID", "product", "product_id"]);
      const product = products.find((item) => item.name === productText || item.id === productText);
      if (!product) {
        skippedRows += 1;
        return null;
      }
      const chargeValues: Record<string, number> = {};
      for (const element of activeElements) {
        chargeValues[element.code] = n(row[element.name] ?? row[element.code]);
      }
      return {
        customer_name: readImportCell(row, ["客户", "客户名称", "customer", "customer_name"]),
        product_id: product.id,
        reference_no: readImportCell(row, ["参考单号", "reference_no", "Reference No"]),
        origin_country: readImportCell(row, ["起始国家", "起点国家", "始发国家", "origin_country"], orderForm.origin_country),
        origin_postcode: readImportCell(row, ["起始邮编", "起点邮编", "始发邮编", "origin_postcode"], orderForm.origin_postcode),
        destination_country: readImportCell(row, ["终点国家", "目的国家", "destination_country"], orderForm.destination_country),
        destination_postcode: readImportCell(row, ["终点邮编", "目的邮编", "destination_postcode"], orderForm.destination_postcode),
        charge_values: chargeValues,
        notes: readImportCell(row, ["备注", "notes"]),
      } satisfies OrderInput;
    }).filter(Boolean) as OrderInput[];
    if (!payload.length) {
      setNotice("没有可导入的订单，请检查产品名称或产品ID是否匹配");
      return;
    }
    const created = await api<CalculationResult[]>("/api/orders/calculate/bulk", { method: "POST", body: JSON.stringify(payload) });
    setResults((current) => [...created, ...current]);
    setNotice(`已导入并计算 ${created.length} 条订单${skippedRows ? `，跳过 ${skippedRows} 行未匹配产品` : ""}`);
  }

  function downloadOfflineCostTemplate() {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet([
      {
        参考单号: "DEMO-ORDER-001",
        费用项: costItems[0]?.name ?? "操作费",
        币种: currencies[0]?.code ?? "CNY",
        金额: 100,
      },
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "线下成本导入模板");
    XLSX.writeFile(workbook, "线下成本导入模板.xlsx");
  }

  async function importOfflineCosts(file: File) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[workbook.SheetNames[0]]);
    const issues: string[] = [];
    const payload = rows.map((row, index) => {
      const referenceNo = String(row["参考单号"] ?? "").trim();
      const costItemText = String(row["费用项"] ?? "").trim();
      const currencyText = String(row["币种"] ?? "").trim();
      const amountText = String(row["金额"] ?? "").trim();
      const costItem = costItems.find((item) => item.name === costItemText || item.id === costItemText);
      const currency = currencies.find((item) => item.code === currencyText.toUpperCase() || item.name === currencyText);
      const amount = Number(row["金额"]);
      if (!referenceNo) issues.push(`第 ${index + 2} 行缺少参考单号`);
      if (!costItem) issues.push(`第 ${index + 2} 行未匹配费用项：${costItemText}`);
      if (!currency) issues.push(`第 ${index + 2} 行未匹配币种：${currencyText}`);
      if (!amountText || !Number.isFinite(amount)) issues.push(`第 ${index + 2} 行金额不是有效数字`);
      if (!referenceNo || !costItem || !currency || !amountText || !Number.isFinite(amount)) return null;
      return { reference_no: referenceNo, cost_item_id: costItem.id, currency_code: currency.code, amount };
    }).filter(Boolean);
    if (issues.length) {
      setNotice(`线下成本导入失败：${issues.slice(0, 5).join("；")}${issues.length > 5 ? `；另有 ${issues.length - 5} 行问题` : ""}`);
      return;
    }
    if (!payload.length) {
      setNotice("没有可导入的线下成本");
      return;
    }
    try {
      const imported = await api<OfflineCostImportResult>("/api/offline-costs/import", { method: "POST", body: JSON.stringify(payload) });
      const affectedOrderIds = new Set(imported.results.map((result) => result.order_id));
      setResults((current) => [...imported.results, ...current.filter((result) => !affectedOrderIds.has(result.order_id))]);
      setNotice(`已导入 ${imported.saved_count} 条线下成本，并重算 ${imported.results.length} 个订单`);
    } catch (error) {
      setNotice(error instanceof Error ? `线下成本导入失败：${error.message}` : "线下成本导入失败");
    }
  }

  function downloadActualRevenueTemplate() {
    const referenceNo = "DEMO-ORDER-001";
    const unitElement = activeElements.find((item) => item.name === "计费重" || item.code === "charge weight") ?? activeElements.find((item) => item.code === "weight") ?? activeElements[0];
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet([
      {
        参考单号: referenceNo,
        币种: currencies[0]?.code ?? "CNY",
        计费方式: "单价计费",
        价格: 10,
        要素: unitElement?.name ?? "计费重",
      },
      {
        参考单号: referenceNo,
        币种: currencies[0]?.code ?? "CNY",
        计费方式: "固定计费",
        价格: 20,
        要素: "",
      },
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "真实价格导入模板");
    XLSX.writeFile(workbook, "真实价格导入模板.xlsx");
  }

  async function importActualRevenues(file: File) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[workbook.SheetNames[0]]);
    const issues: string[] = [];
    const payload = rows.map((row, index) => {
      const referenceNo = String(row["参考单号"] ?? "").trim();
      const currencyText = String(row["币种"] ?? "").trim();
      const methodText = String(row["计费方式"] ?? "").trim();
      const priceText = String(row["价格"] ?? "").trim();
      const elementText = String(row["要素"] ?? "").trim();
      const currency = currencies.find((item) => item.code === currencyText.toUpperCase() || item.name === currencyText);
      const billingMethod = methodText === "单价计费" || methodText.toLowerCase() === "unit" ? "unit" : methodText === "固定计费" || methodText.toLowerCase() === "fixed" ? "fixed" : "";
      const element = chargeElements.find((item) => item.name === elementText || item.code === elementText || item.id === elementText);
      const price = Number(row["价格"]);
      if (!referenceNo) issues.push(`第 ${index + 2} 行缺少参考单号`);
      if (!currency) issues.push(`第 ${index + 2} 行未匹配币种：${currencyText}`);
      if (!billingMethod) issues.push(`第 ${index + 2} 行计费方式只能是单价计费或固定计费`);
      if (!priceText || !Number.isFinite(price)) issues.push(`第 ${index + 2} 行价格不是有效数字`);
      if (billingMethod === "unit" && !element) issues.push(`第 ${index + 2} 行单价计费未匹配要素：${elementText}`);
      if (!referenceNo || !currency || !billingMethod || !priceText || !Number.isFinite(price) || (billingMethod === "unit" && !element)) return null;
      return { reference_no: referenceNo, currency_code: currency.code, billing_method: billingMethod, price, charge_element_id: billingMethod === "unit" ? element?.id ?? "" : "" };
    }).filter(Boolean);
    if (issues.length) {
      setNotice(`真实价格导入失败：${issues.slice(0, 5).join("；")}${issues.length > 5 ? `；另有 ${issues.length - 5} 行问题` : ""}`);
      return;
    }
    if (!payload.length) {
      setNotice("没有可导入的真实价格");
      return;
    }
    try {
      const imported = await api<ActualRevenueImportResult>("/api/actual-revenues/import", { method: "POST", body: JSON.stringify(payload) });
      const affectedOrderIds = new Set(imported.results.map((result) => result.order_id));
      setResults((current) => [...imported.results, ...current.filter((result) => !affectedOrderIds.has(result.order_id))]);
      setNotice(`已导入 ${imported.saved_count} 条真实价格，并重算 ${imported.results.length} 个订单`);
    } catch (error) {
      setNotice(error instanceof Error ? `真实价格导入失败：${error.message}` : "真实价格导入失败");
    }
  }

  function downloadZoneRangeTemplate() {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet([
      {
        "分区": zones[0]?.name ?? "示例分区",
        "国家": zones[0]?.country ?? "US",
        "类型": zones[0]?.zone_type ?? "postcode",
        "邮编起": "90001",
        "邮编止": "90999",
        "备注": "美西示例",
      },
      {
        "分区": zones[0]?.name ?? "示例分区",
        "国家": zones[0]?.country ?? "US",
        "类型": zones[0]?.zone_type ?? "postcode",
        "邮编起": "",
        "邮编止": "",
        "备注": "留空表示该国家全部邮编",
      },
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "分区与邮编组模板");
    XLSX.writeFile(workbook, "分区与邮编组模板.xlsx");
  }

  async function importZoneRanges(file: File) {
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer);
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[workbook.SheetNames[0]]);
      let skippedRows = 0;
      const payload = rows.map((row) => {
        const zoneText = readImportCell(row, ["分区", "分区名", "zone", "zone_name", "zone_id"]);
        if (!zoneText) {
          skippedRows += 1;
          return null;
        }
        return {
          zone_name: zoneText.trim(),
          country: readImportCell(row, ["国家", "country"], "US"),
          zone_type: readImportCell(row, ["类型", "zone_type"], "postcode"),
          postcode_start: readImportCell(row, ["邮编起", "起始邮编", "postcode_start"]),
          postcode_end: readImportCell(row, ["邮编止", "终止邮编", "postcode_end"]),
          notes: readImportCell(row, ["备注", "notes"]),
        };
      }).filter(Boolean) as { zone_name: string; country: string; zone_type: string; postcode_start: string; postcode_end: string; notes: string }[];
      if (!payload.length) {
        setNotice("没有可导入的数据，请检查分区列是否填写正确");
        return;
      }
      const result = await api<ZoneImportResult>("/api/zones/import", { method: "POST", body: JSON.stringify(payload) });
      setZones(result.zones);
      setZoneRanges((current) => {
        const touchedIds = new Set(result.zone_ranges.map((item) => item.id));
        const untouched = current.filter((item) => !touchedIds.has(item.id));
        return [...result.zone_ranges, ...untouched];
      });
      setNotice(`已导入 ${result.saved_range_count} 条分区邮编组，并创建 ${result.created_zone_count} 个新分区${skippedRows ? `，跳过 ${skippedRows} 行异常数据` : ""}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "分区邮编导入失败");
      return;
    }
  }

  async function importConsolidationLinks(file: File) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[workbook.SheetNames[0]]);
    const issues: string[] = [];
    const payload = rows.map((row, index) => {
      const service = services.find((item) => item.name === String(row["服务单元"] ?? "").trim());
      const referenceNo = String(row["分单号"] ?? row["参考单号"] ?? "").trim();
      const consolidationNo = String(row["合单号"] ?? "").trim();
      const costItemText = String(row["费用项"] ?? "").trim();
      const chargeValueText = String(row["合单计费要素值"] ?? "").trim();
      const chargeValue = chargeValueText ? Number(row["合单计费要素值"]) : null;
      const consolidationCostItem = costItems.find((item) => item.name === costItemText);
      if (!service || !consolidationNo) {
        issues.push(`第 ${index + 2} 行缺少或未匹配服务单元、合单号`);
        return null;
      }
      if (!referenceNo && !costItemText) {
        issues.push(`第 ${index + 2} 行的分单号和费用项不能同时为空`);
        return null;
      }
      if (chargeValueText && !costItemText) {
        issues.push(`第 ${index + 2} 行填写合单计费要素值时必须填写费用项`);
        return null;
      }
      if (costItemText && !consolidationCostItem) {
        issues.push(`第 ${index + 2} 行未匹配费用项：${costItemText}`);
        return null;
      }
      if (chargeValue !== null && !Number.isFinite(chargeValue)) {
        issues.push(`第 ${index + 2} 行的合单计费要素值不是有效数字`);
        return null;
      }
      return {
        service_instance_id: service.id,
        reference_no: referenceNo,
        consolidation_no: consolidationNo,
        consolidation_cost_item_id: consolidationCostItem?.id ?? "",
        consolidation_charge_value: chargeValue,
      } satisfies ConsolidationImportRow;
    }).filter(Boolean) as ConsolidationImportRow[];
    if (issues.length) {
      setNotice(`合单导入失败：${issues.slice(0, 5).join("；")}${issues.length > 5 ? `；另有 ${issues.length - 5} 行问题` : ""}`);
      return;
    }
    if (!payload.length) {
      setNotice("没有可导入的合单数据");
      return;
    }
    try {
      const saved = await api<ConsolidationImportResult>("/api/consolidation-links/bulk", { method: "POST", body: JSON.stringify(payload) });
      setConsolidationLinks((current) => {
        const next = [...current];
        for (const item of saved.links) {
          const index = next.findIndex((row) => row.id === item.id || (row.service_instance_id === item.service_instance_id && row.reference_no === item.reference_no));
          if (index >= 0) next[index] = item;
          else next.push(item);
        }
        return next;
      });
      setNotice(`已保存 ${saved.saved_link_count} 条分单关系、${saved.saved_charge_value_count} 条合单费用项计费值；已自动重算受影响订单`);
    } catch (error) {
      setNotice(error instanceof Error ? `合单导入失败：${error.message}` : "合单导入失败");
    }
  }

  function downloadConsolidationTemplate() {
    const workbook = XLSX.utils.book_new();
    const exampleCostItems = costItems.slice(0, 4);
    const sheet = XLSX.utils.json_to_sheet([
      { 服务单元: services[0]?.name ?? "", 合单号: "DEMO-GROUP-001", 分单号: "DEMO-ORDER-001", 费用项: exampleCostItems[0]?.name ?? "清关费", 合单计费要素值: 100 },
      { 服务单元: services[0]?.name ?? "", 合单号: "DEMO-GROUP-001", 分单号: "DEMO-ORDER-002", 费用项: exampleCostItems[1]?.name ?? "关税", 合单计费要素值: 20 },
      { 服务单元: services[0]?.name ?? "", 合单号: "DEMO-GROUP-001", 分单号: "", 费用项: exampleCostItems[2]?.name ?? "操作费", 合单计费要素值: 3 },
      { 服务单元: services[0]?.name ?? "", 合单号: "DEMO-GROUP-001", 分单号: "", 费用项: exampleCostItems[3]?.name ?? "运费", 合单计费要素值: 5 },
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "合单映射模板");
    XLSX.writeFile(workbook, "合单映射模板.xlsx");
  }

  async function recalculateSelectedResults() {
    const orderIds = results.filter((result) => selectedResultIds.includes(result.id)).map((result) => result.order_id);
    if (!orderIds.length) {
      setNotice("请先勾选要重算的订单");
      return;
    }
    const recalculated = await api<CalculationResult[]>("/api/results/recalculate", { method: "POST", body: JSON.stringify({ order_ids: orderIds, billing_time: repriceTime }) });
    setResults((rows) => {
      const remaining = rows.filter((result) => !orderIds.includes(result.order_id));
      return [...recalculated, ...remaining];
    });
    setSelectedResultIds([]);
    setNotice(`已按 ${repriceTime} 重算 ${recalculated.length} 个订单`);
  }

  async function deleteSelectedResults() {
    const orderIds = results.filter((result) => selectedResultIds.includes(result.id)).map((result) => result.order_id);
    if (!orderIds.length) {
      setNotice("请先勾选要删除的订单");
      return;
    }
    for (const orderId of orderIds) {
      await api(`/api/orders/${orderId}`, { method: "DELETE" });
    }
    setResults((rows) => rows.filter((result) => !orderIds.includes(result.order_id)));
    setSelectedResultIds([]);
    setNotice(`已删除 ${orderIds.length} 个订单`);
  }

  function toggleResult(id: string) {
    setSelectedResultIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function toggleAllResults() {
    setSelectedResultIds((current) => current.length === results.length ? [] : results.map((result) => result.id));
  }

  async function importRateLines(file: File) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { cellDates: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const headerName = readSheetHeaderValue(sheet, "价卡名称");
    const headerServiceName = readSheetHeaderValue(sheet, "服务单元");
    const headerEffectiveStart = readSheetHeaderValue(sheet, "生效开始");
    const headerEffectiveEnd = readSheetHeaderValue(sheet, "生效结束");
    const headerStatus = readSheetHeaderValue(sheet, "状态") || "active";
    const headerNotes = readSheetHeaderValue(sheet, "备注");
    const service = services.find((item) => item.name === headerServiceName);
    if (!headerName || !service || !headerEffectiveStart) {
      setNotice("价卡头缺少必要字段，请检查价卡名称、服务单元、生效开始");
      return;
    }
    const rows = readSheetDetailRows(sheet);
    const issues: string[] = [];
    const payload = rows.map((row, index) => {
      const excelRowNo = index + 6;
      const costItemName = normalizeExcelCellText(row["费用项"]);
      const originZoneName = normalizeExcelCellText(row["起点分区"]);
      const destinationZoneName = normalizeExcelCellText(row["终点分区"]);
      const chargeElementName = normalizeExcelCellText(row["计费要素"]);
      const costItem = costItems.find((item) => item.name === costItemName);
      const origin = zones.find((item) => item.name === originZoneName);
      const destination = zones.find((item) => item.name === destinationZoneName);
      const element = chargeElements.find((item) => item.name === chargeElementName || item.code === chargeElementName);
      const serviceInstanceName = normalizeExcelCellText(row["均摊单元"]);
      const serviceInstanceId = services.find((item) => item.name === serviceInstanceName)?.id ?? "";
      if (!costItem || !origin || !destination || !element || (isAllocatedMethod(parseBillingMethod(normalizeExcelCellText(row["计费方式"]))) && !serviceInstanceId)) {
        const missing: string[] = [];
        if (!costItem) missing.push("费用项");
        if (!origin) missing.push("起点分区");
        if (!destination) missing.push("终点分区");
        if (!element) missing.push("计费要素");
        if (isAllocatedMethod(parseBillingMethod(normalizeExcelCellText(row["计费方式"]))) && !serviceInstanceId) missing.push("均摊单元");
        issues.push(`第 ${excelRowNo} 行未匹配：${missing.join("、")}`);
        return null;
      }
      return {
        rate_card_id: "",
        cost_item_id: costItem.id,
        origin_zone_id: origin.id,
        destination_zone_id: destination.id,
        sla: normalizeExcelCellText(row["SLA"]),
        charge_element_id: element.id,
        allocation_charge_element_id: (chargeElements.find((item) => item.name === normalizeExcelCellText(row["均摊计费要素"]) || item.code === normalizeExcelCellText(row["均摊计费要素"]))?.id ?? ""),
        currency_code: normalizeExcelCellText(row["币种"]) || "CNY",
        billing_method: parseBillingMethod(normalizeExcelCellText(row["计费方式"])),
        condition_expression: normalizeExcelCellText(row["条件表达式"]),
        fuel_surcharge_enabled: parseYes(row["是否计算燃油费"]),
        price: n(row["计费价格"]),
        element_start: n(row["计费要素起点"]),
        element_end: n(row["计费要素终点"]),
        step: n(row["步长"]),
        notes: normalizeExcelCellText(row["备注"]) || "Excel导入",
      };
    }).filter(Boolean) as Omit<RateCardLine, "id">[];
    if (issues.length > 0) {
      setNotice(`成本价卡导入失败：${issues.slice(0, 5).join("；")}${issues.length > 5 ? `；另有 ${issues.length - 5} 行问题` : ""}`);
      return;
    }
    if (!payload.length) {
      setNotice("没有可导入的价卡明细，请检查Excel里的价卡、费用项、分区、计费要素是否匹配基础数据");
      return;
    }
    try {
      validateRateLineBatch(payload);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "价卡明细条件配置不一致");
      return;
    }
    try {
      const created = await api<{ card: RateCard; lines: RateCardLine[] }>("/api/rate-cards/import", {
        method: "POST",
        body: JSON.stringify({
          header: {
            name: headerName,
            service_instance_id: service.id,
            effective_start: headerEffectiveStart,
            effective_end: headerEffectiveEnd,
            status: headerStatus,
            notes: headerNotes,
          },
          lines: payload,
        }),
      });
      setRateCards((cards) => replaceRateCardState(cards, created.card));
      setRateCardLines((lines) => replaceRateCardLinesState(lines, created.card.id, created.lines));
      setSelectedRateCardId(created.card.id);
      setLineForm((form) => ({ ...form, rate_card_id: created.card.id }));
      setNotice(`已导入并覆盖成本价卡头，写入 ${created.lines.length} 条价卡明细`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "成本价卡导入失败");
    }
  }

  function exportRateLines() {
    const selectedCard = rateCards.find((card) => card.id === selectedRateCardId) ?? rateCards.find((card) => card.id === lineForm.rate_card_id);
    const exportLines = selectedCard ? rateCardLines.filter((line) => line.rate_card_id === selectedCard.id) : rateCardLines;
    if (exportLines.length === 0) {
      setNotice("当前价卡没有可导出的明细");
      return;
    }

    const rows = exportLines.map((line) => ({
      费用项: costItems.find((item) => item.id === line.cost_item_id)?.name ?? "",
      起点分区: zones.find((zone) => zone.id === line.origin_zone_id)?.name ?? "",
      终点分区: zones.find((zone) => zone.id === line.destination_zone_id)?.name ?? "",
      SLA: line.sla,
      是否计算燃油费: yesNo(line.fuel_surcharge_enabled),
      计费要素: chargeElements.find((element) => element.id === line.charge_element_id)?.name ?? "",
      均摊计费要素: chargeElements.find((element) => element.id === line.allocation_charge_element_id)?.name ?? "",
      币种: line.currency_code,
      计费方式: billingMethodLabel(line.billing_method),
      条件表达式: line.condition_expression,
      计费价格: line.price,
      计费要素起点: line.element_start,
      计费要素终点: line.element_end,
      步长: line.step,
      备注: line.notes,
    }));
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["成本价卡导入模板"],
      ["价卡名称", "服务单元", "生效开始", "生效结束", "状态", "备注"],
      [selectedCard?.name ?? "", serviceMap.get(selectedCard?.service_instance_id ?? "")?.name ?? "", normalizeExportDateTime(selectedCard?.effective_start), normalizeExportDateTime(selectedCard?.effective_end), selectedCard?.status ?? "active", selectedCard?.notes ?? ""],
      [],
      ["费用项", "起点分区", "终点分区", "SLA", "是否计算燃油费", "计费要素", "均摊计费要素", "币种", "计费方式", "条件表达式", "计费价格", "计费要素起点", "计费要素终点", "步长", "备注"],
    ]);
    XLSX.utils.sheet_add_json(sheet, rows, { origin: "A6", skipHeader: true });
    sheet["!cols"] = [
      { wch: 24 },
      { wch: 18 },
      { wch: 16 },
      { wch: 16 },
      { wch: 12 },
      { wch: 16 },
      { wch: 10 },
      { wch: 16 },
      { wch: 12 },
      { wch: 14 },
      { wch: 14 },
      { wch: 10 },
      { wch: 20 },
    ];
    XLSX.utils.book_append_sheet(workbook, sheet, "成本价卡");
    XLSX.writeFile(workbook, `成本价卡导入模板-${safeFileName(selectedCard?.name ?? "新价卡")}.xlsx`);
    setNotice(`已导出成本价卡模板，包含 ${exportLines.length} 条明细`);
  }

  async function importProductRateLines(file: File) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { cellDates: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const headerName = readSheetHeaderValue(sheet, "价卡名称");
    const headerProductName = readSheetHeaderValue(sheet, "产品");
    const headerEffectiveStart = readSheetHeaderValue(sheet, "生效开始");
    const headerEffectiveEnd = readSheetHeaderValue(sheet, "生效结束");
    const headerStatus = readSheetHeaderValue(sheet, "状态") || "active";
    const headerNotes = readSheetHeaderValue(sheet, "备注");
    const product = products.find((item) => item.name === headerProductName);
    if (!headerName || !product || !headerEffectiveStart) {
      setNotice("产品价卡头缺少必要字段，请检查价卡名称、产品、生效开始");
      return;
    }
    const rows = readSheetDetailRows(sheet);
    const issues: string[] = [];
    const payload = rows.map((row, index) => {
      const excelRowNo = index + 6;
      const costItemName = normalizeExcelCellText(row["费用项"]);
      const originZoneName = normalizeExcelCellText(row["起点分区"]);
      const destinationZoneName = normalizeExcelCellText(row["终点分区"]);
      const chargeElementName = normalizeExcelCellText(row["计费要素"]);
      const costItem = costItems.find((item) => item.name === costItemName);
      const origin = zones.find((item) => item.name === originZoneName);
      const destination = zones.find((item) => item.name === destinationZoneName);
      const element = chargeElements.find((item) => item.name === chargeElementName || item.code === chargeElementName);
      const serviceInstanceName = normalizeExcelCellText(row["均摊单元"]);
      const serviceInstanceId = services.find((item) => item.name === serviceInstanceName)?.id ?? "";
      if (!costItem || !origin || !destination || !element || (isAllocatedMethod(parseBillingMethod(normalizeExcelCellText(row["计费方式"]))) && !serviceInstanceId)) {
        const missing: string[] = [];
        if (!costItem) missing.push("费用项");
        if (!origin) missing.push("起点分区");
        if (!destination) missing.push("终点分区");
        if (!element) missing.push("计费要素");
        if (isAllocatedMethod(parseBillingMethod(normalizeExcelCellText(row["计费方式"]))) && !serviceInstanceId) missing.push("均摊单元");
        issues.push(`第 ${excelRowNo} 行未匹配：${missing.join("、")}`);
        return null;
      }
      return {
        product_rate_card_id: "",
        cost_item_id: costItem.id,
        origin_zone_id: origin.id,
        destination_zone_id: destination.id,
        sla: normalizeExcelCellText(row["SLA"]),
        service_instance_id: serviceInstanceId,
        charge_element_id: element.id,
        allocation_charge_element_id: (chargeElements.find((item) => item.name === normalizeExcelCellText(row["均摊计费要素"]) || item.code === normalizeExcelCellText(row["均摊计费要素"]))?.id ?? ""),
        currency_code: normalizeExcelCellText(row["币种"]) || "CNY",
        billing_method: parseBillingMethod(normalizeExcelCellText(row["计费方式"])),
        condition_expression: normalizeExcelCellText(row["条件表达式"]),
        fuel_surcharge_enabled: parseYes(row["是否计算燃油费"]),
        price: n(row["计费价格"]),
        element_start: n(row["计费要素起点"]),
        element_end: n(row["计费要素终点"]),
        step: n(row["步长"]),
        notes: normalizeExcelCellText(row["备注"]) || "Excel导入",
      };
    }).filter(Boolean) as Omit<ProductRateCardLine, "id">[];
    if (issues.length > 0) {
      setNotice(`产品价卡导入失败：${issues.slice(0, 5).join("；")}${issues.length > 5 ? `；另有 ${issues.length - 5} 行问题` : ""}`);
      return;
    }
    if (!payload.length) {
      setNotice("没有可导入的产品价卡明细，请检查Excel里的价卡、费用项、分区、计费要素是否匹配基础数据");
      return;
    }
    try {
      validateRateLineBatch(payload);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "产品价卡明细条件配置不一致");
      return;
    }
    try {
      const created = await api<{ card: ProductRateCard; lines: ProductRateCardLine[] }>("/api/product-rate-cards/import", {
        method: "POST",
        body: JSON.stringify({
          header: {
            name: headerName,
            product_id: product.id,
            effective_start: headerEffectiveStart,
            effective_end: headerEffectiveEnd,
            status: headerStatus,
            notes: headerNotes,
          },
          lines: payload,
        }),
      });
      setProductRateCards((cards) => replaceProductRateCardState(cards, created.card));
      setProductRateCardLines((lines) => replaceProductRateCardLinesState(lines, created.card.id, created.lines));
      setSelectedProductRateCardId(created.card.id);
      setProductRateLineForm((form) => ({ ...form, product_rate_card_id: created.card.id }));
      setNotice(`已导入并覆盖产品价卡头，写入 ${created.lines.length} 条产品价卡明细`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "产品价卡导入失败");
    }
  }

  function exportProductRateLines() {
    const selectedCard = productRateCards.find((card) => card.id === selectedProductRateCardId) ?? productRateCards.find((card) => card.id === productRateLineForm.product_rate_card_id);
    const exportLines = selectedCard ? productRateCardLines.filter((line) => line.product_rate_card_id === selectedCard.id) : productRateCardLines;
    if (exportLines.length === 0) {
      setNotice("当前产品价卡没有可导出的明细");
      return;
    }
    const rows = exportLines.map((line) => ({
      费用项: costItems.find((item) => item.id === line.cost_item_id)?.name ?? "",
      起点分区: zones.find((zone) => zone.id === line.origin_zone_id)?.name ?? "",
      终点分区: zones.find((zone) => zone.id === line.destination_zone_id)?.name ?? "",
      SLA: line.sla,
      均摊单元: services.find((service) => service.id === line.service_instance_id)?.name ?? "",
      是否计算燃油费: yesNo(line.fuel_surcharge_enabled),
      计费要素: chargeElements.find((element) => element.id === line.charge_element_id)?.name ?? "",
      均摊计费要素: chargeElements.find((element) => element.id === line.allocation_charge_element_id)?.name ?? "",
      币种: line.currency_code,
      计费方式: billingMethodLabel(line.billing_method),
      条件表达式: line.condition_expression,
      计费价格: line.price,
      计费要素起点: line.element_start,
      计费要素终点: line.element_end,
      步长: line.step,
      备注: line.notes,
    }));
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["产品价卡导入模板"],
      ["价卡名称", "产品", "生效开始", "生效结束", "状态", "备注"],
      [selectedCard?.name ?? "", products.find((item) => item.id === selectedCard?.product_id)?.name ?? "", normalizeExportDateTime(selectedCard?.effective_start), normalizeExportDateTime(selectedCard?.effective_end), selectedCard?.status ?? "active", selectedCard?.notes ?? ""],
      [],
      ["费用项", "起点分区", "终点分区", "SLA", "均摊单元", "是否计算燃油费", "计费要素", "均摊计费要素", "币种", "计费方式", "条件表达式", "计费价格", "计费要素起点", "计费要素终点", "步长", "备注"],
    ]);
    XLSX.utils.sheet_add_json(sheet, rows, { origin: "A6", skipHeader: true });
    XLSX.utils.book_append_sheet(workbook, sheet, "产品价卡");
    XLSX.writeFile(workbook, `产品价卡导入模板-${safeFileName(selectedCard?.name ?? "新价卡")}.xlsx`);
    setNotice(`已导出产品价卡模板，包含 ${exportLines.length} 条明细`);
  }

  function rateCardPairNotice(lines: RateCardLine[]) {
    const groups = new Map<string, Set<string>>();
    for (const line of lines) {
      if (line.billing_method !== "first" && line.billing_method !== "continued") continue;
      const key = [line.rate_card_id, line.cost_item_id, line.origin_zone_id, line.destination_zone_id, line.charge_element_id, line.currency_code].join("|");
      if (!groups.has(key)) groups.set(key, new Set());
      groups.get(key)?.add(line.billing_method);
    }
    for (const methods of groups.values()) {
      if (!methods.has("first") || !methods.has("continued")) return "提示：首重计费和续重计费应该成对维护。";
    }
    return "";
  }

  function exportResults() {
    const rows = results.flatMap((result) => {
      const product = products.find((item) => item.id === result.product_id);
      const costRows = result.segment_costs.map((segment) => ({
        明细类型: "成本",
        订单号: result.order_id,
        参考单号: result.reference_no,
        产品: product?.name ?? result.product_id,
        服务单元: segment.service_name,
        服务组合: segment.service_group_name ?? "",
        价卡: segment.rate_card_name ?? "",
        费用项: segment.cost_item_name ?? "",
        起点分区: segment.origin_zone_name ?? "",
        终点分区: segment.destination_zone_name ?? "",
        计费要素: segment.charge_element_name ?? "",
        计费方式: billingMethodLabel(segment.billing_method),
        区间起点: segment.interval_start ?? "",
        区间终点: segment.interval_end ?? "",
        计费数量: segment.billable_quantity ?? "",
        币种: segment.currency_code ?? "",
        原币成本: segment.original_cost ?? "",
        汇率: segment.exchange_rate ?? "",
        单价或价格: segment.price ?? "",
        人民币金额: segment.cost,
        总成本: result.total_cost,
        收入: result.revenue,
        毛利: result.profit,
        毛利率: result.margin_rate,
      }));
      const revenueSegments = result.revenue_segments?.length ? result.revenue_segments : [{ service_name: product?.name ?? result.product_id, cost_item_name: "收入", cost: result.revenue, explanation: "收入汇总" } as SegmentCost];
      const revenueRows = revenueSegments.map((segment) => ({
        明细类型: "收入",
        订单号: result.order_id,
        参考单号: result.reference_no,
        产品: product?.name ?? result.product_id,
        服务单元: segment.service_name,
        服务组合: segment.service_group_name ?? "",
        价卡: segment.rate_card_name ?? "",
        费用项: segment.cost_item_name ?? "",
        起点分区: segment.origin_zone_name ?? "",
        终点分区: segment.destination_zone_name ?? "",
        计费要素: segment.charge_element_name ?? "",
        计费方式: billingMethodLabel(segment.billing_method),
        区间起点: segment.interval_start ?? "",
        区间终点: segment.interval_end ?? "",
        计费数量: segment.billable_quantity ?? "",
        币种: segment.currency_code ?? "",
        原币成本: segment.original_cost ?? "",
        汇率: segment.exchange_rate ?? "",
        单价或价格: segment.price ?? "",
        人民币金额: segment.cost,
        总成本: result.total_cost,
        收入: result.revenue,
        毛利: result.profit,
        毛利率: result.margin_rate,
      }));
      return [...costRows, ...revenueRows];
    });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "计算结果");
    XLSX.writeFile(workbook, "PMS计算结果.xlsx");
  }

  function revenueSegmentsFor(result: CalculationResult): SegmentCost[] {
    if (result.revenue_segments?.length) return result.revenue_segments;
    const product = products.find((item) => item.id === result.product_id);
    return [{
      sequence: 0,
      service_instance_id: result.product_id,
      service_name: product?.name ?? result.product_id,
      module: "收入",
      supplier: "产品",
      cost_item_name: "收入",
      cost: result.revenue,
      explanation: "收入汇总",
    }];
  }

  if (!authChecked) {
    return <div className="login-shell"><div className="login-loading">正在进入系统...</div></div>;
  }

  if (!currentUser) {
    return (
      <div className="login-shell">
        <section className="login-hero">
          <div className="login-copy">
            <span>PMS</span>
            <h1>物流定价管理</h1>
            <p>有标准、可衡量、易感知</p>
          </div>
          <form className="login-panel" onSubmit={login}>
            <div>
              <h2>登录系统</h2>
              <p>使用管理员或员工账号进入工作台</p>
            </div>
            <label>用户名<input autoFocus value={loginForm.username} onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })} /></label>
            <label>密码<input type="password" value={loginForm.password} onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })} /></label>
            <button className="primary"><ShieldCheck size={16} />登录</button>
            <p className="login-notice">{notice}</p>
          </form>
        </section>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">P</div><div><h1>PMS 演示</h1><p>产品组合、价卡与成本计算</p></div></div>
        <nav>
          {visibleNavItems.map(([key, Icon, label]) => (
            <button key={key} className={clsx("nav-item", activeTab === key && "active")} onClick={() => setActiveTab(key)}>
              <Icon size={18} />{label}
            </button>
          ))}
        </nav>
        <div className="account-card">
          <strong>{currentUser.display_name || currentUser.username}</strong>
          <span>{currentUser.role === "admin" ? "管理员" : "员工"} · {currentUser.username}</span>
          <button className="secondary" onClick={logout}><LogOut size={16} />退出登录</button>
        </div>
        <button className="secondary full" onClick={() => loadAll().catch((error) => setNotice(String(error)))}><RefreshCw size={16} />刷新数据</button>
        <p className="status">{notice}</p>
      </aside>
      <main>
        <header className="topbar"><div><p className="eyebrow">供应商服务单元成本演示</p><h2>{visibleNavItems.find(([key]) => key === activeTab)?.[2]}</h2></div></header>

        {activeTab === "productModel" && <ProductModelPage onConfigure={() => setActiveTab("products")} />}

        {activeTab === "users" && (
          <section className="workspace account-layout">
            <div className="panel account-panel">
              <form className="form-panel" onSubmit={updateProfile}>
                <h3>我的账号</h3>
                <label>用户 ID<input value={currentUser.id} disabled /></label>
                <label>登录名<input value={currentUser.username} disabled /></label>
                <label>姓名<input value={profileForm.display_name} onChange={(e) => setProfileForm({ display_name: e.target.value })} /></label>
                <button className="primary"><Check size={16} />保存姓名</button>
              </form>
              <form className="form-panel" onSubmit={changePassword}>
                <h3>修改密码</h3>
                <label>旧密码<input type="password" value={passwordForm.old_password} onChange={(e) => setPasswordForm({ ...passwordForm, old_password: e.target.value })} /></label>
                <label>新密码<input type="password" value={passwordForm.new_password} onChange={(e) => setPasswordForm({ ...passwordForm, new_password: e.target.value })} /></label>
                <button className="secondary"><KeyRound size={16} />修改密码</button>
              </form>
            </div>
            {currentUser.role === "admin" && (
              <>
                <form className="panel form-panel" onSubmit={createUser}>
                  <h3>新增员工</h3>
                  <label>用户名<input value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} /></label>
                  <label>姓名<input value={userForm.display_name} onChange={(e) => setUserForm({ ...userForm, display_name: e.target.value })} /></label>
                  <label>角色<select value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}><option value="employee">员工</option><option value="admin">管理员</option></select></label>
                  <label>初始密码<input type="password" value={userForm.initial_password} onChange={(e) => setUserForm({ ...userForm, initial_password: e.target.value })} /></label>
                  <button className="primary"><Plus size={16} />创建账号</button>
                </form>
                <div className="panel">
                  <div className="panel-head">
                    <h3>员工列表</h3>
                    <button className="secondary" onClick={() => api<CurrentUser[]>("/api/users").then(setUsers).catch((error) => setNotice(String(error)))}><RefreshCw size={16} />刷新</button>
                  </div>
                  <div className="user-list">
                    {users.map((user) => (
                      <div className="user-row" key={user.id}>
                        <div>
                          <strong>{user.display_name || user.username}</strong>
                          <span>{user.username}</span>
                        </div>
                        <b>{user.role === "admin" ? "管理员" : "员工"}</b>
                        <em>{user.status === "active" ? "启用" : user.status}</em>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {activeTab === "services" && (
          <section className="workspace two-column service-unit-layout">
            <form className="panel form-panel" onSubmit={createServiceInstance}>
              <h3>创建服务单元</h3>
              <label>服务名称<input value={serviceForm.name} onChange={(e) => setServiceForm({ ...serviceForm, name: e.target.value })} /></label>
              <label>服务端<select value={serviceForm.module} onChange={(e) => setServiceForm({ ...serviceForm, module: e.target.value })}>{serviceSegmentOptions(serviceForm.module).map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
              <label>供应商<input value={serviceForm.supplier} onChange={(e) => setServiceForm({ ...serviceForm, supplier: e.target.value })} /></label>
              <BillingWeightFields
                useBillingWeight={serviceForm.use_billing_weight}
                dimFactor={serviceForm.dim_factor}
                onUseChange={(value) => setServiceForm({ ...serviceForm, use_billing_weight: value })}
                onDimFactorChange={(value) => setServiceForm({ ...serviceForm, dim_factor: value })}
              />
              <button className="primary"><Plus size={16} />新增服务单元</button>
            </form>
            <div className="cards-grid">
              {services.map((service) => <article className="service-card" key={service.id}><div className="card-head"><span>{service.module}</span><button className="icon-button" onClick={() => remove(`/api/service-instances/${service.id}`, () => setServices((rows) => rows.filter((row) => row.id !== service.id)))}><Trash2 size={16} /></button></div><h3>{service.name}</h3><p>{service.supplier}</p><label>服务端<select value={service.module} onChange={(event) => setServices((rows) => rows.map((item) => item.id === service.id ? { ...item, module: event.target.value } : item))}>{serviceSegmentOptions(service.module).map((name) => <option key={name} value={name}>{name}</option>)}</select></label><BillingWeightFields useBillingWeight={service.use_billing_weight} dimFactor={service.dim_factor} onUseChange={(value) => setServices((rows) => rows.map((item) => item.id === service.id ? { ...item, use_billing_weight: value } : item))} onDimFactorChange={(value) => setServices((rows) => rows.map((item) => item.id === service.id ? { ...item, dim_factor: value } : item))} /><div className="metrics"><span>{service.status}</span><button className="secondary" onClick={() => saveServiceInstance(service)}><Check size={16} />保存</button></div></article>)}
            </div>
          </section>
        )}

        {activeTab === "serviceGroups" && (
          <section className="workspace service-group-layout">
            <div className="panel form-panel">
              <h3>创建服务组合</h3>
              <label>服务组合名称<input value={serviceGroupForm.name} onChange={(e) => setServiceGroupForm({ ...serviceGroupForm, name: e.target.value })} /></label>
              <label>服务端<select value={serviceGroupForm.module} onChange={(e) => setServiceGroupForm({ ...serviceGroupForm, module: e.target.value })}>{serviceSegmentOptions(serviceGroupForm.module).map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
              <label>选择策略<select value={serviceGroupForm.selection_strategy} onChange={(e) => setServiceGroupForm({ ...serviceGroupForm, selection_strategy: e.target.value as SelectionStrategy })}><option value="priority">优先级</option><option value="density_ratio">泡比分配</option><option value="daily_capacity">每天货量能力</option><option value="lowest_cost">最低成本（待扩展）</option><option value="fastest_sla">最快时效（待扩展）</option></select></label>
              <button className="primary" onClick={() => create<ServiceGroup>("/api/service-groups", serviceGroupForm, (item) => { setServiceGroups((rows) => [item, ...rows]); setSelectedServiceGroupId(item.id); setServiceGroupMemberForm((form) => ({ ...form, service_group_id: item.id })); }, "服务组合已创建")}><Plus size={16} />新增服务组合</button>
              <button className="secondary" onClick={saveSelectedServiceGroup}><Check size={16} />保存当前服务组合设置</button>
              <button className="secondary" onClick={clearTodayCapacity}><RefreshCw size={16} />清空当日货量</button>
              <div className="mini-table">
                {serviceGroups.map((group) => (
                  <button type="button" className={clsx("group-list-item", selectedServiceGroupId === group.id && "active")} key={group.id} onClick={() => selectServiceGroup(group.id)}>
                    <strong>{group.name}</strong>
                    <span>{group.module} · {strategyLabel(group.selection_strategy)} · {memberCount(group.id)}个成员</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="panel form-panel">
              <h3>服务组合成员</h3>
              <label>当前服务组合<select value={selectedServiceGroupId} onChange={(e) => selectServiceGroup(e.target.value)}>{serviceGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
              <div className="form-grid">
                <label>成员服务<select value={serviceGroupMemberForm.service_instance_id} onChange={(e) => setServiceGroupMemberForm({ ...serviceGroupMemberForm, service_instance_id: e.target.value })}>{services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
                <label>依赖上游<select value={serviceGroupMemberForm.upstream_service_instance_id} onChange={(e) => setServiceGroupMemberForm({ ...serviceGroupMemberForm, upstream_service_instance_id: e.target.value })}><option value="">不限制</option>{services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
              </div>
              <DensityRangeFields
                start={serviceGroupMemberForm.density_start}
                end={serviceGroupMemberForm.density_end}
                onChange={(values) => setServiceGroupMemberForm({ ...serviceGroupMemberForm, ...values })}
              />
              <div className="form-grid">
                <label>优先级<input type="number" value={serviceGroupMemberForm.priority} onChange={(e) => setServiceGroupMemberForm({ ...serviceGroupMemberForm, priority: n(e.target.value, 100) })} /></label>
                <label>每日能力 kg<input type="number" step="0.01" value={serviceGroupMemberForm.daily_capacity_kg || ""} onChange={(e) => setServiceGroupMemberForm({ ...serviceGroupMemberForm, daily_capacity_kg: n(e.target.value) })} /></label>
                <label>备注<input value={serviceGroupMemberForm.notes} onChange={(e) => setServiceGroupMemberForm({ ...serviceGroupMemberForm, notes: e.target.value })} /></label>
              </div>
              <button className="primary" onClick={() => create<ServiceGroupMember>("/api/service-group-members", { ...serviceGroupMemberForm, service_group_id: selectedServiceGroupId || serviceGroupMemberForm.service_group_id }, (item) => setServiceGroupMembers((rows) => [...rows, item]), "服务组合成员已新增")}><Plus size={16} />新增成员</button>
              <ServiceGroupMemberTable
                members={selectedGroupMembers}
                services={serviceMap}
                onSave={(id, values) => update<ServiceGroupMember>(`/api/service-group-members/${id}`, { ...serviceGroupMembers.find((member) => member.id === id), ...values, priority: n(values.priority, 100), daily_capacity_kg: n(values.daily_capacity_kg) }, (saved) => setServiceGroupMembers((rows) => rows.map((member) => member.id === id ? saved : member)), "服务组合成员已保存")}
                onDelete={(id) => remove(`/api/service-group-members/${id}`, () => setServiceGroupMembers((rows) => rows.filter((member) => member.id !== id)))}
              />
            </div>
          </section>
        )}

        {activeTab === "masters" && (
          <section className="workspace master-grid">
            <MasterPanel title="服务端" icon={<Boxes size={18} />} form={<><label>名称<input value={serviceSegmentForm.name} onChange={(e) => setServiceSegmentForm({ ...serviceSegmentForm, name: e.target.value })} /></label><label>状态<select value={serviceSegmentForm.status} onChange={(e) => setServiceSegmentForm({ ...serviceSegmentForm, status: e.target.value })}><option value="active">启用</option><option value="inactive">停用</option></select></label><label>备注<input value={serviceSegmentForm.notes} onChange={(e) => setServiceSegmentForm({ ...serviceSegmentForm, notes: e.target.value })} /></label><button className="primary" onClick={() => create<ServiceSegment>("/api/service-segments", serviceSegmentForm, (item) => { setServiceSegments((rows) => [...rows, item]); setServiceSegmentForm({ name: "", status: "active", notes: "" }); }, "服务端已创建")}><Plus size={16} />新增</button></>} rows={serviceSegments.map((item) => ({ id: item.id, cells: [item.name, item.status === "active" ? "启用" : "停用", item.notes], editFields: [{ key: "name", label: "名称", value: item.name }, { key: "status", label: "状态", value: item.status }, { key: "notes", label: "备注", value: item.notes }] }))} onSave={(id, values) => update<ServiceSegment>(`/api/service-segments/${id}`, { ...serviceSegments.find((item) => item.id === id), ...values }, (saved) => setServiceSegments((rows) => rows.map((item) => item.id === id ? saved : item)))} onDelete={(id) => remove(`/api/service-segments/${id}`, () => setServiceSegments((rows) => rows.filter((item) => item.id !== id)))} />
            <MasterPanel title="费用项" icon={<Tags size={18} />} form={<><label>名称<input value={costItemForm.name} onChange={(e) => setCostItemForm({ ...costItemForm, name: e.target.value })} /></label><label>分类<input value={costItemForm.category} onChange={(e) => setCostItemForm({ ...costItemForm, category: e.target.value })} /></label><button className="primary" onClick={() => create<CostItem>("/api/cost-items", costItemForm, (item) => setCostItems((rows) => [...rows, item]), "费用项已创建")}><Plus size={16} />新增</button></>} rows={costItems.map((item) => ({ id: item.id, cells: [item.name, item.category], editFields: [{ key: "name", label: "名称", value: item.name }, { key: "category", label: "分类", value: item.category }] }))} onSave={(id, values) => update<CostItem>(`/api/cost-items/${id}`, { ...costItems.find((item) => item.id === id), ...values }, (saved) => setCostItems((rows) => rows.map((item) => item.id === id ? saved : item)))} onDelete={(id) => remove(`/api/cost-items/${id}`, () => setCostItems((rows) => rows.filter((item) => item.id !== id)))} />
            <MasterPanel title="分区" icon={<MapPinned size={18} />} form={<><label>分区名<input value={zoneForm.name} onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })} /></label><div className="form-grid"><label>国家<input value={zoneForm.country} onChange={(e) => setZoneForm({ ...zoneForm, country: e.target.value })} /></label><label>类型<input value={zoneForm.zone_type} onChange={(e) => setZoneForm({ ...zoneForm, zone_type: e.target.value })} /></label></div><p className="hint">分区只维护名称、国家和类型，具体邮编段在“分区邮编组”里维护。</p><button className="primary" onClick={() => create<Zone>("/api/zones", zoneForm, (item) => setZones((rows) => [...rows, item]), "分区已创建")}><Plus size={16} />新增</button></>} rows={zones.map((item) => ({ id: item.id, cells: [item.name, item.country, item.zone_type], editFields: [{ key: "name", label: "名称", value: item.name }, { key: "country", label: "国家", value: item.country }, { key: "zone_type", label: "类型", value: item.zone_type }] }))} onSave={(id, values) => update<Zone>(`/api/zones/${id}`, { ...zones.find((item) => item.id === id), ...values }, (saved) => setZones((rows) => rows.map((item) => item.id === id ? saved : item)))} onDelete={(id) => remove(`/api/zones/${id}`, () => { setZones((rows) => rows.filter((item) => item.id !== id)); setZoneRanges((rows) => rows.filter((item) => item.zone_id !== id)); })} />
            <MasterPanel title="分区邮编组" icon={<MapPinned size={18} />} form={<><label>所属分区<select value={zoneRangeForm.zone_id} onChange={(e) => setZoneRangeForm({ ...zoneRangeForm, zone_id: e.target.value })}>{zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}</select></label><div className="form-grid"><label>邮编起<input placeholder="留空=该分区国家全部邮编" value={zoneRangeForm.postcode_start} onChange={(e) => setZoneRangeForm({ ...zoneRangeForm, postcode_start: e.target.value })} /></label><label>邮编止<input placeholder="留空=该分区国家全部邮编" value={zoneRangeForm.postcode_end} onChange={(e) => setZoneRangeForm({ ...zoneRangeForm, postcode_end: e.target.value })} /></label></div><p className="hint">单条新增仍然可用；Excel 导入现在支持同一张表同时创建分区和该分区下的邮编组。</p><button className="primary" onClick={() => create<ZoneRange>("/api/zone-ranges", zoneRangeForm, (item) => setZoneRanges((rows) => [...rows, item]), "邮编组已创建")}><Plus size={16} />新增</button><button className="secondary" onClick={downloadZoneRangeTemplate}><Download size={16} />下载模板</button><label className="file-drop small"><Upload size={20} /><span>导入分区与邮编组 Excel</span><input type="file" accept=".xls,.xlsx,.csv" onChange={(e) => e.target.files?.[0] && importZoneRanges(e.target.files[0])} /></label></>} rows={zoneRanges.filter((item) => !zoneRangeForm.zone_id || item.zone_id === zoneRangeForm.zone_id).map((item) => ({ id: item.id, cells: [zones.find((zone) => zone.id === item.zone_id)?.name ?? item.zone_id, item.postcode_start || item.postcode_end ? `${item.postcode_start}-${item.postcode_end}` : "全部邮编"], editFields: [{ key: "zone_id", label: "分区ID", value: item.zone_id }, { key: "postcode_start", label: "邮编起", value: item.postcode_start }, { key: "postcode_end", label: "邮编止", value: item.postcode_end }] }))} onSave={(id, values) => update<ZoneRange>(`/api/zone-ranges/${id}`, { ...zoneRanges.find((item) => item.id === id), ...values }, (saved) => setZoneRanges((rows) => rows.map((item) => item.id === id ? saved : item)))} onDelete={(id) => remove(`/api/zone-ranges/${id}`, () => setZoneRanges((rows) => rows.filter((item) => item.id !== id)))} />
            <MasterPanel title="计费要素" icon={<Ruler size={18} />} form={<><div className="form-grid"><label>编码<input value={elementForm.code} onChange={(e) => setElementForm({ ...elementForm, code: e.target.value })} /></label><label>名称<input value={elementForm.name} onChange={(e) => setElementForm({ ...elementForm, name: e.target.value })} /></label></div><button className="primary" onClick={() => create<ChargeElement>("/api/charge-elements", elementForm, (item) => setChargeElements((rows) => [...rows, item]), "计费要素已创建")}><Plus size={16} />新增</button></>} rows={chargeElements.map((item) => ({ id: item.id, cells: [item.code, item.name], editFields: [{ key: "code", label: "编码", value: item.code }, { key: "name", label: "名称", value: item.name }] }))} onSave={(id, values) => update<ChargeElement>(`/api/charge-elements/${id}`, { ...chargeElements.find((item) => item.id === id), ...values }, (saved) => setChargeElements((rows) => rows.map((item) => item.id === id ? saved : item)))} onDelete={(id) => remove(`/api/charge-elements/${id}`, () => setChargeElements((rows) => rows.filter((item) => item.id !== id)))} />
            <MasterPanel title="币种" icon={<Banknote size={18} />} form={<><div className="form-grid"><label>编码<input value={currencyForm.code} onChange={(e) => setCurrencyForm({ ...currencyForm, code: e.target.value.toUpperCase() })} /></label><label>名称<input value={currencyForm.name} onChange={(e) => setCurrencyForm({ ...currencyForm, name: e.target.value })} /></label></div><label>折人民币汇率<input type="number" step="0.0001" value={currencyForm.rate_to_base} onChange={(e) => setCurrencyForm({ ...currencyForm, rate_to_base: n(e.target.value, 1) })} /></label><button className="primary" onClick={() => create<Currency>("/api/currencies", currencyForm, (item) => setCurrencies((rows) => [...rows, item]), "币种已创建")}><Plus size={16} />新增</button></>} rows={currencies.map((item) => ({ id: item.id, cells: [item.code, item.name, item.rate_to_base], editFields: [{ key: "code", label: "编码", value: item.code }, { key: "name", label: "名称", value: item.name }, { key: "rate_to_base", label: "汇率", value: item.rate_to_base }] }))} onSave={(id, values) => update<Currency>(`/api/currencies/${id}`, { ...currencies.find((item) => item.id === id), ...values, rate_to_base: n(values.rate_to_base, 1) }, (saved) => setCurrencies((rows) => rows.map((item) => item.id === id ? saved : item)))} onDelete={(id) => remove(`/api/currencies/${id}`, () => setCurrencies((rows) => rows.filter((item) => item.id !== id)))} />
          </section>
        )}

        {activeTab === "rateCards" && (
          <section className="workspace rate-layout">
            <div className="panel form-panel">
              <h3>价卡头</h3>
              <label>价卡名称<input value={rateCardForm.name} onChange={(e) => setRateCardForm({ ...rateCardForm, name: e.target.value })} /></label>
              <label>服务单元<select value={rateCardForm.service_instance_id} onChange={(e) => setRateCardForm({ ...rateCardForm, service_instance_id: e.target.value })}>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              <label>生效开始<input value={rateCardForm.effective_start} onChange={(e) => setRateCardForm({ ...rateCardForm, effective_start: e.target.value })} /></label>
              <label>生效结束<input value={rateCardForm.effective_end} onChange={(e) => setRateCardForm({ ...rateCardForm, effective_end: e.target.value })} /></label>
              <button className="primary" onClick={() => create<RateCard>("/api/rate-cards", rateCardForm, (item) => setRateCards((rows) => [item, ...rows]), "价卡已创建")}><Plus size={16} />创建价卡</button>
              <div className="subsection-head">
                <h4>价卡头列表</h4>
                <label>
                  价卡筛选
                  <select value={selectedRateCardId} onChange={(event) => selectRateCard(event.target.value)}>
                    <option value="">全部价卡</option>
                    {rateCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}
                  </select>
                </label>
              </div>
              <RateCardHeaderList
                cards={filteredRateCards}
                services={serviceMap}
                onSave={(id, values) => update<RateCard>(`/api/rate-cards/${id}`, { ...rateCards.find((card) => card.id === id), ...values }, (saved) => setRateCards((rows) => rows.map((card) => card.id === id ? saved : card)), "价卡头已保存")}
              />
            </div>
            <div className="panel form-panel">
              <h3>价卡明细</h3>
              <div className="form-grid"><label>价卡<select value={lineForm.rate_card_id} onChange={(e) => setLineForm({ ...lineForm, rate_card_id: e.target.value })}>{rateCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label><label>费用项<select value={lineForm.cost_item_id} onChange={(e) => setLineForm({ ...lineForm, cost_item_id: e.target.value })}>{costItems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
              <div className="form-grid"><label>起点分区<select value={lineForm.origin_zone_id} onChange={(e) => setLineForm({ ...lineForm, origin_zone_id: e.target.value })}>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></label><label>终点分区<select value={lineForm.destination_zone_id} onChange={(e) => setLineForm({ ...lineForm, destination_zone_id: e.target.value })}>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></label></div>
              <div className="form-grid"><label>计费方式<select value={lineForm.billing_method === "allocated" ? "allocated_fixed" : lineForm.billing_method} onChange={(e) => setLineForm({ ...lineForm, billing_method: e.target.value as BillingMethod })}><BillingMethodOptions /></select></label><label>条件表达式<input placeholder="如 (a*b*c)/w >= 6000" value={lineForm.condition_expression} onChange={(e) => setLineForm({ ...lineForm, condition_expression: e.target.value })} /></label></div>
              <div className="form-grid"><label>计费要素<select value={lineForm.charge_element_id} onChange={(e) => setLineForm({ ...lineForm, charge_element_id: e.target.value })}>{chargeElements.map((el) => <option key={el.id} value={el.id}>{el.name}</option>)}</select></label><label>均摊计费要素<select value={lineForm.allocation_charge_element_id} onChange={(e) => setLineForm({ ...lineForm, allocation_charge_element_id: e.target.value })}><option value="">同计费要素</option>{chargeElements.map((el) => <option key={el.id} value={el.id}>{el.name}</option>)}</select></label><label>币种<select value={lineForm.currency_code} onChange={(e) => setLineForm({ ...lineForm, currency_code: e.target.value })}>{currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}</select></label></div>
              <label>价格<input type="number" value={lineForm.price} onChange={(e) => setLineForm({ ...lineForm, price: n(e.target.value) })} /></label>
              <label>是否计算燃油费<select value={yesNo(lineForm.fuel_surcharge_enabled)} onChange={(e) => setLineForm({ ...lineForm, fuel_surcharge_enabled: e.target.value === "是" })}><option value="否">否</option><option value="是">是</option></select></label>
              <div className="form-grid"><label>要素起点<input type="number" value={lineForm.element_start} onChange={(e) => setLineForm({ ...lineForm, element_start: n(e.target.value) })} /></label><label>要素终点<input type="number" value={lineForm.element_end} onChange={(e) => setLineForm({ ...lineForm, element_end: n(e.target.value) })} /></label><label>步长<input type="number" step="0.01" value={lineForm.step} onChange={(e) => setLineForm({ ...lineForm, step: n(e.target.value) })} /></label></div>
              <button className="primary" onClick={createRateCardLine}><Plus size={16} />新增明细</button>
              <button className="secondary" onClick={exportRateLines}><Download size={16} />导出当前价卡明细</button>
              <label className="file-drop small"><Upload size={20} /><span>导入成本价卡 Excel（头在上方，明细在下方）</span><input type="file" accept=".xls,.xlsx,.csv" onChange={(e) => e.target.files?.[0] && importRateLines(e.target.files[0])} /></label>
            </div>
            <RateLineTable
              lines={rateCardLines}
              cards={byId(rateCards)}
              rateCards={rateCards}
              selectedRateCardId={selectedRateCardId}
              onSelectRateCard={selectRateCard}
              costItems={costItemMap}
              zones={zoneMap}
              elements={elementMap}
              currencies={currencies}
              onSave={(id, values) => {
                try {
                  validateRateLineConsistency(values);
                } catch (error) {
                  setNotice(error instanceof Error ? error.message : "价卡明细条件配置不一致");
                  return;
                }
                update<RateCardLine>(`/api/rate-card-lines/${id}`, { ...rateCardLines.find((line) => line.id === id), ...values }, (saved) => setRateCardLines((rows) => rows.map((line) => line.id === id ? saved : line)), rateCardPairNotice(rateCardLines.map((line) => line.id === id ? { ...line, ...values } as RateCardLine : line)) || "价卡明细已保存");
              }}
              onDelete={(id) => remove(`/api/rate-card-lines/${id}`, () => setRateCardLines((rows) => rows.filter((row) => row.id !== id)))}
            />
          </section>
        )}

        {activeTab === "productRateCards" && (
          <section className="workspace rate-layout">
            <div className="panel form-panel">
              <h3>产品价卡头</h3>
              <label>价卡名称<input value={productRateCardForm.name} onChange={(e) => setProductRateCardForm({ ...productRateCardForm, name: e.target.value })} /></label>
              <label>产品<select value={productRateCardForm.product_id} onChange={(e) => setProductRateCardForm({ ...productRateCardForm, product_id: e.target.value })}>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label>生效开始<input value={productRateCardForm.effective_start} onChange={(e) => setProductRateCardForm({ ...productRateCardForm, effective_start: e.target.value })} /></label>
              <label>生效结束<input value={productRateCardForm.effective_end} onChange={(e) => setProductRateCardForm({ ...productRateCardForm, effective_end: e.target.value })} /></label>
              <button className="primary" onClick={() => create<ProductRateCard>("/api/product-rate-cards", productRateCardForm, (item) => { setProductRateCards((rows) => [item, ...rows]); setSelectedProductRateCardId(item.id); setProductRateLineForm((form) => ({ ...form, product_rate_card_id: item.id })); }, "产品价卡已创建")}><Plus size={16} />创建产品价卡</button>
              <div className="subsection-head">
                <h4>产品价卡列表</h4>
                <label>价卡筛选<select value={selectedProductRateCardId} onChange={(event) => { setSelectedProductRateCardId(event.target.value); if (event.target.value) setProductRateLineForm((form) => ({ ...form, product_rate_card_id: event.target.value })); }}><option value="">全部价卡</option>{productRateCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label>
              </div>
              <ProductRateCardHeaderList
                cards={filteredProductRateCards}
                products={byId(products)}
                allProducts={products}
                onSave={(id, values) => update<ProductRateCard>(`/api/product-rate-cards/${id}`, { ...productRateCards.find((card) => card.id === id), ...values }, (saved) => setProductRateCards((rows) => rows.map((card) => card.id === id ? saved : card)), "产品价卡头已保存")}
                onDelete={(id) => remove(`/api/product-rate-cards/${id}`, () => { setProductRateCards((rows) => rows.filter((row) => row.id !== id)); setProductRateCardLines((rows) => rows.filter((line) => line.product_rate_card_id !== id)); })}
              />
            </div>
            <div className="panel form-panel">
              <h3>产品价卡明细</h3>
              <div className="form-grid"><label>价卡<select value={productRateLineForm.product_rate_card_id} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, product_rate_card_id: e.target.value })}>{productRateCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label><label>费用项<select value={productRateLineForm.cost_item_id} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, cost_item_id: e.target.value })}>{costItems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
              <div className="form-grid"><label>起点分区<select value={productRateLineForm.origin_zone_id} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, origin_zone_id: e.target.value })}>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></label><label>终点分区<select value={productRateLineForm.destination_zone_id} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, destination_zone_id: e.target.value })}>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></label></div>
              <div className="form-grid"><label>计费方式<select value={productRateLineForm.billing_method === "allocated" ? "allocated_fixed" : productRateLineForm.billing_method} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, billing_method: e.target.value as BillingMethod })}><BillingMethodOptions /></select></label><label>条件表达式<input placeholder="如 (a*b*c)/w >= 6000" value={productRateLineForm.condition_expression} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, condition_expression: e.target.value })} /></label></div>
              <div className="form-grid"><label>均摊单元<select value={productRateLineForm.service_instance_id} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, service_instance_id: e.target.value })}><option value="">请选择</option>{services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label><label>计费要素<select value={productRateLineForm.charge_element_id} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, charge_element_id: e.target.value })}>{chargeElements.map((el) => <option key={el.id} value={el.id}>{el.name}</option>)}</select></label><label>均摊计费要素<select value={productRateLineForm.allocation_charge_element_id} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, allocation_charge_element_id: e.target.value })}><option value="">同计费要素</option>{chargeElements.map((el) => <option key={el.id} value={el.id}>{el.name}</option>)}</select></label><label>币种<select value={productRateLineForm.currency_code} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, currency_code: e.target.value })}>{currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}</select></label></div>
              <label>价格<input type="number" value={productRateLineForm.price} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, price: n(e.target.value) })} /></label>
              <label>是否计算燃油费<select value={yesNo(productRateLineForm.fuel_surcharge_enabled)} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, fuel_surcharge_enabled: e.target.value === "是" })}><option value="否">否</option><option value="是">是</option></select></label>
              <div className="form-grid"><label>要素起点<input type="number" value={productRateLineForm.element_start} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, element_start: n(e.target.value) })} /></label><label>要素终点<input type="number" value={productRateLineForm.element_end} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, element_end: n(e.target.value) })} /></label><label>步长<input type="number" step="0.01" value={productRateLineForm.step} onChange={(e) => setProductRateLineForm({ ...productRateLineForm, step: n(e.target.value) })} /></label></div>
              <button className="primary" onClick={createProductRateCardLine}><Plus size={16} />新增明细</button>
              <button className="secondary" onClick={exportProductRateLines}><Download size={16} />导出当前产品价卡</button>
              <label className="file-drop small"><Upload size={20} /><span>导入产品价卡 Excel（头在上方，明细在下方）</span><input type="file" accept=".xls,.xlsx,.csv" onChange={(e) => e.target.files?.[0] && importProductRateLines(e.target.files[0])} /></label>
            </div>
            <ProductRateLineTable
              lines={productRateCardLines}
              cards={productRateCards}
              selectedCardId={selectedProductRateCardId}
              costItems={costItemMap}
              services={serviceMap}
              zones={zoneMap}
              elements={elementMap}
              currencies={currencies}
              onSave={(id, values) => {
                try {
                  validateRateLineConsistency(values);
                } catch (error) {
                  setNotice(error instanceof Error ? error.message : "产品价卡明细条件配置不一致");
                  return;
                }
                update<ProductRateCardLine>(`/api/product-rate-card-lines/${id}`, { ...productRateCardLines.find((line) => line.id === id), ...values }, (saved) => setProductRateCardLines((rows) => rows.map((line) => line.id === id ? saved : line)), "产品价卡明细已保存");
              }}
              onDelete={(id) => remove(`/api/product-rate-card-lines/${id}`, () => setProductRateCardLines((rows) => rows.filter((row) => row.id !== id)))}
            />
          </section>
        )}

        {activeTab === "fuelSurcharges" && (
          <section className="workspace two-column">
            <form className="panel form-panel" onSubmit={(e) => { e.preventDefault(); create<FuelSurchargeRule>("/api/fuel-surcharge-rules", fuelForm, (item) => setFuelSurchargeRules((rows) => [item, ...rows]), "燃油费规则已创建"); }}>
              <h3>新增燃油费规则</h3>
              <label>适用类型<select value={fuelForm.target_type} onChange={(e) => {
                const targetType = e.target.value as FuelTargetType;
                const targetCards = targetType === "cost" ? rateCards : productRateCards;
                setFuelForm({ ...fuelForm, target_type: targetType, target_card_id: targetCards[0]?.id || "" });
              }}><option value="cost">成本价卡</option><option value="product">产品价卡</option></select></label>
              <label>适用价卡<select value={fuelForm.target_card_id} onChange={(e) => setFuelForm({ ...fuelForm, target_card_id: e.target.value })}>{fuelTargetCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label>
              <div className="form-grid"><label>加收比例<input type="number" step="0.01" value={fuelForm.percentage} onChange={(e) => setFuelForm({ ...fuelForm, percentage: n(e.target.value) })} /></label><label>状态<select value={fuelForm.status} onChange={(e) => setFuelForm({ ...fuelForm, status: e.target.value })}><option value="active">启用</option><option value="inactive">停用</option></select></label></div>
              <label>生效开始<input value={fuelForm.effective_start} onChange={(e) => setFuelForm({ ...fuelForm, effective_start: e.target.value })} /></label>
              <label>生效结束<input placeholder="留空表示无限久" value={fuelForm.effective_end} onChange={(e) => setFuelForm({ ...fuelForm, effective_end: e.target.value })} /></label>
              <label>备注<input value={fuelForm.notes} onChange={(e) => setFuelForm({ ...fuelForm, notes: e.target.value })} /></label>
              <button className="primary"><Plus size={16} />新增燃油费规则</button>
            </form>
            <FuelSurchargeTable
              rules={fuelSurchargeRules}
              rateCards={rateCards}
              productRateCards={productRateCards}
              onSave={(id, values) => update<FuelSurchargeRule>(`/api/fuel-surcharge-rules/${id}`, { ...fuelSurchargeRules.find((rule) => rule.id === id), ...values }, (saved) => setFuelSurchargeRules((rows) => rows.map((rule) => rule.id === id ? saved : rule)), "燃油费规则已保存")}
              onDelete={(id) => remove(`/api/fuel-surcharge-rules/${id}`, () => setFuelSurchargeRules((rows) => rows.filter((rule) => rule.id !== id)))}
            />
          </section>
        )}

        {activeTab === "products" && (
          <section className="workspace builder-layout">
            <div className="panel"><h3>可选节点</h3><div className="available-list">
              <p className="list-label">服务单元</p>
              {services.map((service) => <button className="available-item" key={service.id} onClick={() => !productNodes.some((node) => node.type === "service_instance" && node.id === service.id) && setProductForm((f) => ({ ...f, nodes: [...productNodes, { type: "service_instance", id: service.id }] }))}><strong>{service.name}</strong><span>{service.module} · {service.supplier}</span></button>)}
              <p className="list-label">服务组合</p>
              {serviceGroups.map((group) => <button className="available-item service-group-option" key={group.id} onClick={() => !productNodes.some((node) => node.type === "service_group" && node.id === group.id) && setProductForm((f) => ({ ...f, nodes: [...productNodes, { type: "service_group", id: group.id }] }))}><strong>{group.name}</strong><span>{group.module} · {strategyLabel(group.selection_strategy)} · {memberCount(group.id)}个成员</span></button>)}
            </div></div>
            <div className="panel product-canvas">
              <div className="section-head compact">
                <h3>{editingProductId ? "修改产品" : "创建产品"}</h3>
                {editingProductId && <button type="button" className="secondary" onClick={resetProductEditor}><X size={16} />取消修改</button>}
              </div>
              <div className="form-grid"><label>产品名称<input value={productForm.name} onChange={(e) => setProductForm({ ...productForm, name: e.target.value })} /></label><label>区域<input value={productForm.region} onChange={(e) => setProductForm({ ...productForm, region: e.target.value })} /></label></div>
              <BillingWeightFields
                useBillingWeight={productForm.use_billing_weight}
                dimFactor={productForm.dim_factor}
                onUseChange={(value) => setProductForm({ ...productForm, use_billing_weight: value })}
                onDimFactorChange={(value) => setProductForm({ ...productForm, dim_factor: value })}
              />
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}><SortableContext items={productNodes.map(nodeKey)} strategy={verticalListSortingStrategy}><div className="segment-stack">{productNodes.length === 0 && <p className="empty">从左侧选择服务单元或服务组合，自由组合成产品。</p>}{productNodes.map((node) => <SortableProductNode key={nodeKey(node)} node={node} services={serviceMap} groups={serviceGroupMap} memberCount={memberCount} onRemove={() => setProductForm((f) => ({ ...f, nodes: productNodes.filter((item) => nodeKey(item) !== nodeKey(node)) }))} />)}</div></SortableContext></DndContext>
              <div className="pricing-box"><label>定价方式<select value={productForm.pricing_rule_type} onChange={(e) => setProductForm({ ...productForm, pricing_rule_type: e.target.value as PricingRuleType })}><option value="fixed">固定价</option><option value="cost_plus_amount">成本+固定加价</option><option value="cost_plus_margin">成本+毛利率</option><option value="product_rate_card">产品价卡</option></select></label>{productForm.pricing_rule_type !== "product_rate_card" && <label>{productForm.pricing_rule_type === "cost_plus_margin" ? "毛利率" : "金额"}<input type="number" step="0.01" value={n(productForm.pricing_rule_config.margin_rate ?? productForm.pricing_rule_config.amount)} onChange={(e) => setProductForm({ ...productForm, pricing_rule_config: productForm.pricing_rule_type === "cost_plus_margin" ? { margin_rate: n(e.target.value) } : { amount: n(e.target.value) } })} /></label>}</div>
              <button className="primary" onClick={saveProduct}>{editingProductId ? <Check size={16} /> : <Plus size={16} />}{editingProductId ? "保存修改" : "保存产品"}</button>
            </div>
            <div className="panel"><h3>已保存产品</h3><div className="product-list">{products.map((product) => {
              const nodes = productToNodes(product);
              return <article className={clsx("product-card", editingProductId === product.id && "selected-card")} key={product.id}><div className="card-head"><span>{product.region || "全局"}</span><span className="card-actions"><button className="icon-button" onClick={() => editProduct(product)} title="编辑产品"><Edit3 size={16} /></button><button className="icon-button" onClick={() => remove(`/api/products/${product.id}`, () => setProducts((rows) => rows.filter((row) => row.id !== product.id)))} title="删除产品"><Trash2 size={16} /></button></span></div><h3>{product.name}</h3><p>{nodes.map((node) => nodeLabel(node, serviceMap, serviceGroupMap)).join(" → ") || "未配置节点"}</p><p>{product.use_billing_weight ? `计费重 泡比${product.dim_factor} / ${dimToKgPerCbm(product.dim_factor).toFixed(2)}kg/CBM` : "不采用计费重"}</p></article>;
            })}</div></div>
          </section>
        )}

        {activeTab === "orders" && (
          <section className="workspace two-column">
            <form className="panel form-panel" onSubmit={(e) => { e.preventDefault(); calculateOrder(orderForm); }}>
              <h3>订单信息</h3>
              <label>产品<select value={orderForm.product_id} onChange={(e) => setOrderForm({ ...orderForm, product_id: e.target.value })}>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label>客户<input value={orderForm.customer_name} onChange={(e) => setOrderForm({ ...orderForm, customer_name: e.target.value })} /></label>
              <div className="form-grid"><label>起始国家<input value={orderForm.origin_country} onChange={(e) => setOrderForm({ ...orderForm, origin_country: e.target.value })} /></label><label>起始邮编<input value={orderForm.origin_postcode} onChange={(e) => setOrderForm({ ...orderForm, origin_postcode: e.target.value })} /></label><label>终点国家<input value={orderForm.destination_country} onChange={(e) => setOrderForm({ ...orderForm, destination_country: e.target.value })} /></label><label>终点邮编<input value={orderForm.destination_postcode} onChange={(e) => setOrderForm({ ...orderForm, destination_postcode: e.target.value })} /></label></div>
              <label>参考单号<input value={orderForm.reference_no} onChange={(e) => setOrderForm({ ...orderForm, reference_no: e.target.value })} /></label>
              <p className="hint">计费时间按订单产生时间自动记录，用于匹配有效期价卡。</p>
              <div className="form-grid">{activeElements.map((el) => <label key={el.id}>{el.name}<input type="number" step="0.01" value={orderForm.charge_values[el.code] ?? 0} onChange={(e) => setOrderForm({ ...orderForm, charge_values: { ...orderForm.charge_values, [el.code]: n(e.target.value) } })} /></label>)}</div>
              <button className="primary"><Calculator size={16} />计算订单</button>
            </form>
            <div className="panel import-panel">
              <h3>订单导入计算</h3>
              <button className="secondary" onClick={downloadOrderTemplate}><Download size={16} />下载订单模板</button>
              <label className="file-drop small">
                <Upload size={20} />
                <span>导入订单 Excel 并计算</span>
                <input type="file" accept=".xls,.xlsx,.csv" onChange={(e) => e.target.files?.[0] && importOrders(e.target.files[0])} />
              </label>
              <p>订单模板会按当前启用的计费要素生成列；导入时可用计费要素名称或 code 作为表头。</p>
              <div className="section-head compact">
                <h3>线下成本导入</h3>
              </div>
              <button className="secondary" onClick={downloadOfflineCostTemplate}><Download size={16} />下载线下成本模板</button>
              <label className="file-drop small">
                <Upload size={20} />
                <span>导入线下成本 Excel</span>
                <input type="file" accept=".xls,.xlsx,.csv" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void importOfflineCosts(file); }} />
              </label>
              <p>字段为参考单号、费用项、币种、金额；导入后自动重算订单，并在线下成本明细中计入总成本。</p>
              <div className="section-head compact">
                <h3>真实价格导入</h3>
              </div>
              <button className="secondary" onClick={downloadActualRevenueTemplate}><Download size={16} />下载真实价格模板</button>
              <label className="file-drop small">
                <Upload size={20} />
                <span>导入真实价格 Excel</span>
                <input type="file" accept=".xls,.xlsx,.csv" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void importActualRevenues(file); }} />
              </label>
              <p>字段为参考单号、币种、计费方式、价格、要素；单价计费按订单要素乘价格，固定计费无需填写要素。多行相加并覆盖订单默认收入。</p>
              <div className="section-head compact">
                <h3>合单映射导入</h3>
                <span>已导入 {consolidationLinks.length} 条</span>
              </div>
              <button className="secondary" onClick={downloadConsolidationTemplate}><Download size={16} />下载合单模板</button>
              <label className="file-drop small">
                <Upload size={20} />
                <span>导入合单映射 Excel</span>
                <input type="file" accept=".xls,.xlsx,.csv" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void importConsolidationLinks(file); }} />
              </label>
              <p>每行可同时保存分单关系和费用项计费值；两者数量不一致时，多出一方留空。服务单元和合单号每行必填。</p>
              <div className="section-head compact">
                <h3>导入说明</h3>
              </div>
              <p>订单页会根据“计费要素”主数据自动出现长、宽、高、重量、标签数等字段。a、b、c 为长宽高，单位 cm；w 为实重，单位 kg；bw 为计费重，单位 kg。条件表达式可使用 a、b、c、w、bw。</p>
            </div>
          </section>
        )}

        {activeTab === "results" && (
          <section className="workspace">
            <div className="result-toolbar">
              <label className="inline-field">价卡时间<input value={repriceTime} onChange={(e) => setRepriceTime(e.target.value)} /></label>
              <button className="secondary" onClick={recalculateSelectedResults}><RefreshCw size={16} />重算选中订单</button>
              <button className="secondary" onClick={deleteSelectedResults}><Trash2 size={16} />删除选中订单</button>
              <button className="secondary" onClick={exportResults}><Download size={16} />导出 Excel</button>
            </div>
            <div className="results-table"><div className="table-row table-head result-row"><label className="check-cell"><input type="checkbox" checked={allResultsSelected} onChange={toggleAllResults} />全选</label><span>订单</span><span>参考单号</span><span>产品</span><span>总成本</span><span>收入</span><span>毛利</span><span>毛利率</span></div>
              {results.map((result) => (
                <details className="result-detail" key={result.id}>
                  <summary className="table-row result-row">
                    <label className="check-cell" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selectedResultIds.includes(result.id)} onChange={() => toggleResult(result.id)} />
                    </label>
                    <span>{result.order_id}</span>
                    <span className="reference-cell"><strong>{result.reference_no || "-"}</strong><small>{result.customer_name || "-"}</small></span>
                    <span>{products.find((p) => p.id === result.product_id)?.name ?? result.product_id}</span>
                    <span>{result.total_cost.toFixed(2)} RMB</span>
                    <span>{result.revenue.toFixed(2)} RMB</span>
                    <span className={result.profit >= 0 ? "positive" : "negative"}>{result.profit.toFixed(2)}</span>
                    <span>{(result.margin_rate * 100).toFixed(1)}%</span>
                  </summary>
                  <div className="segments-detail">
                    <h4>成本明细</h4>
                    {result.segment_costs.map((s, index) => (
                      <div className="segment-line" key={`${result.id}-cost-${index}`}>
                        <strong>{s.service_group_name ? `${s.service_group_name} → ${s.service_name}` : s.service_name} / {s.cost_item_name ?? "未计算"}</strong>
                        <span>{s.origin_zone_name ?? "-"} → {s.destination_zone_name ?? "-"} · {s.charge_element_name ?? ""}</span>
                        <b>{s.cost.toFixed(2)} RMB</b>
                        <em>{s.explanation}</em>
                      </div>
                    ))}
                    <h4>收入明细</h4>
                    {revenueSegmentsFor(result).map((s, index) => (
                      <div className="segment-line revenue-line" key={`${result.id}-revenue-${index}`}>
                        <strong>{s.service_name} / {s.cost_item_name ?? "收入"}</strong>
                        <span>{s.origin_zone_name ?? "-"} → {s.destination_zone_name ?? "-"} · {s.charge_element_name ?? ""}</span>
                        <b>{s.cost.toFixed(2)} RMB</b>
                        <em>{s.explanation}</em>
                      </div>
                    ))}
                  </div>
                </details>
              ))}
            </div>
          </section>
        )}
      </main>
      {!codexPanelOpen && (
        <button type="button" className="codex-launcher" onClick={() => setCodexPanelOpen(true)}>
          PMS助手
        </button>
      )}
      {codexPanelOpen && (
        <form className="codex-console" onSubmit={runCodexTask}>
          <div className="codex-console-head">
            <strong>PMS配置助手</strong>
            <span>{codexSessionId ? `session ${codexSessionId}` : "新建会话后，可继续历史对话"}</span>
            <button type="button" className="icon-button" onClick={() => setCodexPanelOpen(false)} title="收起助手"><X size={16} /></button>
          </div>
          {!codexRuntime.available && <div className="codex-runtime-warning">{codexRuntime.detail || "Codex runtime is unavailable in this environment."}</div>}
          <div className="codex-console-toolbar">
            <label>会话<select value={codexSessionId} onChange={async (event) => { const next = event.target.value; setCodexSessionId(next); setCodexTaskId(""); setCodexResult(null); setCodexFiles([]); await refreshCodexHistory(next); }}>{codexSessions.length === 0 && <option value="">当前新对话</option>}{codexSessions.map((session) => <option key={session.session_id} value={session.session_id}>{session.title} · {session.updated_at}</option>)}</select></label>
            <button type="button" className="secondary" onClick={createCodexSession} disabled={!codexRuntime.available}>新建对话</button>
          </div>
          <div className="codex-console-body codex-console-grid">
            <label className="codex-instruction">指令<textarea value={codexInstruction} onChange={(event) => setCodexInstruction(event.target.value)} disabled={!codexRuntime.available} /></label>
            <label className="codex-upload-field">文件<input type="file" multiple onChange={(event) => setCodexUploads(Array.from(event.target.files ?? []))} disabled={!codexRuntime.available} /></label>
            <button className="primary" disabled={codexDisabled}>{codexBusy ? "处理中..." : "执行处理"}</button>
          </div>
          {codexHistory.length > 0 && <div className="codex-history">{[...codexHistory].slice(-5).reverse().map((item: CodexHistoryTurn, index: number) => <div className="codex-history-item" key={`${item.task_id}-${item.created_at}-${index}`}><div className="codex-history-role">你</div><div className="codex-history-text">{item.instruction}</div><div className="codex-history-role">运小星</div><div className="codex-history-text"><CodexOutputText text={item.output_text || "没有输出。"} taskId={item.task_id} onDownload={downloadCodexFile} /></div></div>)}</div>}
          {codexUploads.length > 0 && <div className="codex-upload-list">{codexUploads.map((file) => <span key={`${file.name}-${file.size}`}>{file.name}</span>)}</div>}
          {codexResult && <div className="codex-output"><CodexOutputText text={codexResult.output_text || "没有解析到文本输出。"} taskId={codexTaskId} onDownload={downloadCodexFile} /></div>}
          {codexFiles.length > 0 && <div className="codex-file-list">{codexFiles.map((file) => <a className="link-button" key={file.download_url} href={`${API_BASE}${file.download_url}`} onClick={(event) => { event.preventDefault(); void downloadCodexFile(file.download_url, file.name); }}>{file.name} ({file.size} bytes)</a>)}</div>}
        </form>
      )}
    </div>
  );
}

function MasterPanel({
  title,
  icon,
  form,
  rows,
  onSave,
  onDelete,
}: {
  title: string;
  icon: React.ReactNode;
  form: React.ReactNode;
  rows: Array<{ id: string; cells: Array<string | number>; editFields: Array<{ key: string; label: string; value: string | number }> }>;
  onSave: (id: string, values: Record<string, string | number>) => void;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState<Record<string, string | number>>({});

  return (
    <div className="panel form-panel">
      <h3>{icon}{title}</h3>
      {form}
      <div className="mini-table">
        {rows.map((row) => {
          const editFields = "editFields" in row ? row.editFields as Array<{ key: string; label: string; value: string | number }> : [];
          const isEditing = editingId === row.id;
          return (
            <div key={row.id} className={clsx(isEditing && "editing-row")}>
              {isEditing ? (
                <>
                  {editFields.map((field) => (
                    <input
                      key={field.key}
                      aria-label={field.label}
                      value={draft[field.key] ?? ""}
                      onChange={(event) => setDraft((current) => ({ ...current, [field.key]: event.target.value }))}
                    />
                  ))}
                  <span className="row-actions">
                    <button type="button" className="icon-button" onClick={() => { onSave(row.id, draft); setEditingId(""); }} title="保存"><Check size={16} /></button>
                    <button type="button" className="icon-button" onClick={() => setEditingId("")} title="取消"><X size={16} /></button>
                  </span>
                </>
              ) : (
                <>
                  {row.cells.map((cell, j) => <span key={j}>{cell}</span>)}
                  <span className="row-actions">
                    <button type="button" className="icon-button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setEditingId(row.id); setDraft(Object.fromEntries(editFields.map((field) => [field.key, field.value]))); }} title="编辑"><Edit3 size={16} /></button>
                    <button type="button" className="icon-button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); onDelete(row.id); }} title="删除"><Trash2 size={16} /></button>
                  </span>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BillingWeightFields({
  useBillingWeight,
  dimFactor,
  onUseChange,
  onDimFactorChange,
}: {
  useBillingWeight: boolean;
  dimFactor: number;
  onUseChange: (value: boolean) => void;
  onDimFactorChange: (value: number) => void;
}) {
  return (
    <div className="billing-weight-box">
      <label className="check-line"><input type="checkbox" checked={useBillingWeight} onChange={(event) => onUseChange(event.target.checked)} />采用计费重</label>
      <div className="form-grid">
        <label>泡比<input type="number" step="1" value={dimFactor || ""} onChange={(event) => onDimFactorChange(Math.round(n(event.target.value)))} /></label>
        <label>kg/CBM<input type="number" step="0.01" value={dimFactor ? dimToKgPerCbm(dimFactor) : ""} onChange={(event) => onDimFactorChange(kgPerCbmToDim(n(event.target.value)))} /></label>
      </div>
    </div>
  );
}

function DensityRangeFields({
  start,
  end,
  onChange,
}: {
  start: number;
  end: number;
  onChange: (values: { density_start: number; density_end: number }) => void;
}) {
  return (
    <div className="density-range-box">
      <div className="form-grid">
        <label>kg/CBM起点<input type="number" step="0.01" value={start || ""} onChange={(event) => onChange({ density_start: n(event.target.value), density_end: end })} /></label>
        <label>kg/CBM终点<input type="number" step="0.01" value={end || ""} onChange={(event) => onChange({ density_start: start, density_end: n(event.target.value) })} /></label>
      </div>
      <div className="form-grid">
        <label>泡比起点<input type="number" step="1" value={start ? kgPerCbmToDim(start) : ""} onChange={(event) => onChange({ density_start: dimToKgPerCbm(Math.round(n(event.target.value))), density_end: end })} /></label>
        <label>泡比终点<input type="number" step="1" value={end ? kgPerCbmToDim(end) : ""} onChange={(event) => onChange({ density_start: start, density_end: dimToKgPerCbm(Math.round(n(event.target.value))) })} /></label>
      </div>
    </div>
  );
}

function ServiceGroupMemberTable({
  members,
  services,
  onSave,
  onDelete,
}: {
  members: ServiceGroupMember[];
  services: Map<string, ServiceInstance>;
  onSave: (id: string, values: Omit<ServiceGroupMember, "id">) => void;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState<Omit<ServiceGroupMember, "id">>({
    service_group_id: "",
    service_instance_id: "",
    upstream_service_instance_id: "",
    density_start: 0,
    density_end: 0,
    daily_capacity_kg: 0,
    priority: 100,
    notes: "",
  });
  const serviceList = Array.from(services.values());

  return (
    <div className="member-table">
      <div className="member-row member-head"><span>成员服务</span><span>依赖上游</span><span>泡比分配区间</span><span>每日能力 kg</span><span>优先级</span><span>备注</span><span></span></div>
      {members.map((member) => editingId === member.id ? (
        <div className="member-row member-edit" key={member.id}>
          <select value={draft.service_instance_id} onChange={(event) => setDraft((current) => ({ ...current, service_instance_id: event.target.value }))}>{serviceList.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select>
          <select value={draft.upstream_service_instance_id} onChange={(event) => setDraft((current) => ({ ...current, upstream_service_instance_id: event.target.value }))}><option value="">不限制</option>{serviceList.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select>
          <DensityRangeFields start={draft.density_start} end={draft.density_end} onChange={(values) => setDraft((current) => ({ ...current, ...values }))} />
          <input type="number" step="0.01" value={draft.daily_capacity_kg || ""} onChange={(event) => setDraft((current) => ({ ...current, daily_capacity_kg: n(event.target.value) }))} />
          <input type="number" value={draft.priority} onChange={(event) => setDraft((current) => ({ ...current, priority: n(event.target.value, 100) }))} />
          <input value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} />
          <span className="row-actions">
            <button type="button" className="icon-button" onClick={() => { onSave(member.id, draft); setEditingId(""); }} title="保存"><Check size={16} /></button>
            <button type="button" className="icon-button" onClick={() => setEditingId("")} title="取消"><X size={16} /></button>
          </span>
        </div>
      ) : (
        <div className="member-row" key={member.id}>
          <span>{services.get(member.service_instance_id)?.name ?? member.service_instance_id}</span>
          <span>{member.upstream_service_instance_id ? services.get(member.upstream_service_instance_id)?.name ?? member.upstream_service_instance_id : "不限制"}</span>
          <span>{member.density_end ? `(${member.density_start || 0}, ${member.density_end}] kg/CBM / 泡比 ${member.density_start ? kgPerCbmToDim(member.density_start) : "-"}-${kgPerCbmToDim(member.density_end)}` : "-"}</span>
          <span>{member.daily_capacity_kg ? `${member.daily_capacity_kg} kg` : "-"}</span>
          <span>{member.priority}</span>
          <span>{member.notes || "-"}</span>
          <span className="row-actions">
            <button type="button" className="icon-button" onClick={() => { setEditingId(member.id); setDraft({ service_group_id: member.service_group_id, service_instance_id: member.service_instance_id, upstream_service_instance_id: member.upstream_service_instance_id, density_start: member.density_start, density_end: member.density_end, daily_capacity_kg: member.daily_capacity_kg, priority: member.priority, notes: member.notes }); }} title="编辑"><Edit3 size={16} /></button>
            <button type="button" className="icon-button" onClick={() => onDelete(member.id)} title="删除"><Trash2 size={16} /></button>
          </span>
        </div>
      ))}
      {members.length === 0 && <p className="empty">当前服务组合还没有成员。</p>}
    </div>
  );
}

function RateCardHeaderList({
  cards,
  services,
  onSave,
}: {
  cards: RateCard[];
  services: Map<string, ServiceInstance>;
  onSave: (id: string, values: Omit<RateCard, "id">) => void;
}) {
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState<Omit<RateCard, "id">>({
    name: "",
    service_instance_id: "",
    effective_start: "",
    effective_end: "",
    status: "active",
    notes: "",
  });

  return (
    <div className="rate-card-list">
      {cards.map((card) => {
        const isEditing = editingId === card.id;
        if (isEditing) {
          return (
            <div className="rate-card-edit" key={card.id}>
              <label>名称<input value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} /></label>
              <label>服务单元<select value={draft.service_instance_id} onChange={(event) => setDraft((current) => ({ ...current, service_instance_id: event.target.value }))}>{Array.from(services.values()).map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
              <label>开始<input value={draft.effective_start} onChange={(event) => setDraft((current) => ({ ...current, effective_start: event.target.value }))} /></label>
              <label>结束<input value={draft.effective_end} onChange={(event) => setDraft((current) => ({ ...current, effective_end: event.target.value }))} /></label>
              <label>状态<select value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value }))}><option value="active">启用</option><option value="inactive">停用</option></select></label>
              <label>备注<input value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} /></label>
              <span className="row-actions">
                <button type="button" className="icon-button" onClick={() => { onSave(card.id, draft); setEditingId(""); }} title="保存"><Check size={16} /></button>
                <button type="button" className="icon-button" onClick={() => setEditingId("")} title="取消"><X size={16} /></button>
              </span>
            </div>
          );
        }

        return (
          <div className="rate-card-item" key={card.id}>
            <div>
              <strong>{card.name}</strong>
              <span>{services.get(card.service_instance_id)?.name ?? card.service_instance_id}</span>
            </div>
            <span>{card.effective_start}</span>
            <span>{card.effective_end}</span>
            <span>{card.status === "active" ? "启用" : "停用"}</span>
            <button type="button" className="icon-button" onClick={() => { setEditingId(card.id); setDraft({ name: card.name, service_instance_id: card.service_instance_id, effective_start: card.effective_start, effective_end: card.effective_end, status: card.status, notes: card.notes }); }} title="编辑"><Edit3 size={16} /></button>
          </div>
        );
      })}
      {cards.length === 0 && <p className="empty">当前筛选下没有价卡头。</p>}
    </div>
  );
}

function ProductRateCardHeaderList({
  cards,
  products,
  allProducts,
  onSave,
  onDelete,
}: {
  cards: ProductRateCard[];
  products: Map<string, Product>;
  allProducts: Product[];
  onSave: (id: string, values: Omit<ProductRateCard, "id">) => void;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState<Omit<ProductRateCard, "id">>({
    name: "",
    product_id: "",
    effective_start: "",
    effective_end: "",
    status: "active",
    notes: "",
  });

  return (
    <div className="rate-card-list">
      {cards.map((card) => {
        const isEditing = editingId === card.id;
        if (isEditing) {
          return (
            <div className="rate-card-edit" key={card.id}>
              <label>名称<input value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} /></label>
              <label>产品<select value={draft.product_id} onChange={(event) => setDraft((current) => ({ ...current, product_id: event.target.value }))}>{allProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
              <label>开始<input value={draft.effective_start} onChange={(event) => setDraft((current) => ({ ...current, effective_start: event.target.value }))} /></label>
              <label>结束<input value={draft.effective_end} onChange={(event) => setDraft((current) => ({ ...current, effective_end: event.target.value }))} /></label>
              <label>状态<select value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value }))}><option value="active">启用</option><option value="inactive">停用</option></select></label>
              <label>备注<input value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} /></label>
              <span className="row-actions">
                <button type="button" className="icon-button" onClick={() => { onSave(card.id, draft); setEditingId(""); }} title="保存"><Check size={16} /></button>
                <button type="button" className="icon-button" onClick={() => setEditingId("")} title="取消"><X size={16} /></button>
              </span>
            </div>
          );
        }

        return (
          <div className="rate-card-item" key={card.id}>
            <div>
              <strong>{card.name}</strong>
              <span>{products.get(card.product_id)?.name ?? card.product_id}</span>
            </div>
            <span>{card.effective_start}</span>
            <span>{card.effective_end}</span>
            <span>{card.status === "active" ? "启用" : "停用"}</span>
            <span className="row-actions">
              <button type="button" className="icon-button" onClick={() => { setEditingId(card.id); setDraft({ name: card.name, product_id: card.product_id, effective_start: card.effective_start, effective_end: card.effective_end, status: card.status, notes: card.notes }); }} title="编辑"><Edit3 size={16} /></button>
              <button type="button" className="icon-button" onClick={() => onDelete(card.id)} title="删除"><Trash2 size={16} /></button>
            </span>
          </div>
        );
      })}
      {cards.length === 0 && <p className="empty">当前筛选下没有产品价卡头。</p>}
    </div>
  );
}

function FuelSurchargeTable({
  rules,
  rateCards,
  productRateCards,
  onSave,
  onDelete,
}: {
  rules: FuelSurchargeRule[];
  rateCards: RateCard[];
  productRateCards: ProductRateCard[];
  onSave: (id: string, values: Omit<FuelSurchargeRule, "id">) => void;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState<Omit<FuelSurchargeRule, "id">>({ target_type: "cost", target_card_id: "", cost_item_id: "ci-fuel-surcharge", percentage: 0, effective_start: "", effective_end: "", status: "active", notes: "" });
  const cardName = (rule: Omit<FuelSurchargeRule, "id">) => {
    const cards = rule.target_type === "cost" ? rateCards : productRateCards;
    return cards.find((card) => card.id === rule.target_card_id)?.name ?? rule.target_card_id;
  };
  const targetCards = draft.target_type === "cost" ? rateCards : productRateCards;
  return (
    <div className="panel wide-panel">
      <div className="section-head"><h3>燃油费规则列表</h3></div>
      <div className="fuel-table">
        <div className="fuel-row fuel-head"><span>类型</span><span>价卡</span><span>比例</span><span>有效期</span><span>状态</span><span></span></div>
        {rules.map((rule) => editingId === rule.id ? (
          <div className="fuel-edit-row" key={rule.id}>
            <label>类型<select value={draft.target_type} onChange={(event) => {
              const targetType = event.target.value as FuelTargetType;
              const cards = targetType === "cost" ? rateCards : productRateCards;
              setDraft((current) => ({ ...current, target_type: targetType, target_card_id: cards[0]?.id || "" }));
            }}><option value="cost">成本价卡</option><option value="product">产品价卡</option></select></label>
            <label>价卡<select value={draft.target_card_id} onChange={(event) => setDraft((current) => ({ ...current, target_card_id: event.target.value }))}>{targetCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label>
            <label>比例<input type="number" step="0.01" value={draft.percentage} onChange={(event) => setDraft((current) => ({ ...current, percentage: n(event.target.value) }))} /></label>
            <label>开始<input value={draft.effective_start} onChange={(event) => setDraft((current) => ({ ...current, effective_start: event.target.value }))} /></label>
            <label>结束<input value={draft.effective_end} onChange={(event) => setDraft((current) => ({ ...current, effective_end: event.target.value }))} /></label>
            <label>状态<select value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value }))}><option value="active">启用</option><option value="inactive">停用</option></select></label>
            <label>备注<input value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} /></label>
            <span className="row-actions">
              <button type="button" className="icon-button" onClick={() => { onSave(rule.id, draft); setEditingId(""); }} title="保存"><Check size={16} /></button>
              <button type="button" className="icon-button" onClick={() => setEditingId("")} title="取消"><X size={16} /></button>
            </span>
          </div>
        ) : (
          <div className="fuel-row" key={rule.id}>
            <span>{rule.target_type === "cost" ? "成本价卡" : "产品价卡"}</span>
            <span>{cardName(rule)}</span>
            <span>{rule.percentage}%</span>
            <span>{rule.effective_start} 至 {rule.effective_end || "无限久"}</span>
            <span>{rule.status === "active" ? "启用" : "停用"}</span>
            <span className="row-actions">
              <button type="button" className="icon-button" onClick={() => { setEditingId(rule.id); setDraft({ target_type: rule.target_type, target_card_id: rule.target_card_id, cost_item_id: rule.cost_item_id, percentage: rule.percentage, effective_start: rule.effective_start, effective_end: rule.effective_end, status: rule.status, notes: rule.notes }); }} title="编辑"><Edit3 size={16} /></button>
              <button type="button" className="icon-button" onClick={() => onDelete(rule.id)} title="删除"><Trash2 size={16} /></button>
            </span>
          </div>
        ))}
        {rules.length === 0 && <p className="empty">暂无燃油费规则。</p>}
      </div>
    </div>
  );
}

function ProductRateLineTable({
  lines,
  cards,
  selectedCardId,
  costItems,
  services,
  zones,
  elements,
  currencies,
  onSave,
  onDelete,
}: {
  lines: ProductRateCardLine[];
  cards: ProductRateCard[];
  selectedCardId: string;
  costItems: Map<string, CostItem>;
  services: Map<string, ServiceInstance>;
  zones: Map<string, Zone>;
  elements: Map<string, ChargeElement>;
  currencies: Currency[];
  onSave: (id: string, values: Omit<ProductRateCardLine, "id">) => void;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState<Omit<ProductRateCardLine, "id">>({
    product_rate_card_id: "",
    cost_item_id: "",
    origin_zone_id: "",
    destination_zone_id: "",
    sla: "",
	    service_instance_id: "",
	    charge_element_id: "",
	    allocation_charge_element_id: "",
	    currency_code: "CNY",
    billing_method: "fixed",
    condition_expression: "",
    fuel_surcharge_enabled: false,
    price: 0,
    element_start: 0,
    element_end: 0,
    step: 0,
    notes: "",
  });
  const filtered = selectedCardId ? lines.filter((line) => line.product_rate_card_id === selectedCardId) : lines;
  const cardMap = byId(cards);
  return (
    <div className="panel wide-panel">
      <div className="section-head"><h3>产品价卡明细列表</h3></div>
      <div className="rate-table">
        <div className="rate-row rate-head"><span>价卡</span><span>费用项</span><span>分区</span><span>要素</span><span>方式</span><span>条件</span><span>价格</span><span>燃油</span><span>区间</span><span></span></div>
        {filtered.map((line) => editingId === line.id ? (
          <div className="rate-edit-row" key={line.id}>
            <label>价卡<select value={draft.product_rate_card_id} onChange={(event) => setDraft((current) => ({ ...current, product_rate_card_id: event.target.value }))}>{cards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label>
            <label>费用项<select value={draft.cost_item_id} onChange={(event) => setDraft((current) => ({ ...current, cost_item_id: event.target.value }))}>{Array.from(costItems.values()).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>起点分区<select value={draft.origin_zone_id} onChange={(event) => setDraft((current) => ({ ...current, origin_zone_id: event.target.value }))}>{Array.from(zones.values()).map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}</select></label>
            <label>终点分区<select value={draft.destination_zone_id} onChange={(event) => setDraft((current) => ({ ...current, destination_zone_id: event.target.value }))}>{Array.from(zones.values()).map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}</select></label>
	            <label>要素<select value={draft.charge_element_id} onChange={(event) => setDraft((current) => ({ ...current, charge_element_id: event.target.value }))}>{Array.from(elements.values()).map((element) => <option key={element.id} value={element.id}>{element.name}</option>)}</select></label>
	            <label>均摊要素<select value={draft.allocation_charge_element_id} onChange={(event) => setDraft((current) => ({ ...current, allocation_charge_element_id: event.target.value }))}><option value="">同计费要素</option>{Array.from(elements.values()).map((element) => <option key={element.id} value={element.id}>{element.name}</option>)}</select></label>
	            <label>币种<select value={draft.currency_code} onChange={(event) => setDraft((current) => ({ ...current, currency_code: event.target.value }))}>{currencies.map((currency) => <option key={currency.code} value={currency.code}>{currency.code}</option>)}</select></label>
	            <label>方式<select value={draft.billing_method === "allocated" ? "allocated_fixed" : draft.billing_method} onChange={(event) => setDraft((current) => ({ ...current, billing_method: event.target.value as BillingMethod }))}><BillingMethodOptions /></select></label>
            <label>均摊单元<select value={draft.service_instance_id} onChange={(event) => setDraft((current) => ({ ...current, service_instance_id: event.target.value }))}><option value="">请选择</option>{Array.from(services.values()).map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
            <label>条件<input value={draft.condition_expression} onChange={(event) => setDraft((current) => ({ ...current, condition_expression: event.target.value }))} /></label>
            <label>燃油<select value={yesNo(draft.fuel_surcharge_enabled)} onChange={(event) => setDraft((current) => ({ ...current, fuel_surcharge_enabled: event.target.value === "是" }))}><option value="否">否</option><option value="是">是</option></select></label>
            <label>价格<input type="number" value={draft.price} onChange={(event) => setDraft((current) => ({ ...current, price: n(event.target.value) }))} /></label>
            <label>起点<input type="number" value={draft.element_start} onChange={(event) => setDraft((current) => ({ ...current, element_start: n(event.target.value) }))} /></label>
            <label>终点<input type="number" value={draft.element_end} onChange={(event) => setDraft((current) => ({ ...current, element_end: n(event.target.value) }))} /></label>
            <label>步长<input type="number" step="0.01" value={draft.step} onChange={(event) => setDraft((current) => ({ ...current, step: n(event.target.value) }))} /></label>
            <label>SLA<input value={draft.sla} onChange={(event) => setDraft((current) => ({ ...current, sla: event.target.value }))} /></label>
            <label>备注<input value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} /></label>
            <span className="row-actions">
              <button type="button" className="icon-button" onClick={() => { onSave(line.id, draft); setEditingId(""); }} title="保存"><Check size={16} /></button>
              <button type="button" className="icon-button" onClick={() => setEditingId("")} title="取消"><X size={16} /></button>
            </span>
          </div>
        ) : (
          <div className="rate-row" key={line.id}>
            <span>{cardMap.get(line.product_rate_card_id)?.name}</span>
            <span>{costItems.get(line.cost_item_id)?.name}</span>
            <span>{zones.get(line.origin_zone_id)?.name} → {zones.get(line.destination_zone_id)?.name}</span>
	            <span>{elements.get(line.charge_element_id)?.name}{isAllocatedMethod(line.billing_method) && line.allocation_charge_element_id ? ` / 均摊:${elements.get(line.allocation_charge_element_id)?.name ?? line.allocation_charge_element_id}` : ""}{line.service_instance_id ? ` / ${services.get(line.service_instance_id)?.name ?? line.service_instance_id}` : ""}</span>
            <span>{billingMethodLabel(line.billing_method)}</span>
            <span>{line.condition_expression || "-"}</span>
            <span>{line.price} {line.currency_code}</span>
            <span>{yesNo(line.fuel_surcharge_enabled)}</span>
            <span>({line.element_start}, {line.element_end}] 步长{line.step || "-"}</span>
            <span className="row-actions">
	              <button className="icon-button" onClick={() => { setEditingId(line.id); setDraft({ product_rate_card_id: line.product_rate_card_id, cost_item_id: line.cost_item_id, origin_zone_id: line.origin_zone_id, destination_zone_id: line.destination_zone_id, sla: line.sla, service_instance_id: line.service_instance_id, charge_element_id: line.charge_element_id, allocation_charge_element_id: line.allocation_charge_element_id, currency_code: line.currency_code, billing_method: line.billing_method, condition_expression: line.condition_expression, fuel_surcharge_enabled: line.fuel_surcharge_enabled, price: line.price, element_start: line.element_start, element_end: line.element_end, step: line.step, notes: line.notes }); }} title="编辑"><Edit3 size={16} /></button>
              <button className="icon-button" onClick={() => onDelete(line.id)} title="删除"><Trash2 size={16} /></button>
            </span>
          </div>
        ))}
        {filtered.length === 0 && <p className="empty">当前产品价卡下暂无明细。</p>}
      </div>
    </div>
  );
}

function RateLineTable({
  lines,
  cards,
  rateCards,
  selectedRateCardId,
  onSelectRateCard,
  costItems,
  zones,
  elements,
  currencies,
  onSave,
  onDelete,
}: {
  lines: RateCardLine[];
  cards: Map<string, RateCard>;
  rateCards: RateCard[];
  selectedRateCardId: string;
  onSelectRateCard: (id: string) => void;
  costItems: Map<string, CostItem>;
  zones: Map<string, Zone>;
  elements: Map<string, ChargeElement>;
  currencies: Currency[];
  onSave: (id: string, values: Omit<RateCardLine, "id">) => void;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState<Omit<RateCardLine, "id">>({
    rate_card_id: "",
    cost_item_id: "",
    origin_zone_id: "",
    destination_zone_id: "",
	    sla: "",
	    charge_element_id: "",
	    allocation_charge_element_id: "",
	    currency_code: "CNY",
    billing_method: "fixed",
    condition_expression: "",
    fuel_surcharge_enabled: false,
    price: 0,
    element_start: 0,
    element_end: 0,
    step: 0,
    notes: "",
  });
  const filteredLines = selectedRateCardId ? lines.filter((line) => line.rate_card_id === selectedRateCardId) : lines;
  return (
    <div className="panel wide-panel">
      <div className="section-head">
        <h3>价卡明细列表</h3>
        <label>
          价卡筛选
          <select value={selectedRateCardId} onChange={(event) => onSelectRateCard(event.target.value)}>
            <option value="">全部价卡</option>
            {rateCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}
          </select>
        </label>
      </div>
      <div className="rate-table">
        <div className="rate-row rate-head"><span>价卡</span><span>费用项</span><span>分区</span><span>要素</span><span>方式</span><span>条件</span><span>价格</span><span>燃油</span><span>区间</span><span></span></div>
        {filteredLines.map((line) => editingId === line.id ? (
          <div className="rate-edit-row" key={line.id}>
            <label>价卡<select value={draft.rate_card_id} onChange={(event) => setDraft((current) => ({ ...current, rate_card_id: event.target.value }))}>{rateCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label>
            <label>费用项<select value={draft.cost_item_id} onChange={(event) => setDraft((current) => ({ ...current, cost_item_id: event.target.value }))}>{Array.from(costItems.values()).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>起点分区<select value={draft.origin_zone_id} onChange={(event) => setDraft((current) => ({ ...current, origin_zone_id: event.target.value }))}>{Array.from(zones.values()).map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}</select></label>
            <label>终点分区<select value={draft.destination_zone_id} onChange={(event) => setDraft((current) => ({ ...current, destination_zone_id: event.target.value }))}>{Array.from(zones.values()).map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}</select></label>
	            <label>要素<select value={draft.charge_element_id} onChange={(event) => setDraft((current) => ({ ...current, charge_element_id: event.target.value }))}>{Array.from(elements.values()).map((element) => <option key={element.id} value={element.id}>{element.name}</option>)}</select></label>
	            <label>均摊要素<select value={draft.allocation_charge_element_id} onChange={(event) => setDraft((current) => ({ ...current, allocation_charge_element_id: event.target.value }))}><option value="">同计费要素</option>{Array.from(elements.values()).map((element) => <option key={element.id} value={element.id}>{element.name}</option>)}</select></label>
	            <label>币种<select value={draft.currency_code} onChange={(event) => setDraft((current) => ({ ...current, currency_code: event.target.value }))}>{currencies.map((currency) => <option key={currency.code} value={currency.code}>{currency.code}</option>)}</select></label>
	            <label>方式<select value={draft.billing_method === "allocated" ? "allocated_fixed" : draft.billing_method} onChange={(event) => setDraft((current) => ({ ...current, billing_method: event.target.value as BillingMethod }))}><BillingMethodOptions /></select></label>
            <label>条件<input value={draft.condition_expression} onChange={(event) => setDraft((current) => ({ ...current, condition_expression: event.target.value }))} /></label>
            <label>燃油<select value={yesNo(draft.fuel_surcharge_enabled)} onChange={(event) => setDraft((current) => ({ ...current, fuel_surcharge_enabled: event.target.value === "是" }))}><option value="否">否</option><option value="是">是</option></select></label>
            <label>价格<input type="number" value={draft.price} onChange={(event) => setDraft((current) => ({ ...current, price: n(event.target.value) }))} /></label>
            <label>起点<input type="number" value={draft.element_start} onChange={(event) => setDraft((current) => ({ ...current, element_start: n(event.target.value) }))} /></label>
            <label>终点<input type="number" value={draft.element_end} onChange={(event) => setDraft((current) => ({ ...current, element_end: n(event.target.value) }))} /></label>
            <label>步长<input type="number" step="0.01" value={draft.step} onChange={(event) => setDraft((current) => ({ ...current, step: n(event.target.value) }))} /></label>
            <label>SLA<input value={draft.sla} onChange={(event) => setDraft((current) => ({ ...current, sla: event.target.value }))} /></label>
            <label>备注<input value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} /></label>
            <span className="row-actions">
              <button type="button" className="icon-button" onClick={() => { onSave(line.id, draft); setEditingId(""); }} title="保存"><Check size={16} /></button>
              <button type="button" className="icon-button" onClick={() => setEditingId("")} title="取消"><X size={16} /></button>
            </span>
          </div>
        ) : (
          <div className="rate-row" key={line.id}>
            <span>{cards.get(line.rate_card_id)?.name}</span>
            <span>{costItems.get(line.cost_item_id)?.name}</span>
            <span>{zones.get(line.origin_zone_id)?.name} → {zones.get(line.destination_zone_id)?.name}</span>
	            <span>{elements.get(line.charge_element_id)?.name}{isAllocatedMethod(line.billing_method) && line.allocation_charge_element_id ? ` / 均摊:${elements.get(line.allocation_charge_element_id)?.name ?? line.allocation_charge_element_id}` : ""}</span>
            <span>{billingMethodLabel(line.billing_method)}</span>
            <span>{line.condition_expression || "-"}</span>
            <span>{line.price} {line.currency_code}</span>
            <span>{yesNo(line.fuel_surcharge_enabled)}</span>
            <span>({line.element_start}, {line.element_end}] 步长{line.step || "-"}</span>
            <span className="row-actions">
	              <button type="button" className="icon-button" onClick={() => { setEditingId(line.id); setDraft({ rate_card_id: line.rate_card_id, cost_item_id: line.cost_item_id, origin_zone_id: line.origin_zone_id, destination_zone_id: line.destination_zone_id, sla: line.sla, charge_element_id: line.charge_element_id, allocation_charge_element_id: line.allocation_charge_element_id, currency_code: line.currency_code, billing_method: line.billing_method, condition_expression: line.condition_expression, fuel_surcharge_enabled: line.fuel_surcharge_enabled, price: line.price, element_start: line.element_start, element_end: line.element_end, step: line.step, notes: line.notes }); }} title="编辑"><Edit3 size={16} /></button>
              <button type="button" className="icon-button" onClick={() => onDelete(line.id)} title="删除"><Trash2 size={16} /></button>
            </span>
          </div>
        ))}
        {filteredLines.length === 0 && <p className="empty">当前价卡下暂无明细。</p>}
      </div>
    </div>
  );
}

export default App;
