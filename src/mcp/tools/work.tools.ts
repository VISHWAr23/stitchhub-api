import { z } from 'zod';
import { WorkService } from '../../work/work.service';
import { McpRequestContext } from '../types/mcp-context';
import { AuthContextValidator } from '../common/auth-context';
import { EntityResolver } from '../common/entity-resolver';
import { McpErrorHandler } from '../common/error-handler';
import { AuditLogger } from '../common/audit-logger';
import { IdempotencyManager } from '../common/idempotency';
import { parseDateExpression, parseDateRangeExpression } from '../common/date-parser';
import { Role } from '@prisma/client';

export function registerWorkTools(
  workService: WorkService,
  resolver: EntityResolver,
) {
  return [
    {
      name: 'list_work_descriptions',
      description: 'Get all garment work descriptions and their standard unit prices in StitchHub. Sorted by popularity and alphabetically.',
      inputSchema: z.object({}),
      execute: async (_args: {}, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);
          const descriptions = await workService.getAllDescriptions();
          return McpErrorHandler.success(descriptions, `Retrieved ${descriptions.length} work description(s).`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'create_or_update_work_description',
      description: 'Create a new garment work description or update an existing description price per unit. Requires OWNER role.',
      inputSchema: z.object({
        text: z.string().min(1).describe('Description text, e.g. "Collar Stitching", "Pant Hemming"'),
        pricePerUnit: z.number().positive().optional().describe('Standard piece rate price per unit'),
      }),
      execute: async (args: { text: string; pricePerUnit?: number }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const result = await workService.createDescription({
            text: args.text.trim(),
            pricePerUnit: args.pricePerUnit,
          });

          AuditLogger.logWrite(context.user, 'CREATE_OR_UPDATE_DESCRIPTION', 'SUCCESS', {
            targetResource: 'WorkDescription',
            targetId: result.id,
            details: { text: result.text, pricePerUnit: result.pricePerUnit },
          });

          return McpErrorHandler.success(result, `Work description "${result.text}" saved successfully.`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'record_daily_work',
      description: 'Record completed piece-work for a worker. Automatically marks attendance as PRESENT for the day. Resolves worker name or ID, description text or ID. Supports natural language dates ("today", "yesterday"). Requires OWNER role.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).describe('Worker ID or name/email'),
        description: z.union([z.number(), z.string()]).describe('Work description ID or text (e.g. "Sleeve Stitching")'),
        quantity: z.number().int().positive().describe('Number of units completed'),
        pricePerUnit: z.number().positive().describe('Price per unit piece rate (e.g. 5.50)'),
        date: z.string().optional().describe('Date of work ("today", "yesterday", or "YYYY-MM-DD", default: today)'),
        updateDescriptionPrice: z.boolean().default(false).describe('Whether to update standard catalog price with this pricePerUnit'),
        idempotencyKey: z.string().optional().describe('Unique client token to prevent duplicate work submissions'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          const cached = IdempotencyManager.get(args.idempotencyKey || context.idempotencyKey);
          if (cached) {
            return McpErrorHandler.success(cached, 'Daily work recorded (retrieved from idempotency cache).');
          }

          // Resolve worker
          const resolvedWorker = await resolver.resolveWorker(args.worker);
          if (resolvedWorker.notFound) {
            return McpErrorHandler.handle(new Error(resolvedWorker.message || 'Worker not found'));
          }
          if (resolvedWorker.ambiguous && resolvedWorker.matches) {
            return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolvedWorker.matches);
          }
          const worker = resolvedWorker.entity!;

          // Resolve or prepare description
          let descriptionId: number | undefined;
          let descriptionText: string | undefined;

          if (typeof args.description === 'number' || !isNaN(Number(args.description))) {
            descriptionId = Number(args.description);
          } else {
            const descStr = String(args.description).trim();
            const resolvedDesc = await resolver.resolveWorkDescription(descStr);
            if (resolvedDesc.entity) {
              descriptionId = resolvedDesc.entity.id;
            } else if (resolvedDesc.ambiguous && resolvedDesc.matches) {
              return McpErrorHandler.ambiguousMatches('work description', descStr, resolvedDesc.matches);
            } else {
              descriptionText = descStr;
            }
          }

          const workDate = parseDateExpression(args.date);

          const work = await workService.createWork(worker.id, {
            date: workDate,
            quantity: args.quantity,
            pricePerUnit: args.pricePerUnit,
            descriptionId,
            description: descriptionText || '',
            userId: worker.id,
            updateDescriptionPrice: args.updateDescriptionPrice,
          });

          AuditLogger.logWrite(context.user, 'RECORD_WORK', 'SUCCESS', {
            targetResource: 'Work',
            targetId: work.id,
            details: {
              workerId: worker.id,
              workerName: worker.name,
              quantity: args.quantity,
              totalAmount: work.totalAmount,
              date: workDate,
            },
          });

          IdempotencyManager.set(args.idempotencyKey || context.idempotencyKey, work);
          return McpErrorHandler.success(
            work,
            `Successfully recorded ${args.quantity} units ($${work.totalAmount}) for ${worker.name} on ${workDate}. Attendance updated to PRESENT.`,
          );
        } catch (error) {
          AuditLogger.logWrite(context.user, 'RECORD_WORK', 'FAILED', {
            details: { worker: args.worker, quantity: args.quantity },
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_work_records',
      description: 'Search and filter work records with natural date ranges ("today", "yesterday", "this week", "last month"), worker filter, and description filter. Workers can only see their own records. Owners can query all.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).optional().describe('Worker ID or name (OWNER only; workers automatically filter to self)'),
        dateRange: z.string().optional().describe('Natural date range like "today", "yesterday", "this week", "last week", "this month", "last month"'),
        startDate: z.string().optional().describe('Explicit start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('Explicit end date (YYYY-MM-DD)'),
        descriptionId: z.number().optional().describe('Filter by work description ID'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);

          let targetUserId: number | undefined;

          if (context.user.role === Role.WORKER) {
            targetUserId = context.user.id;
          } else if (args.worker !== undefined) {
            const resolved = await resolver.resolveWorker(args.worker);
            if (resolved.notFound) {
              return McpErrorHandler.handle(new Error(resolved.message || 'Worker not found'));
            }
            if (resolved.ambiguous && resolved.matches) {
              return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolved.matches);
            }
            targetUserId = resolved.entity!.id;
          }

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          if (context.user.role === Role.WORKER) {
            const records = await workService.getMyWork(context.user.id, start, end);
            return McpErrorHandler.success(records, `Retrieved ${records.length} work record(s) for your account.`);
          }

          let records = await workService.getAllWork({
            userId: targetUserId,
            startDate: start,
            endDate: end,
          });

          if (args.descriptionId) {
            records = records.filter((r) => r.descriptionId === args.descriptionId);
          }

          return McpErrorHandler.success(records, `Retrieved ${records.length} work record(s).`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_work_by_id',
      description: 'Get full details of a specific work entry by ID. Access controlled to entry owner or OWNER role.',
      inputSchema: z.object({
        id: z.number().describe('ID of the work record'),
      }),
      execute: async (args: { id: number }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);
          const work = await workService.getWorkById(args.id, context.user.id, context.user.role);
          return McpErrorHandler.success(work, `Retrieved work entry #${args.id}.`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'update_work_record',
      description: 'Update quantity, price per unit, date, or description for an existing work record. Recalculates total amount. Requires OWNER role.',
      inputSchema: z.object({
        id: z.number().describe('ID of the work entry to update'),
        quantity: z.number().int().positive().optional().describe('New quantity'),
        pricePerUnit: z.number().positive().optional().describe('New unit price'),
        date: z.string().optional().describe('New date (YYYY-MM-DD or "today")'),
        descriptionId: z.number().optional().describe('New description ID'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          const updateData: any = {};
          if (args.quantity !== undefined) updateData.quantity = args.quantity;
          if (args.pricePerUnit !== undefined) updateData.pricePerUnit = args.pricePerUnit;
          if (args.date !== undefined) updateData.date = parseDateExpression(args.date);
          if (args.descriptionId !== undefined) updateData.descriptionId = args.descriptionId;

          const updated = await workService.updateWork(args.id, updateData, context.user.id, context.user.role);

          AuditLogger.logWrite(context.user, 'UPDATE_WORK', 'SUCCESS', {
            targetResource: 'Work',
            targetId: args.id,
            details: updateData,
          });

          return McpErrorHandler.success(updated, `Successfully updated work entry #${args.id}.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'UPDATE_WORK', 'FAILED', {
            targetId: args.id,
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'delete_work_record',
      description: 'Delete a work record. High-risk destructive operation. Requires explicit confirmation: set "confirm: true" to proceed. Requires OWNER role.',
      inputSchema: z.object({
        id: z.number().describe('ID of the work entry to delete'),
        confirm: z.boolean().default(false).describe('Must explicitly be true to confirm deletion'),
      }),
      execute: async (args: { id: number; confirm: boolean }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          if (!args.confirm) {
            return McpErrorHandler.confirmationRequired({
              action: 'DELETE_WORK_RECORD',
              targetId: args.id,
              description: `delete work record #${args.id}`,
              impact: 'This entry will be permanently removed. Worker monthly piece totals will be updated accordingly.',
            });
          }

          const result = await workService.deleteWork(args.id, context.user.id, context.user.role);

          AuditLogger.logWrite(context.user, 'DELETE_WORK', 'SUCCESS', {
            targetResource: 'Work',
            targetId: args.id,
          });

          return McpErrorHandler.success(result, `Work record #${args.id} deleted successfully.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'DELETE_WORK', 'FAILED', {
            targetId: args.id,
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_work_statistics',
      description: 'Get aggregated work statistics: total pieces stitched, total revenue/cost, average price per unit, count of entries. Supports date range, worker, and description filters.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).optional().describe('Filter by worker ID or name (workers automatically filtered to self)'),
        dateRange: z.string().optional().describe('Date range like "this week", "this month", "last month"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
        descriptionId: z.number().optional().describe('Filter by description ID'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);

          let targetUserId: number | undefined;
          if (context.user.role === Role.WORKER) {
            targetUserId = context.user.id;
          } else if (args.worker !== undefined) {
            const resolved = await resolver.resolveWorker(args.worker);
            if (resolved.notFound) {
              return McpErrorHandler.handle(new Error(resolved.message || 'Worker not found'));
            }
            if (resolved.ambiguous && resolved.matches) {
              return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolved.matches);
            }
            targetUserId = resolved.entity!.id;
          }

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const stats = await workService.getWorkStatistics({
            userId: targetUserId,
            startDate: start,
            endDate: end,
          });

          return McpErrorHandler.success(stats, 'Retrieved work statistics.');
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },
  ];
}
