# PMS System Flow

This document is the stable reference for how the current PMS demo system works end to end.

It is written for product alignment, implementation follow-up, environment migration, and future context recovery.

## 1. Purpose

PMS is a demo system for:

- maintaining logistics pricing master data
- configuring supplier service units
- grouping service units by business selection rules
- composing customer-facing products from service units and service groups
- defining cost and product rate cards
- importing zone, order, consolidation, and rate-card data
- calculating order cost, revenue, profit, and margin
- supporting consolidation allocation pricing
- using Codex as a local business-file configuration assistant

The current repository supports:

- WSL Ubuntu development and Codex-assisted operation
- Docker-based PMS business runtime validation

Windows native runtime is not supported.

## 2. Current Implementation Map

Primary code locations:

- `backend/app/main.py`: API routes, auth, imports, Codex bridge
- `backend/app/models.py`: Pydantic models
- `backend/app/database.py`: SQLite schema and migrations
- `backend/app/calculator.py`: calculation engine
- `frontend/src/App.tsx`: current frontend application and business UI
- `frontend/src/App.css`: application styles

Important implementation note:

- the frontend is currently a large single-file application; functional verification should come before refactoring it into modules

## 3. Main User Journey

The main PMS business journey is:

1. login
2. maintain master data
3. configure service units
4. configure service groups and members
5. assemble products from service units and service groups
6. configure cost rate cards
7. configure product rate cards or product pricing rules
8. configure fuel surcharge rules
9. import zones, rate cards, orders, or consolidation mappings when needed
10. calculate orders
11. review cost and revenue details
12. recalculate or export results
13. optionally use the Codex assistant to convert external business files into PMS-ready artifacts

## 4. Functional Areas

### 4.1 Authentication and Users

The backend uses SQLite-backed login sessions. The first administrator is created from `PMS_ADMIN_USERNAME` and `PMS_ADMIN_PASSWORD`. Set a unique password of at least 12 characters before the first startup. Administrators can create accounts for other users. Users can edit their display name and change their password from the account menu.

### 4.2 Master Data

Master data includes:

- service segments
- cost items
- zones
- zone ranges
- charge elements
- currencies

Charge elements are the measurable calculation drivers. Typical examples:

- `weight` / 重量
- `pieces` / 件数
- `labels` / 标签数
- `a` / 长
- `b` / 宽
- `c` / 高

The system can show active charge elements dynamically on the order form and order import template.

### 4.3 Zones and Zone Ranges

Zone is master data. A zone contains:

- name
- country
- type
- status
- notes

Zone ranges are child records under zones. Each zone can have many postcode ranges.

Important behavior:

- zone is no longer treated as a single postcode interval
- postcode matching happens through zone ranges first
- blank postcode start and end means the full country range for that zone

### 4.4 Service Units

A service unit is one executable supplier service capability.

Key fields:

- name
- service segment
- supplier
- billing-weight flag
- dim factor
- status
- notes

Billing-weight behavior:

- when disabled, `weight` uses the order's actual weight
- when enabled, volume weight is `a * b * c / dim_factor`
- billing weight is `max(actual weight, volume weight)`
- if dimensions or dim factor are invalid, billing weight falls back to actual weight

### 4.5 Service Groups

A service group is a selectable business layer containing multiple service units.

Group member fields include:

- service unit
- upstream dependency
- density range
- daily capacity kg
- priority
- notes

Implemented selection strategies:

- `priority`: choose the first eligible member by priority
- `density_ratio`: choose a member by order kg/CBM density interval
- `daily_capacity`: choose a member whose remaining daily capacity can absorb the order weight

Configured but not fully business-expanded yet:

- `lowest_cost`
- `fastest_sla`

Current calculation treats unsupported/future strategies through the default candidate filtering path.

### 4.6 Products

A product is the customer-facing logistics product.

Products can be assembled from ordered nodes:

- service unit nodes
- service group nodes

The UI supports selecting nodes and drag-reordering them.

Product pricing modes:

- fixed amount
- cost plus fixed amount
- cost plus margin
- product rate card

Products can also have their own billing-weight setting for product-side revenue calculation.

## 5. Pricing and Billing

### 5.1 Cost Rate Cards

Cost rate cards belong to service units and calculate internal cost.

Implemented functions:

- create/edit card headers
- create/edit/delete lines
- Excel export
- Excel import with card header and detail rows
- import overwrite by same card name
- fuel flag on lines
- allocated billing on lines

