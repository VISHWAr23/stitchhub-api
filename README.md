# StitchHub ERP — Backend API & MCP Server

Backend API and Model Context Protocol (MCP) server for **StitchHub ERP**, built with **NestJS**, **TypeScript**, **Prisma ORM**, and **PostgreSQL**.

- **Live API:** https://tex-server.vercel.app
- **Client Repository:** [`VISHWAr23/stitchhub-erp`](https://github.com/VISHWAr23/stitchhub-erp)

---

## Architecture & Modules

- **`AuthModule` & `UsersModule`:** JWT authentication via Passport (`OWNER` and `WORKER` roles) with `bcrypt` password hashing.
- **`WorkModule` & `AttendanceModule`:** Daily work piece-rate entries, `WorkDescription` rate catalog, and daily attendance records (`PRESENT`, `ABSENT`, `HALF_DAY`, `LEAVE`).
- **`ExportsModule`:** Company export tracking, pricing, payment status, and Excel generation (`exceljs`).
- **`FinanceModule` & `AnalyticsModule`:** Salary payments, company/home expense ledgers, and operational analytics.
- **`McpModule`:** Built-in MCP layer (`@modelcontextprotocol/sdk` + `zod` + `chrono-node`) enabling AI assistants and ChatGPT Actions to query and interact with StitchHub operations.

### Additional Documentation

- [StitchHub MCP Guide](MCP_GUIDE.md)
- [Deployment & ChatGPT Actions Guide](DEPLOYMENT_AND_CHATGPT_GUIDE.md)

---

## Tech Stack

- **Framework:** NestJS 11, TypeScript
- **Database:** PostgreSQL with Prisma ORM (`prisma/schema.prisma`)
- **Validation & Auth:** `class-validator`, `class-transformer`, `@nestjs/jwt`, `passport-jwt`, `bcrypt`
- **AI / MCP & Exports:** `@modelcontextprotocol/sdk`, `zod`, `chrono-node`, `exceljs`

---

## Local Development

1. Copy `.env.example` to `.env` and configure `DATABASE_URL` and JWT secrets.
2. Install dependencies and run database setup:

```bash
npm install
npx prisma generate
npx prisma migrate deploy
npm run prisma:seed
npm run start:dev
```

### Useful Scripts

- `npm run start:dev` — Run NestJS in watch mode
- `npm run build` — Compile the application
- `npm test` / `npm run test:e2e` — Run unit and end-to-end tests
- `npm run mcp:stdio` — Launch the local MCP stdio transport
- `npm run mcp:inspect` — Launch the MCP Inspector
