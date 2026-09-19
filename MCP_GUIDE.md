# 🧵 StitchHub Model Context Protocol (MCP) Guide

Comprehensive documentation for the StitchHub MCP Layer, enabling AI assistants (such as Antigravity, Claude Desktop, Cursor, and custom agentic systems) to securely interact with StitchHub's manufacturing, tracking, and financial operations.

---

## 🏛️ Architecture Overview

The MCP layer sits between AI assistants and StitchHub's core domain services, adhering strictly to the principle that **the backend services remain the source of truth**.

```
┌─────────────────────────┐
│       AI Assistant      │ (Antigravity / Claude Desktop / Cursor / Custom Agent)
└────────────┬────────────┘
             │ JSON-RPC 2.0 via:
             │  • Stdio Transport (Local CLI)
             │  • SSE / HTTP Transport (Remote / Production)
             ▼
┌─────────────────────────┐
│     StitchHub MCP       │
│ ┌─────────────────────┐ │
│ │ Security & Auth     │ │ (JWT / API Key / Role Checks: OWNER vs WORKER)
│ ├─────────────────────┤ │
│ │ Entity Resolver     │ │ (Disambiguates Worker names, Companies, Garments)
│ ├─────────────────────┤ │
│ │ Date Parser         │ │ (Natural Language: "today", "yesterday", "this month")
│ ├─────────────────────┤ │
│ │ Idempotency Cache   │ │ (Prevents duplicate write actions on voice retries)
│ ├─────────────────────┤ │
│ │ Audit Logger        │ │ (Tracks all mutating operations safely)
│ └─────────────────────┘ │
└────────────┬────────────┘
             │ Method Calls (reusing existing validation & business rules)
             ▼
┌─────────────────────────┐
│ Existing NestJS Services│ (UsersService, WorkService, AttendanceService,
│                         │  ExportsService, FinanceService, AnalyticsService)
└────────────┬────────────┘
             │ Type-safe Queries
             ▼
┌─────────────────────────┐
│   Prisma ORM / Postgres │ (Neon Database)
└─────────────────────────┘
```

---

## 🔐 Authentication & Authorization Model

### Identity & Roles
StitchHub enforces two primary roles:
1. **`OWNER` (Admin)**: Full access to all management operations, business analytics, worker management, financial overview, export shipments, and salary disbursements.
2. **`WORKER`**: Scoped access strictly limited to their own profile, piece-work records (`my-work`), and attendance history (`my-attendance`). Workers are blocked with `ForbiddenException` from accessing other workers' data or administrative tools.

### Transport Authentication
- **HTTP / SSE Mode**: Pass standard JWT token or configured `MCP_API_KEY`:
  ```http
  Authorization: Bearer <jwt_token>
  ```
  or
  ```http
  X-API-Key: <mcp_api_key>
  ```
- **Stdio Mode**: Context is authenticated on startup via `MCP_DEFAULT_USER_EMAIL` (defaults to `admin@stitchhub.com` with `OWNER` role, or configured worker email for worker-scoped agents).

---

## 🛡️ Security Protections & Best Practices

1. **No Arbitrary Code / SQL**: The MCP layer exposes strictly mapped domain tools. No raw SQL (`$queryRawUnsafe`), shell execution, or unrestricted table queries are permitted.
2. **Input Validation**: Every tool enforces a strict, typed **Zod** schema. Invalid or unexpected parameters are rejected before reaching backend services.
3. **Information Sanitization**: Error messages and tool outputs are filtered to remove internal database credentials, connection strings, SQL queries, and stack traces. Passwords and secret keys are permanently excluded from outputs.
4. **Audit Logging**: Every mutating action (`create_*`, `record_*`, `update_*`, `delete_*`) logs a structured audit trail with timestamp, user ID, user role, action type, target resource, and status.
5. **Idempotency & Duplicate Prevention**: Mutating tools accept an optional `idempotencyKey` parameter. Repetitive calls (e.g. from voice retries or network reconnections) return the cached result rather than duplicating database records.
6. **Destructive Action Confirmation Safeguards**: Deletion tools (`delete_worker`, `delete_work_record`, `delete_company`, `delete_export`, `delete_expense`, `delete_salary_payment`) require `confirm: true`. If omitted or `false`, the tool returns a safety preview detailing the exact impact and instructs the assistant to ask the user for confirmation.

---

## 📅 Natural Language Date & Entity Engines

### Date Expressions
Parameters support human-friendly dates which automatically normalize to UTC start-of-day / end-of-day adhering to ISO 8601:
- Single dates: `"today"`, `"yesterday"`, `"tomorrow"`, or ISO `"YYYY-MM-DD"`.
- Date ranges: `"today"`, `"yesterday"`, `"this week"`, `"last week"`, `"this month"`, `"last month"`, `"this year"`, `"past 7 days"`, `"past 30 days"`.