### 5.2 Product Rate Cards

Product rate cards belong to products and calculate customer-facing revenue.

Implemented functions:

- create/edit/delete product card headers
- create/edit/delete lines
- Excel export
- Excel import with card header and detail rows
- import overwrite by same card name
- fuel flag on lines
- allocated billing on lines
- service unit selection for product-side allocated billing

### 5.3 Rate-Card Line Fields

Cost and product rate-card lines share these main fields:

- cost item
- origin zone
- destination zone
- SLA
- charge element
- currency
- billing method
- condition expression
- fuel surcharge flag
- price
- element start
- element end
- step
- notes

Product rate-card lines also include:

- service instance id for allocated billing

### 5.4 Billing Methods

Supported billing methods:

- `fixed`
- `unit`
- `first`
- `continued`
- `conditional_fixed`
- `allocated`

Meaning:

- `fixed`: one fixed amount when the quantity falls in the interval
- `unit`: quantity times price, with optional step rounding
- `first`: first-weight style fixed charge above the start point
- `continued`: additional-weight style charge above the start point
- `conditional_fixed`: fixed charge when condition expression evaluates true
- `allocated`: split a consolidation total by charge-element proportion

### 5.5 Conditional Expressions

Condition expressions are safely parsed, not evaluated as arbitrary Python.

Available variables:

- `a`: length
- `b`: width
- `c`: height
- `w`: actual weight
- `bw`: billing weight

Supported operators include arithmetic, comparisons, `and`, and `or`.

Example:

```text
(a*b*c)/w >= 6000
```

### 5.6 Fuel Surcharge

Fuel surcharge rules can target:

- cost rate cards
- product rate cards

Calculation behavior:

- a rule must be active and effective by billing time
- the matching line must have the fuel flag enabled
- fuel is generated as a separate result segment
- source line cost/revenue is multiplied by the fuel percentage
- currency conversion follows the source line currency

## 6. Calculation Flow

For one order:

1. parse order created time as billing time
2. match origin and destination zones by country/postcode
3. expand product nodes in configured order
4. for service unit nodes, calculate that service directly
5. for service group nodes, choose an eligible member by group strategy
6. find the active cost rate card for each chosen service unit
7. filter cost lines by origin/destination zone
8. calculate cost lines by billing method, interval, charge element, and condition
9. add cost fuel segments when applicable
10. calculate product revenue by either product pricing rule or product rate card
11. add product fuel segments when applicable
12. convert currencies to the base reporting amount
13. return total cost, revenue, profit, margin, cost details, and revenue details

Important behavior:

- if no zone matches, the related service cost is not calculated
- if no active rate card matches billing time, the result contains a zero-cost explanation segment
- if no lines match the zone or interval, the result contains a zero-cost explanation segment
- daily-capacity service group usage is accumulated during order calculation

## 7. Consolidation and Allocated Pricing

Allocated pricing splits one consolidation total back to order-level results by charge-element proportion.

Orders carry:

- `reference_no`

Consolidation mapping rows contain:

- service instance
- reference number
- consolidation number

For a line whose billing method is `allocated`:

- `price` is treated as the consolidation total
- line charge element defines the allocation basis
- matching interval still applies
- current order amount is:

```text
line price * current order basis / total basis of same service instance + consolidation number
```

Implemented sides:

- cost side
- product revenue side

Current constraints:

- one service instance + reference number maps to one consolidation number
- one consolidation number cannot span multiple service instances

When consolidation mappings are imported, affected orders are recalculated.

## 8. Import and Export Flows

### 8.1 Zone Import

Canonical endpoint:

```text
POST /api/zones/import
```

One file can:

1. create missing zones by name
2. create or update zone ranges under those zones

Accepted UI columns include:

- 分区
- 国家
- 类型
- 邮编起
- 邮编止
- 备注

ASCII-safe fields supported by the backend model:

- `zone_name`
- `country`
- `zone_type`
- `postcode_start`
- `postcode_end`
- `notes`

### 8.2 Cost Rate-Card Import

The frontend Excel parser expects:

- card header rows with card name, service unit, effective start/end, status, notes
- detail rows with cost item, origin zone, destination zone, SLA, fuel flag, charge element, currency, billing method, condition expression, price, element start/end, step, notes

Import behavior:

- validates master-data references before sending
- sends one card header plus lines to the backend
- backend overwrites same-name card and replaces its lines

### 8.3 Product Rate-Card Import

