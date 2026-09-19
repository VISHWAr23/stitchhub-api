import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  Req,
  Res,
  Headers,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { McpService } from './mcp.service';
import { McpRequestContext } from './types/mcp-context';
import { Public } from '../common/decorators/public.decorator';

@Controller(['mcp', 'api/mcp'])
export class McpController {
  private readonly logger = new Logger(McpController.name);
  private transports: Map<string, SSEServerTransport> = new Map();

  constructor(private readonly mcpService: McpService) {}

  /**
   * GET /api/mcp/openapi.json
   * Dynamically generate and serve OpenAPI 3.1.0 schema for ChatGPT Custom GPT Actions
   */
  @Public()
  @Get('openapi.json')
  getOpenApiSpec(
    @Req() req: Request,
    @Query('mode') mode?: 'essential' | 'all' | 'gateway',
  ) {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000';
    const baseUrl = `${protocol}://${host}`;
    return this.mcpService.generateOpenApiSpec(baseUrl, mode || 'essential');
  }

  /**
   * GET /api/mcp/tools
   * List all available MCP tools and their schemas
   */
  @Public()
  @Get('tools')
  async listTools() {
    return {
      tools: this.mcpService.getToolsList(),
    };
  }

  /**
   * GET /api/mcp/resources
   * List all available MCP resources
   */
  @Public()
  @Get('resources')
  async listResources() {
    return {
      resources: this.mcpService.getResourcesList(),
    };
  }

  /**
   * GET /api/mcp/resource
   * Read resource content by URI
   */
  @Public()
  @Get('resource')
  async readResource(
    @Query('uri') uri: string,
    @Headers('authorization') authHeader?: string,
    @Headers('x-api-key') apiKeyHeader?: string,
    @Query('apiKey') apiKeyQuery?: string,
  ) {
    const token = authHeader || apiKeyHeader || apiKeyQuery;
    let user = await this.mcpService.authenticateToken(token);
    if (!user) {
      user = await this.mcpService.getDefaultUser();
    }
    const context: McpRequestContext = { user, source: 'http' };
    return this.mcpService.readResource(uri, context);
  }

  /**
   * POST /api/mcp/execute
   * Universal tool executor gateway for ChatGPT Actions or unified callers
   */
  @Public()
  @Post('execute')
  @HttpCode(HttpStatus.OK)
  async executeUniversal(
    @Body() body: { tool_name?: string; name?: string; arguments?: any },
    @Headers('authorization') authHeader?: string,
    @Headers('x-api-key') apiKeyHeader?: string,
    @Req() req?: Request,
  ) {
    const toolName = body?.tool_name || body?.name;
    if (!toolName) {
      throw new BadRequestException('Missing "tool_name" in request body');
    }
    return this.callTool(toolName, body?.arguments || body, authHeader, apiKeyHeader, req);
  }

  /**
   * GET /api/mcp/tools/:name
   * Read-only HTTP GET tool execution for friction-free AI queries
   */
  @Public()
  @Get('tools/:name')
  @HttpCode(HttpStatus.OK)
  async callToolGet(
    @Param('name') name: string,
    @Query() query: any,
    @Headers('authorization') authHeader?: string,
    @Headers('x-api-key') apiKeyHeader?: string,
    @Req() req?: Request,
  ) {
    return this.callTool(name, query, authHeader, apiKeyHeader, req);
  }

  /**
   * POST /api/mcp/tools/:name
   * Direct HTTP RPC tool execution with authentication and role checking
   */
  @Public()
  @Post('tools/:name')
  @HttpCode(HttpStatus.OK)
  async callTool(
    @Param('name') name: string,
    @Body() body: any,
    @Headers('authorization') authHeader?: string,
    @Headers('x-api-key') apiKeyHeader?: string,
    @Req() req?: Request,
  ) {
    const token = authHeader || apiKeyHeader || (req?.query?.apiKey as string);
    let user = await this.mcpService.authenticateToken(token);
    if (!user) {
      // In development, default to default admin user if unauthenticated
      if (process.env.NODE_ENV !== 'production') {
        user = await this.mcpService.getDefaultUser();
      } else {
        throw new UnauthorizedException('Authentication required. Provide Bearer JWT token or X-API-Key.');
      }
    }

    const context: McpRequestContext = {
      user,
      idempotencyKey: body?.idempotencyKey,
      source: 'http',
      ipAddress: req?.ip,
      userAgent: req?.headers['user-agent'],
    };

    return this.mcpService.executeTool(name, body?.arguments || body || {}, context);
  }

  /**
   * GET /api/mcp/sse
   * Official MCP Server-Sent Events (SSE) Transport endpoint
   */
  @Public()
  @Get('sse')
  async handleSse(
    @Req() req: Request,
    @Res() res: Response,
    @Headers('authorization') authHeader?: string,
    @Headers('x-api-key') apiKeyHeader?: string,
  ) {
    const token = authHeader || apiKeyHeader || (req?.query?.apiKey as string);
    let user = await this.mcpService.authenticateToken(token);
    if (!user) {
      user = await this.mcpService.getDefaultUser();
    }

    const transport = new SSEServerTransport('/api/mcp/messages', res);
    const sessionId = transport.sessionId;
    this.transports.set(sessionId, transport);

    this.logger.log(`Created new MCP SSE session: ${sessionId} for user ${user.email} (${user.role})`);

    const server = this.mcpService.createServer(user);
    await server.connect(transport);

    req.on('close', () => {
      this.logger.log(`Closing MCP SSE session: ${sessionId}`);
      this.transports.delete(sessionId);
    });
  }

  /**
   * POST /api/mcp/messages
   * Official MCP message transport endpoint linked to active SSE session
   */
  @Public()
  @Post('messages')
  async handleMessages(
    @Req() req: Request,
    @Res() res: Response,
    @Query('sessionId') sessionId?: string,
  ) {
    if (!sessionId) {
      res.status(HttpStatus.BAD_REQUEST).send('Missing sessionId query parameter');
      return;
    }

    const transport = this.transports.get(sessionId);
    if (!transport) {
      res.status(HttpStatus.NOT_FOUND).send(`Session "${sessionId}" not found`);
      return;
    }

    await transport.handlePostMessage(req, res);
  }
}

