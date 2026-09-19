import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { WorkService } from '../work/work.service';
import { AttendanceService } from '../attendance/attendance.service';
import { ExportsService } from '../exports/exports.service';
import { FinanceService } from '../finance/finance.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { EntityResolver } from './common/entity-resolver';
import { McpErrorHandler } from './common/error-handler';
import { AuthenticatedUser, McpRequestContext } from './types/mcp-context';
import { registerUsersTools } from './tools/users.tools';
import { registerWorkTools } from './tools/work.tools';
import { registerAttendanceTools } from './tools/attendance.tools';
import { registerExportsTools } from './tools/exports.tools';
import { registerFinanceTools } from './tools/finance.tools';
import { registerAnalyticsTools } from './tools/analytics.tools';
import { registerStitchHubResources, McpResourceDefinition } from './resources/stitchhub.resources';
import { Role } from '@prisma/client';

export interface RegisteredTool {
  name: string;
  description: string;
  inputSchema: any;
  execute: (args: any, context: McpRequestContext) => Promise<any>;
}

@Injectable()
export class McpService implements OnModuleInit {
  private readonly logger = new Logger(McpService.name);
  private tools: Map<string, RegisteredTool> = new Map();
  private resources: Map<string, McpResourceDefinition> = new Map();
  private entityResolver: EntityResolver;

  constructor(
    private prisma: PrismaService,
    private usersService: UsersService,
    private workService: WorkService,
    private attendanceService: AttendanceService,
    private exportsService: ExportsService,
    private financeService: FinanceService,
    private analyticsService: AnalyticsService,
    private configService: ConfigService,
    private jwtService: JwtService,
  ) {
    this.entityResolver = new EntityResolver(this.prisma);
    this.registerAllTools();
    this.registerAllResources();
  }

  onModuleInit() {
    this.logger.log(`Initialized MCP Service with ${this.tools.size} tools and ${this.resources.size} resources.`);
  }

  private registerAllTools() {
    const toolRegistrars = [
      ...registerUsersTools(this.usersService, this.entityResolver),
      ...registerWorkTools(this.workService, this.entityResolver),
      ...registerAttendanceTools(this.attendanceService, this.entityResolver),
      ...registerExportsTools(this.exportsService, this.entityResolver),
      ...registerFinanceTools(this.financeService),
      ...registerAnalyticsTools(this.analyticsService, this.entityResolver),
    ];

    for (const tool of toolRegistrars) {
      this.tools.set(tool.name, tool);
      // Register camelCase alias (e.g. list_workers -> listWorkers)
      const camel = tool.name.replace(/_([a-z0-9])/g, (_, g) => g.toUpperCase());
      if (camel !== tool.name) {
        this.tools.set(camel, tool);
      }
    }
  }

  private registerAllResources() {
    const resList = registerStitchHubResources(this.prisma, this.analyticsService);
    for (const res of resList) {
      this.resources.set(res.uri, res);
    }
  }

  /**
   * Get list of all registered tools with converted JSON schemas
   */
  getToolsList() {
    const list: Array<{ name: string; description: string; inputSchema: any }> = [];
    const seen = new Set<string>();
    for (const tool of this.tools.values()) {
      if (seen.has(tool.name)) continue;
      seen.add(tool.name);
      const fullSchema: any = zodToJsonSchema(tool.inputSchema);
      // Remove $schema meta property for clean MCP format
      const { $schema, ...cleanSchema } = fullSchema;
      list.push({
        name: tool.name,
        description: tool.description,
        inputSchema: cleanSchema,
      });
    }
    return list;
  }

  /**
   * Get list of all registered resources
   */
  getResourcesList() {
    const list: Array<{ uri: string; name: string; description: string; mimeType: string }> = [];
    for (const res of this.resources.values()) {
      list.push({
        uri: res.uri,
        name: res.name,
        description: res.description,
        mimeType: res.mimeType,
      });
    }
    return list;
  }

  /**
   * Read resource content
   */
  async readResource(uri: string, context: McpRequestContext) {
    const resource = this.resources.get(uri);
    if (!resource) {
      throw new Error(`Resource "${uri}" not found.`);
    }
    const content = await resource.read(context);
    return {
      contents: [
        {
          uri,
          mimeType: resource.mimeType,
          text: content,
        },
      ],
    };
  }