### Intelligent Entity Resolution & Disambiguation
When referring to workers, buyer companies, or garment descriptions by name:
- If an exact match or single partial match is found, it resolves automatically.
- If **multiple matches** exist (e.g., "John"), the tool returns `ambiguous: true` along with candidate IDs and details, prompting the user to clarify rather than guessing.
- If no match is found, an explicit `notFound: true` message is returned.

---

## 🧰 Complete Catalog of MCP Tools (45 Tools)

### 1. Workers & User Management (9 Tools)
| Tool Name | Role | Description |
|-----------|------|-------------|
| `list_workers` | OWNER | List all workers/users with optional role filter. |
| `get_worker_details` | OWNER / Self | Get worker profile, salary balance, payments, and work totals for a month. |
| `get_user_statistics` | OWNER | System overview of total users and breakdown by role. |
| `create_worker` | OWNER | Register a new worker or owner account with name, email, password, salary. |
| `update_worker` | OWNER / Self | Update worker profile (name, email, role, monthly salary). |
| `delete_worker` | OWNER | Delete a worker account. Requires `confirm: true`. |
| `record_salary_payment` | OWNER | Record a salary payment to a worker with date & notes. |
| `list_salary_payments` | OWNER | View salary disbursement history for a worker with date range filters. |
| `delete_salary_payment` | OWNER | Delete a salary disbursement entry. Requires `confirm: true`. |

### 2. Daily Work & Descriptions (8 Tools)
| Tool Name | Role | Description |
|-----------|------|-------------|
| `list_work_descriptions` | Any | Catalog of garment descriptions and active piece rates. |
| `create_or_update_work_description` | OWNER | Add garment description or update catalog unit price. |
| `record_daily_work` | OWNER | Log piece-work completed by a worker. Synchronizes attendance to `PRESENT`. |
| `get_work_records` | Any (Self/OWNER) | Search work records by date range, worker, or description. |
| `get_work_by_id` | Any (Self/OWNER) | View a single work record by ID. |
| `update_work_record` | OWNER | Edit quantity, unit price, date, or description of a work record. |
| `delete_work_record` | OWNER | Delete a work record. Requires `confirm: true`. |
| `get_work_statistics` | Any (Self/OWNER) | Aggregated pieces stitched, total earnings, and average piece price. |

### 3. Factory Attendance (5 Tools)
| Tool Name | Role | Description |
|-----------|------|-------------|
| `get_daily_attendance` | OWNER | Full factory attendance roster & status summary for a date. |
| `get_attendance_records` | Any (Self/OWNER) | Query attendance records across date range and workers. |
| `get_attendance_summary` | Any (Self/OWNER) | Attendance rate percentage, present/absent days, and worker breakdown. |
| `get_all_attendance_report` | OWNER | Complete factory attendance matrix report over a date range. |
| `record_manual_attendance` | OWNER | Manually mark attendance (`PRESENT`, `ABSENT`, `HALF_DAY`, `LEAVE`). |

### 4. Exports & Buyer Companies (10 Tools)
| Tool Name | Role | Description |
|-----------|------|-------------|
| `list_companies` | OWNER | List all client buyer brands with shipment counts. |
| `create_company` | OWNER | Register a new client buyer brand. |
| `update_company` | OWNER | Rename an existing client company. |
| `delete_company` | OWNER | Delete a company (only if no shipments attached). Requires `confirm: true`. |
| `record_export` | OWNER | Log a garment export shipment with quantity, price, buyer, payment status. |
| `list_exports` | OWNER | Query export shipments with filters (company, date range, payment status). |
| `get_export_by_id` | OWNER | View specific export shipment details. |
| `update_export` | OWNER | Update export quantity, price, buyer, or payment status. |
| `delete_export` | OWNER | Delete an export shipment. Requires `confirm: true`. |
| `get_export_statistics` | OWNER | Total units exported, gross revenue, collected revenue, pending revenue. |

### 5. Finance & Expenses (7 Tools)
| Tool Name | Role | Description |
|-----------|------|-------------|
| `record_expense` | Any | Record `COMPANY` expense, `HOME` expense, or `HOME_INCOME`. |
| `list_expenses` | Any | Query expenses by type, category, date range. |
| `get_expense_by_id` | Any | View details of a specific expense entry. |
| `update_expense` | Any | Update expense amount, category, type, date, or note. |
| `delete_expense` | Any | Delete an expense entry. Requires `confirm: true`. |
| `get_expense_statistics` | Any | Total spending and category breakdown. |
| `list_expense_categories` | Any | Unique category names for autocomplete and suggestions. |

