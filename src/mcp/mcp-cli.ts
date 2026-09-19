import { NestFactory } from '@nestjs/core';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AppModule } from '../app.module';
import { McpService } from './mcp.service';

async function bootstrap() {
  // Silence stdout logging so it does not corrupt stdio JSON-RPC stream
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });

  const mcpService = app.get(McpService);
  const defaultUser = await mcpService.getDefaultUser();

  const server = mcpService.createServer(defaultUser);
  const transport = new StdioServerTransport();

  await server.connect(transport);
  process.stderr.write(`[StitchHub MCP] Stdio server connected as ${defaultUser.email} (${defaultUser.role})\n`);

  process.on('SIGINT', async () => {
    await server.close();
    await app.close();
    process.exit(0);
  });
}

bootstrap().catch((err) => {
  process.stderr.write(`[StitchHub MCP Error] ${err?.message || err}\n`);
  process.exit(1);
});
