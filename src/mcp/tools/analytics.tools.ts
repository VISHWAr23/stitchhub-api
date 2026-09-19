import { z } from 'zod';
import { AnalyticsService } from '../../analytics/analytics.service';
import { McpRequestContext } from '../types/mcp-context';
import { AuthContextValidator } from '../common/auth-context';
import { EntityResolver } from '../common/entity-resolver';
import { McpErrorHandler } from '../common/error-handler';
import { parseDateRangeExpression } from '../common/date-parser';
import { Role } from '@prisma/client';

export function registerAnalyticsTools(
  analyticsService: AnalyticsService,
  resolver: EntityResolver,
) {
  return [
    {
      name: 'get_financial_overview',
      description: 'Get comprehensive executive financial summary: Total Revenue (from exports), Total Costs (Worker Piece-work / Salary, Company Expenses), Gross Profit, Net Profit, and Profit Margin percentages. Requires OWNER role.',
      inputSchema: z.object({
        dateRange: z.string().optional().describe('Date range like "this month", "last month", "this year"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const overview = await analyticsService.getFinancialOverview(start, end);
          return McpErrorHandler.success(
            overview,
            `Financial overview for ${start || 'all time'} to ${end || 'now'}: Revenue $${overview.revenue?.total || 0}, Net Profit $${overview.profit?.net || 0} (${overview.profitMargin || 0}%).`,
          );
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_profit_margin_analysis',
      description: 'Analyze profit margins (Gross, Operating, Net) and break-even points (units required and revenue target) over a period. Requires OWNER role.',
      inputSchema: z.object({
        dateRange: z.string().optional().describe('Date range like "this month", "last month", "this year"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const margins = await analyticsService.getProfitMarginAnalysis(start, end);
          return McpErrorHandler.success(margins, 'Retrieved profit margin and break-even analysis.');
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_worker_productivity_analytics',
      description: 'Get worker productivity analytics: efficiency rankings, pieces stitched, average daily units, and total earnings. Requires OWNER role.',
      inputSchema: z.object({
        dateRange: z.string().optional().describe('Date range like "this month", "last month", "this week"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const productivity = await analyticsService.getWorkerProductivity(start, end);
          return McpErrorHandler.success(productivity, 'Retrieved worker productivity analytics.');
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_salary_analytics',
      description: 'Get factory-wide salary analytics: compare piece-rate earnings vs fixed salary paid, compute worker efficiency, and average earnings per worker. Requires OWNER role.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).optional().describe('Filter by specific worker ID or name'),
        dateRange: z.string().optional().describe('Date range like "this month", "last month", "this year"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          let workerId: number | undefined;
          if (args.worker !== undefined) {
            const resolved = await resolver.resolveWorker(args.worker);
            if (resolved.notFound) {
              return McpErrorHandler.handle(new Error(resolved.message || 'Worker not found'));
            }
            if (resolved.ambiguous && resolved.matches) {
              return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolved.matches);
            }
            workerId = resolved.entity!.id;
          }

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const salaryStats = await analyticsService.getSalaryAnalytics(start, end, workerId);
          return McpErrorHandler.success(salaryStats, 'Retrieved salary analytics.');
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_revenue_analytics',
      description: 'Analyze garment export revenue, breakdown by buyer company, shipment volumes, and revenue concentration. Requires OWNER role.',
      inputSchema: z.object({
        company: z.union([z.number(), z.string()]).optional().describe('Filter by company ID or name'),
        dateRange: z.string().optional().describe('Date range like "this month", "last month", "this year"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          let companyId: number | undefined;
          if (args.company !== undefined) {
            const resolved = await resolver.resolveCompany(args.company);
            if (resolved.notFound) {
              return McpErrorHandler.handle(new Error(resolved.message || 'Company not found'));
            }
            if (resolved.ambiguous && resolved.matches) {
              return McpErrorHandler.ambiguousMatches('company', String(args.company), resolved.matches);
            }
            companyId = resolved.entity!.id;
          }

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const revenueStats = await analyticsService.getRevenueAnalytics(start, end, companyId);
          return McpErrorHandler.success(revenueStats, 'Retrieved revenue analytics.');
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_worker_salary_breakdown',
      description: 'Get deep-dive individual worker salary report: daily piece earnings, salary disbursements, and net balance over a period. Workers can view their own; owners can view any.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).optional().describe('Worker ID or name (workers automatically filtered to self)'),
        dateRange: z.string().optional().describe('Date range like "this month", "last month"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);

          let targetWorkerId: number;
          if (context.user.role === Role.WORKER) {
            targetWorkerId = context.user.id;
          } else {
            if (args.worker === undefined) {
              throw new Error('Worker ID or name is required for owner queries.');
            }
            const resolved = await resolver.resolveWorker(args.worker);
            if (resolved.notFound) {
              return McpErrorHandler.handle(new Error(resolved.message || 'Worker not found'));
            }
            if (resolved.ambiguous && resolved.matches) {
              return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolved.matches);
            }
            targetWorkerId = resolved.entity!.id;
          }

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const breakdown = await analyticsService.getWorkerSalaryBreakdown(targetWorkerId, start, end);
          return McpErrorHandler.success(breakdown, `Retrieved salary breakdown for worker #${targetWorkerId}.`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },
  ];
}
