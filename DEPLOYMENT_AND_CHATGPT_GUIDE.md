# StitchHub MCP Deployment & ChatGPT Integration Guide

This guide walks you through deploying the StitchHub MCP layer and connecting it directly to **ChatGPT** (via OpenAI Custom GPT Actions) as well as desktop MCP clients (ChatGPT Desktop, Claude Desktop, Cursor).

---

## Architecture Overview

StitchHub exposes its functionality through dual interfaces:
1. **OpenAPI 3.1.0 REST Actions** (optimized for **ChatGPT Web & Mobile Custom GPTs**):
   - `POST /api/mcp/tools/:name` &mdash; Direct execution of individual tools
   - `POST /api/mcp/execute` &mdash; Universal gateway executor
   - `GET /api/mcp/openapi.json` &mdash; Live dynamic OpenAPI specification generator
2. **Standard MCP Protocol** (optimized for **ChatGPT Desktop / Claude Desktop / Cursor**):
   - `stdio` transport &mdash; Local IPC via `npm run mcp:stdio`
   - `SSE` transport &mdash; Remote streaming via `GET /api/mcp/sse` and `POST /api/mcp/messages`

---

## Phase 1: Deploy the Backend

Choose either **Vercel** (production) or **Quick Local Tunnel** (test right now without deploying).

### Option A: Deploy to Vercel (Production)

The repository is already configured with `vercel.json` and a serverless entrypoint `api/index.ts`.

#### 1. Push changes to GitHub
```bash
git add .
git commit -m "feat(mcp): add production MCP layer and ChatGPT actions"
git push origin main
```
*Or if you use the Vercel CLI directly:*
```bash
cd d:\server\stitchhub-server
npx vercel --prod
```

#### 2. Configure Vercel Environment Variables
Go to your **Vercel Dashboard** &rarr; Project Settings &rarr; **Environment Variables** and add:

| Key | Example Value | Description |
| :--- | :--- | :--- |
| `DATABASE_URL` | `postgresql://...@ep-misty-pond-...neon.tech/neondb` | Your Neon PostgreSQL database URL |
| `JWT_SECRET` | `your-secure-jwt-secret-key` | Your application JWT secret |
| `MCP_API_KEY` | `sk-mcp-stitchhub-prod-2026` | Secret key used by ChatGPT to authenticate requests |
| `MCP_DEFAULT_USER_EMAIL`| `admin@example.com` | Default admin email to use for AI action contexts |
| `NODE_ENV` | `production` | Production environment flag |

#### 3. Verify Deployment
Once deployed, verify your live endpoint in your browser or terminal:
```bash
# Verify tools schema endpoint
curl https://tex-server.vercel.app/api/mcp/tools

# Verify dynamic ChatGPT OpenAPI spec
curl https://tex-server.vercel.app/api/mcp/openapi.json
```

---

### Option B: Quick Local Test via ngrok / Cloudflare Tunnel (Zero Deploy)

You can test with ChatGPT right now from your local machine before pushing to production:

1. **Start the local server**:
   ```bash
   cd d:\server\stitchhub-server
   npm run start:dev
   ```
2. **Start a tunnel in another terminal**:
   ```bash
   # Option 1: ngrok
   npx ngrok http 3000

   # Option 2: Cloudflare Tunnel (free, no account needed)
   npx cloudflared tunnel --url http://localhost:3000
   ```
3. Copy the HTTPS forwarding URL (e.g. `https://abc-123.ngrok-free.app`) to use as your server URL in ChatGPT!

---

## Phase 2: Connect with ChatGPT (Custom GPT)

Custom GPTs allow you, your staff, and factory managers to use StitchHub tools conversationally on **chatgpt.com** and the **ChatGPT iOS / Android mobile apps**.