### 6. Business Analytics & Financial Reporting (6 Tools)
| Tool Name | Role | Description |
|-----------|------|-------------|
| `get_financial_overview` | OWNER | Executive P&L: Gross Revenue, Worker Costs, Expenses, Net Profit, Margin %. |
| `get_profit_margin_analysis` | OWNER | Gross margin, operating margin, net margin, and break-even units/revenue. |
| `get_worker_productivity_analytics` | OWNER | Efficiency rankings, daily stitching averages, total pieces. |
| `get_salary_analytics` | OWNER | Comparison of piece-rate earned vs salary paid, worker efficiency. |
| `get_revenue_analytics` | OWNER | Revenue breakdown by buyer company, volume concentration, and trends. |
| `get_worker_salary_breakdown` | Any (Self/OWNER) | Deep-dive worker ledger: daily pieces, disbursements, net balance. |

---

## 📖 Complete Catalog of Read-Only MCP Resources (6 Resources)

| Resource URI | MIME Type | Description |
|--------------|-----------|-------------|
| `stitchhub://system/status` | `application/json` | Server health, database connectivity, and active version. |
| `stitchhub://users/workers` | `application/json` | Live roster of registered workers, IDs, emails, roles, and salaries. |
| `stitchhub://work/descriptions` | `application/json` | Garment catalog and standard piece rates. |
| `stitchhub://exports/companies` | `application/json` | Client buyer companies with export shipment totals. |
| `stitchhub://finance/categories` | `application/json` | Catalog of registered expense and income categories. |
| `stitchhub://analytics/overview` | `application/json` | Live financial snapshot (revenue, costs, profit) for current month. |

---

## 🚀 Setup & Local Execution

### 1. Running over Stdio (Claude Desktop / Antigravity / Cursor)
Add to your client MCP configuration (e.g. `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "stitchhub": {
      "command": "node",
      "args": ["d:/server/stitchhub-server/dist/src/mcp/mcp-cli.js"],
      "env": {
        "DATABASE_URL": "postgresql://neondb_owner:...@ep-misty-pond-...neon.tech/neondb?sslmode=require",
        "JWT_SECRET": "super_secret_stitchhub_key",
        "MCP_DEFAULT_USER_EMAIL": "admin@stitchhub.com"
      }
    }
  }
}
```

Or run via npm script:
```bash
npm run mcp:stdio
```

### 2. Testing with the Official MCP Inspector
To inspect tools, schemas, and live calls interactively:
```bash
npm run mcp:inspect
```

### 3. Running as Web API / SSE Service
Start the NestJS backend:
```bash
npm run start:dev
```
Endpoints exposed:
- `GET http://localhost:3000/api/mcp/tools`: List all tools & schemas
- `GET http://localhost:3000/api/mcp/resources`: List all resources
- `GET http://localhost:3000/api/mcp/resource?uri=...`: Read resource content
- `POST http://localhost:3000/api/mcp/tools/:name`: Direct HTTP RPC call
- `GET http://localhost:3000/api/mcp/sse`: Official Server-Sent Events MCP endpoint
- `POST http://localhost:3000/api/mcp/messages`: Message endpoint for SSE session

---

## 💬 Example Natural Language Interactions

### Example 1: Logging Piece-Work
**User:** *"Record that John completed 45 sleeve stitchings today at $3.20 each."*  
**Assistant:** Resolves "John" -> Worker #2, resolves "Sleeve Stitching" -> Description #4, calls `record_daily_work`:
```json
{
  "worker": "John",
  "description": "Sleeve Stitching",
  "quantity": 45,
  "pricePerUnit": 3.20,
  "date": "today"
}
```
**Response:** *"Successfully recorded 45 units ($144.00) for John Doe. Attendance automatically updated to PRESENT for today."*

### Example 2: Financial Health Check
**User:** *"How are our finances looking for this month?"*  
**Assistant:** Calls `get_financial_overview` with `dateRange: "this month"`.  
**Response:** *"For September 2026, total export revenue is $24,500 with total costs of $11,200 ($6,800 in piece-work and $4,400 in company expenses). Net profit is $13,300 with a 54.3% profit margin."*

### Example 3: Deleting a Worker with Safeguards
**User:** *"Delete worker Mike from the system."*  
**Assistant:** Calls `delete_worker` with `confirm: false`.  
**Tool returns:** `needsConfirmation: true`.  
**Assistant:** *"Are you sure you want to permanently delete worker 'Mike Johnson' (ID: 3)? This will permanently remove their records. Please confirm to proceed."*  
**User:** *"Yes, please delete."*  
**Assistant:** Calls `delete_worker` with `confirm: true` to finalize.

---

## 🧪 Automated Testing
Run the automated MCP test suite covering all 45 tools, 6 resources, role security, date parsing, entity resolution, and confirmation guards:
```bash
npm run test
```
Result: **22 passed, 22 total** in ~3 seconds.
