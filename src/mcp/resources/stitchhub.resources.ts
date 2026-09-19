import { PrismaService } from '../../prisma/prisma.service';
import { AnalyticsService } from '../../analytics/analytics.service';
import { McpRequestContext } from '../types/mcp-context';
import { formatDate } from '../common/date-parser';

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  read: (context: McpRequestContext) => Promise<string>;
}

export function registerStitchHubResources(
  prisma: PrismaService,
  analyticsService: AnalyticsService,
): McpResourceDefinition[] {
  return [
    {
      uri: 'stitchhub://system/status',
      name: 'System Status',
      description: 'Current health and database connectivity status of the StitchHub application.',
      mimeType: 'application/json',
      read: async () => {
        let dbOk = false;
        try {
          await prisma.$queryRaw`SELECT 1`;
          dbOk = true;
        } catch {
          dbOk = false;
        }
        return JSON.stringify(
          {
            name: 'StitchHub Server',
            version: '1.0.0',
            status: 'HEALTHY',
            database: dbOk ? 'CONNECTED' : 'DISCONNECTED',
            timestamp: new Date().toISOString(),
          },
          null,
          2,
        );
      },
    },

    {
      uri: 'stitchhub://users/workers',
      name: 'Worker Roster',
      description: 'Active list of workers and users registered in StitchHub.',
      mimeType: 'application/json',
      read: async () => {
        const workers = await prisma.user.findMany({
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            monthlySalary: true,
          },
          orderBy: { name: 'asc' },
        });
        return JSON.stringify(workers, null, 2);
      },
    },

    {
      uri: 'stitchhub://work/descriptions',
      name: 'Work Catalog',
      description: 'Standard garment work descriptions and active piece-rate prices.',
      mimeType: 'application/json',
      read: async () => {
        const descs = await prisma.workDescription.findMany({
          select: {
            id: true,
            text: true,
            pricePerUnit: true,
            _count: {
              select: { works: true, exports: true },
            },
          },
          orderBy: { text: 'asc' },
        });
        return JSON.stringify(descs, null, 2);
      },
    },

    {
      uri: 'stitchhub://exports/companies',
      name: 'Client Companies',
      description: 'Client brands and buyer companies with shipment totals.',
      mimeType: 'application/json',
      read: async () => {
        const companies = await prisma.company.findMany({
          select: {
            id: true,
            name: true,
            _count: {
              select: { exports: true },
            },
          },
          orderBy: { name: 'asc' },
        });
        return JSON.stringify(companies, null, 2);
      },
    },

    {
      uri: 'stitchhub://finance/categories',
      name: 'Expense Categories',
      description: 'Catalog of unique expense and income categories used in StitchHub.',
      mimeType: 'application/json',
      read: async () => {
        const categories = await prisma.expense.findMany({
          distinct: ['category', 'type'],
          select: {
            category: true,
            type: true,
          },
          orderBy: { category: 'asc' },
        });
        return JSON.stringify(categories, null, 2);
      },
    },

    {
      uri: 'stitchhub://analytics/overview',
      name: 'Current Month Financial Overview',
      description: 'Live financial snapshot (revenue, worker costs, expenses, net profit) for the current month.',
      mimeType: 'application/json',
      read: async () => {
        const now = new Date();
        const startOfMonth = formatDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
        const endOfMonth = formatDate(now);
        const overview = await analyticsService.getFinancialOverview(startOfMonth, endOfMonth);
        return JSON.stringify(
          {
            period: { from: startOfMonth, to: endOfMonth },
            overview,
          },
          null,
          2,
        );
      },
    },
  ];
}