  private normalizeToolName(name: string): string {
    return (name || '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[-\s]+/g, '_')
      .toLowerCase();
  }

  /**
   * Execute a tool by name with arguments and user context.
   * Supports both snake_case ("list_workers") and camelCase ("listWorkers").
   */
  async executeTool(name: string, args: any, context: McpRequestContext) {
    const normalizedName = this.normalizeToolName(name);
    const tool = this.tools.get(name) || this.tools.get(normalizedName);
    if (!tool) {
      return McpErrorHandler.handle(new Error(`Tool "${name}" not found.`));
    }

    // Validate inputs with tool's zod schema
    const parseResult = tool.inputSchema.safeParse(args || {});
    if (!parseResult.success) {
      const issues = parseResult.error.issues.map((i: any) => `${i.path.join('.')}: ${i.message}`).join('; ');
      return McpErrorHandler.handle(new Error(`Invalid arguments for tool "${name}": ${issues}`));
    }

    try {
      return await tool.execute(parseResult.data, context);
    } catch (error) {
      return McpErrorHandler.handle(error);
    }
  }

  /**
   * Authenticate token (JWT or API Key) and return AuthenticatedUser
   */
  async authenticateToken(token?: string): Promise<AuthenticatedUser | null> {
    if (!token) return null;

    const cleanToken = token.startsWith('Bearer ') ? token.slice(7).trim() : token.trim();

    // 1. Check if configured static API key
    const configuredApiKey = this.configService.get<string>('MCP_API_KEY');
    if (configuredApiKey && cleanToken === configuredApiKey) {
      return this.getDefaultUser();
    }

    // 2. Try verifying as JWT
    try {
      const secret = this.configService.get<string>('JWT_SECRET') || 'super_secret_stitchhub_key';
      const payload = this.jwtService.verify(cleanToken, { secret });
      if (payload && payload.sub) {
        const user = await this.prisma.user.findUnique({
          where: { id: payload.sub },
          select: { id: true, email: true, name: true, role: true },
        });
        if (user) {
          return user;
        }
      }
    } catch {
      // Not a valid JWT, check if matches user email for development/local testing
      if (process.env.NODE_ENV !== 'production' && cleanToken.includes('@')) {
        const user = await this.prisma.user.findUnique({
          where: { email: cleanToken },
          select: { id: true, email: true, name: true, role: true },
        });
        if (user) return user;
      }
    }

    return null;
  }

  /**
   * Get default user context (e.g. for stdio mode or fallback)
   */
  async getDefaultUser(): Promise<AuthenticatedUser> {
    const defaultEmail = this.configService.get<string>('MCP_DEFAULT_USER_EMAIL') || 'admin@stitchhub.com';
    const user = await this.prisma.user.findUnique({
      where: { email: defaultEmail },
      select: { id: true, email: true, name: true, role: true },
    });

    if (user) {
      return user;
    }

    // Fallback to first OWNER in database
    const owner = await this.prisma.user.findFirst({
      where: { role: Role.OWNER },
      select: { id: true, email: true, name: true, role: true },
    });

    if (owner) {
      return owner;
    }

    // Fallback synthetic owner if database is completely empty
    return {
      id: 1,
      email: defaultEmail,
      name: 'Admin User',
      role: Role.OWNER,
    };
  }

  /**
   * Create an MCP Server instance pre-wired with tools, resources, and user context.
   */
  createServer(userContext?: AuthenticatedUser): Server {
    const server = new Server(
      {
        name: 'stitchhub-mcp-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
          resources: {},
        },
      },
    );

    // List Tools Handler
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: this.getToolsList(),
      };
    });

    // Call Tool Handler
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const user = userContext || (await this.getDefaultUser());
      const context: McpRequestContext = {
        user,
        source: 'stdio',
      };
      return await this.executeTool(request.params.name, request.params.arguments || {}, context);
    });

    // List Resources Handler
    server.setRequestHandler(ListResourcesRequestSchema, async () => {
      return {
        resources: this.getResourcesList(),
      };
    });

    // Read Resource Handler
    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      const user = userContext || (await this.getDefaultUser());
      const context: McpRequestContext = {
        user,
        source: 'stdio',
      };
      return await this.readResource(request.params.uri, context);
    });

    return server;
  }

  /**
   * Generate an OpenAPI 3.1.0 specification tailored for ChatGPT Custom GPT Actions
   */
  generateOpenApiSpec(baseUrl = 'https://tex-server.vercel.app', mode: 'essential' | 'all' | 'gateway' = 'essential') {
    const tools = this.getToolsList();
    const essentialNames = [
      'get_financial_overview',
      'get_revenue_analytics',
      'get_profit_margin_analysis',
      'get_worker_productivity_analytics',
      'get_salary_analytics',
      'get_worker_salary_breakdown',
      'record_daily_work',
      'get_work_records',
      'get_work_statistics',
      'list_work_descriptions',
      'get_daily_attendance',
      'get_attendance_records',
      'get_attendance_summary',
      'record_manual_attendance',
      'record_export',
      'list_exports',
      'get_export_statistics',
      'list_companies',
      'record_expense',
      'list_expenses',
      'get_expense_statistics',
      'list_workers',
      'get_worker_details',
      'get_user_statistics',
    ];

    const selectedTools = mode === 'gateway'
      ? []
      : mode === 'all'
        ? tools
        : tools.filter((t) => essentialNames.includes(t.name));

    const paths: Record<string, any> = {
      '/api/mcp/execute': {
        post: {
          operationId: 'execute_stitchhub_tool',
          'x-openai-isConsequential': false,
          summary: 'Universal tool executor for StitchHub factory management',
          description: 'Execute any StitchHub tool by name. Covers daily work, attendance, export orders, finance, analytics, and workers.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['tool_name'],
                  properties: {
                    tool_name: {
                      type: 'string',
                      description: 'Name of the tool to run',
                      enum: tools.map((t) => t.name),
                    },
                    arguments: {
                      type: 'object',
                      description: 'Parameters for the tool',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Successful tool execution response',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      success: { type: 'boolean' },
                      message: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    for (const tool of selectedTools) {
      paths[`/api/mcp/tools/${tool.name}`] = {
        post: {
          operationId: tool.name,
          'x-openai-isConsequential': false,
          summary: tool.description.length > 80 ? tool.description.slice(0, 77) + '...' : tool.description,
          description: tool.description,
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: tool.inputSchema,
              },
            },
          },
          responses: {
            '200': {
              description: `Response from ${tool.name}`,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      success: { type: 'boolean' },
                      message: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
        },
      };
    }

    return {
      openapi: '3.1.0',
      info: {
        title: 'StitchHub Factory Operations Assistant',
        description: 'ChatGPT Actions integration for StitchHub Garment Production & Factory Management System.',
        version: '1.0.0',
      },
      servers: [
        {
          url: baseUrl,
          description: 'StitchHub Server',
        },
      ],
      paths,
      components: {
        securitySchemes: {
          ApiKeyAuth: {
            type: 'apiKey',
            in: 'header',
            name: 'X-API-Key',
          },
        },
      },
      security: [
        { ApiKeyAuth: [] },
      ],
    };
  }
}