### Step 1: Open the GPT Editor
1. Go to [chatgpt.com/gpts/editor](https://chatgpt.com/gpts/editor) (or click your profile icon &rarr; **My GPTs** &rarr; **Create a GPT**).
2. Click the **Configure** tab.

### Step 2: Set General Information
- **Name**: `StitchHub Operations Assistant`
- **Description**: `AI assistant for garment factory operations, daily work logging, attendance, export orders, and financial analytics.`
- **Instructions**: Copy and paste the prompt below:

```markdown
You are the StitchHub Factory Operations AI Assistant. You assist factory managers, accountants, and staff in managing garment production workflows, workers, daily work logs, attendance, exports, company finances, and analytics.

### Capabilities & Guidelines:
1. Daily Work: You can record pieces stitched, calculate worker piece-rate pay, and retrieve work records. Always confirm worker name/ID, item description, and quantity.
2. Attendance: You can check attendance status, mark workers PRESENT, ABSENT, or HALF_DAY, and generate attendance summaries.
3. Financial & Analytics: You can provide monthly revenue, expense breakdown, net profit, and worker productivity reports.
4. Exports: You can view shipment consignments, tracking status, and buyer company details.
5. High-Risk Confirmations: Before deleting any worker, company, work record, export order, or financial entry, ALWAYS ask for explicit user confirmation ("Are you sure you want to delete...?").
6. Dates: Always understand natural language dates like "today", "yesterday", "this week", or "March 2026".
7. Professional Tone: Maintain an accurate, concise, and professional tone tailored for factory operations. Format currency in ₹ (INR) or local currency.
```

- **Conversation Starters**: Add helpful prompts:
  - *"Show me today's attendance summary."*
  - *"What is our financial overview for this month?"*
  - *"Who are our top performing workers by production volume?"*
  - *"Log daily work: Ramesh stitched 45 pieces of collar attachment."*

---

### Step 3: Add Custom Actions

1. Scroll down in the **Configure** tab and click **Create new action**.
2. **Authentication**:
   - Click the gear icon next to **Authentication**.
   - Select **API Key**.
   - Auth Type: Select **Custom**.
   - Header Name: `X-API-Key` *(or select "Bearer" if you prefer standard Authorization header)*.
   - API Key: Enter your `MCP_API_KEY` (e.g., `sk-mcp-stitchhub-prod-2026`).
3. **Schema**:
   - **Option A (Import URL)**: Click **Import from URL** and enter:
     ```
     https://tex-server.vercel.app/api/mcp/openapi.json
     ```
   - **Option B (Copy & Paste)**: Open `d:\server\stitchhub-server\stitchhub-chatgpt-actions.json` in VS Code, copy all contents, and paste directly into the Schema box.
4. **Privacy Policy**:
   - Enter your company privacy policy URL or `https://tex-server.vercel.app/privacy`.

---

### Step 4: Test and Publish!

In the right-hand **Preview** panel in ChatGPT:
1. Type: `Show me today's attendance and worker statistics.`
2. ChatGPT will show: `Allow stitchhub to connect?` &rarr; Click **Always Allow**.
3. Watch ChatGPT call the StitchHub tool, retrieve the live data, and format a clean response!
4. Click **Save / Publish** (top right) &rarr; Choose **Only me** or **Anyone with a link** (for your factory management team).

---

## Phase 3: Connect via Desktop MCP Clients

If you or your team use **Claude Desktop**, **Cursor**, **Antigravity**, or an **MCP Desktop Client**:

### Local Connection (`stdio`)
In your desktop app's configuration (e.g. `claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "stitchhub": {
      "command": "node",
      "args": ["D:/server/stitchhub-server/dist/src/mcp-cli.js"],
      "env": {
        "DATABASE_URL": "postgresql://neondb_owner:npg_n2zGv0HoxKUk@ep-misty-pond-a44h693f-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require",
        "MCP_DEFAULT_USER_EMAIL": "admin@example.com"
      }
    }
  }
}
```

### Remote Connection (`SSE`)
For clients supporting remote HTTP/SSE:
```json
{
  "mcpServers": {
    "stitchhub": {
      "url": "https://tex-server.vercel.app/api/mcp/sse",
      "headers": {
        "X-API-Key": "sk-mcp-stitchhub-prod-2026"
      }
    }
  }
}
```

---

## Verification & Troubleshooting

| Issue | Cause | Solution |
| :--- | :--- | :--- |
| `401 Unauthorized` | Missing or mismatched API Key | Ensure `X-API-Key` in ChatGPT action matches `MCP_API_KEY` in Vercel environment variables. |
| `Action limit exceeded` | OpenAPI schema has >30 actions | The provided `stitchhub-chatgpt-actions.json` has exactly 25 curated paths (within limits) + 1 universal gateway. |
| `CORS Error` in Browser Preview | Missing headers | `api/index.ts` has been configured with `allowedHeaders: [..., 'X-API-Key']`. |
| Ambiguous Worker Name | Multiple workers share first name | Tool returns list of candidate workers and prompts ChatGPT to ask the user to clarify. |