Product rate-card import mirrors cost rate-card import.

Additional field:

- allocated service unit for product-side `allocated` lines

### 8.4 Order Import

Order import supports:

- product name or product id
- customer
- reference number
- origin country/postcode
- destination country/postcode
- dynamic charge-element columns by name or code
- notes

After import:

- orders are inserted
- calculation runs in bulk
- results are created immediately

### 8.5 Consolidation Import

Consolidation import supports:

- 服务单元
- 参考单号
- 合单号

After import:

- mappings are inserted or updated
- affected orders are recalculated

### 8.6 Result Export

Result export includes:

- cost detail rows
- revenue detail rows
- reference number
- product
- service unit
- service group
- rate card
- cost item
- zones
- charge element
- billing method
- interval
- billable quantity
- currency
- original amount
- exchange rate
- RMB amount
- total cost
- revenue
- profit
- margin

## 9. Result Model

Calculation results contain:

- order id
- product id
- reference number
- segment cost details
- revenue segment details
- total cost
- revenue
- profit
- margin rate

The result screen supports:

- selecting results
- recalculating selected orders by a chosen billing time
- deleting selected orders/results
- expanding cost detail
- expanding revenue detail
- exporting to Excel

## 10. Codex Assistant Flow

Codex is an optional local assistant. Set `PMS_ENABLE_CODEX=1` in the backend environment to enable it for administrators.

### 10.1 UI Capability

The floating PMS assistant panel supports:

- open/close
- runtime unavailable warning
- session dropdown
- new session
- instruction input
- multiple file upload
- execute processing
- recent history display
- generated output display
- generated file links and download

### 10.2 Backend APIs

Implemented API surface:

- `GET /api/ai/codex/status`
- `GET /api/ai/codex/sessions`
- `POST /api/ai/codex/sessions`
- `GET /api/ai/codex/sessions/{session_id}/history`
- `POST /api/ai/codex/upload`
- `POST /api/ai/codex/process`
- `GET /api/ai/codex/files/{task_id}/{relative_path}`
- `POST /api/ai/codex-test`

### 10.3 File Layout

Codex backend storage lives under `codex-home` by default.

Session files:

- `codex-home/sessions/{session_id}/meta.json`
- `codex-home/sessions/{session_id}/history.json`
- `codex-home/sessions/{session_id}/uploads/`

Task files:

- `codex-home/tasks/{task_id}/uploads/`
- `codex-home/tasks/{task_id}/output/`

Upload behavior:

- uploaded files are written into both current task uploads and session uploads
- when a later task runs in the same session, session uploads are copied into that task upload folder

Process behavior:

- backend builds a PMS configuration-assistant prompt
- prompt includes output directory, user instruction, recent conversation history, and uploaded file list
- backend calls local `codex exec`
- final assistant message is read from `--output-last-message`
- generated output files are listed from the task output directory
- instruction/output/task id are appended to session history

### 10.4 Runtime Policy

Current policy:

- WSL/local is the supported Codex operator path
- Docker is PMS business runtime first
- Codex-in-Docker is not yet treated as a required stable path

## 11. Runtime Modes

### 11.1 WSL Development

Preferred local development path:

- `scripts/start-dev.sh`
- `scripts/stop-dev.sh`
- `scripts/dev-backend.sh`
- `scripts/dev-frontend.sh`

The local development scripts bind both services to the loopback interface. The backend supports `workspace-write` and `read-only` Codex execution modes.

### 11.2 Docker Runtime

Preferred deployment-style business verification path:

```bash
docker compose up -d --build
```

Docker currently mounts:

- `./backend/data:/app/data`

Docker does not currently mount:

- `codex-home`

This means Docker should be verified as PMS business runtime first.

## 12. Current Known Boundaries

### 12.1 Business Runtime

Implemented and ready for verification:

- master data
- service units
- service groups
- product assembly
- cost rate cards
- product rate cards
- fuel surcharge rules
- zone import
- order import and calculation
- consolidation allocation
- result review, recalculation, deletion, export

### 12.2 Codex Runtime

Implemented in WSL/local workflow:

- panel
- sessions
- upload
- process
- history
- generated file download

Still separate from Docker business runtime unless explicitly configured later.

### 12.3 Maintainability

Main technical debt:

- `frontend/src/App.tsx` is large and should eventually be split by feature
- import UX should become more consistent across all import types
- Docker/Codex policy should be documented separately if container execution becomes required
