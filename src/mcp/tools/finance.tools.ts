import { z } from 'zod';
import { FinanceService } from '../../finance/finance.service';
import { McpRequestContext } from '../types/mcp-context';
import { AuthContextValidator } from '../common/auth-context';
import { McpErrorHandler } from '../common/error-handler';
import { AuditLogger } from '../common/audit-logger';
import { IdempotencyManager } from '../common/idempotency';
import { parseDateExpression, parseDateRangeExpression } from '../common/date-parser';
import { ExpenseType } from '@prisma/client';

export function registerFinanceTools(financeService: FinanceService) {
  return [
    {
      name: 'record_expense',
      description: 'Record an expense or income entry. Supports COMPANY (business operating expense), HOME (personal expense), or HOME_INCOME (personal income).',
      inputSchema: z.object({
        type: z.enum(['COMPANY', 'HOME', 'HOME_INCOME']).describe('Type of financial entry'),
        category: z.string().min(1).describe('Expense/Income category, e.g. "Thread & Needles", "Electricity", "Rent", "Groceries", "Salary"'),
        amount: z.number().positive().describe('Expense or income amount'),
        date: z.string().optional().describe('Date of entry ("today", "yesterday", or "YYYY-MM-DD", default: today)'),
        note: z.string().optional().describe('Optional descriptive note'),
        idempotencyKey: z.string().optional().describe('Unique client token to avoid duplicate records'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);

          const cached = IdempotencyManager.get(args.idempotencyKey || context.idempotencyKey);
          if (cached) {
            return McpErrorHandler.success(cached, 'Expense recorded (from idempotency cache).');
          }

          const entryDate = parseDateExpression(args.date);

          const created = await financeService.create({
            type: args.type as ExpenseType,
            category: args.category.trim(),
            amount: args.amount,
            date: entryDate,
            note: args.note,
          });

          AuditLogger.logWrite(context.user, 'RECORD_EXPENSE', 'SUCCESS', {
            targetResource: 'Expense',
            targetId: created.id,
            details: { type: args.type, category: args.category, amount: args.amount, date: entryDate },
          });

          IdempotencyManager.set(args.idempotencyKey || context.idempotencyKey, created);
          return McpErrorHandler.success(
            created,
            `Successfully recorded ${args.type} entry of $${args.amount} under "${args.category}" on ${entryDate}.`,
          );
        } catch (error) {
          AuditLogger.logWrite(context.user, 'RECORD_EXPENSE', 'FAILED', {
            details: { type: args.type, category: args.category, amount: args.amount },
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'list_expenses',
      description: 'Query expenses and income entries with filters: type (COMPANY, HOME, HOME_INCOME), category keyword, and natural date range ("this month", "last month", "this year").',
      inputSchema: z.object({
        type: z.enum(['COMPANY', 'HOME', 'HOME_INCOME']).optional().describe('Filter by expense type'),
        category: z.string().optional().describe('Filter by category keyword'),
        dateRange: z.string().optional().describe('Natural date range like "this month", "last month", "this year"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const expenses = await financeService.findAll(
            {
              type: args.type as ExpenseType,
              category: args.category,
              startDate: start,
              endDate: end,
            },
            args.type as ExpenseType,
          );

          return McpErrorHandler.success(expenses, `Retrieved ${expenses.length} financial record(s).`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_expense_by_id',
      description: 'Get full details of a specific expense or income entry by ID.',
      inputSchema: z.object({
        id: z.number().describe('ID of the expense entry'),
      }),
      execute: async (args: { id: number }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);
          const expense = await financeService.findById(args.id);
          return McpErrorHandler.success(expense, `Retrieved expense #${args.id}.`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'update_expense',
      description: 'Update an existing expense or income entry: amount, category, type, date, or note.',
      inputSchema: z.object({
        id: z.number().describe('ID of the expense entry to update'),
        amount: z.number().positive().optional().describe('Updated amount'),
        category: z.string().optional().describe('Updated category'),
        type: z.enum(['COMPANY', 'HOME', 'HOME_INCOME']).optional().describe('Updated type'),
        date: z.string().optional().describe('Updated date (YYYY-MM-DD or "today")'),
        note: z.string().optional().describe('Updated note'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);

          const updateData: any = {};
          if (args.amount !== undefined) updateData.amount = args.amount;
          if (args.category !== undefined) updateData.category = args.category;
          if (args.type !== undefined) updateData.type = args.type as ExpenseType;
          if (args.date !== undefined) updateData.date = parseDateExpression(args.date);
          if (args.note !== undefined) updateData.note = args.note;

          const updated = await financeService.update(args.id, updateData);

          AuditLogger.logWrite(context.user, 'UPDATE_EXPENSE', 'SUCCESS', {
            targetResource: 'Expense',
            targetId: args.id,
            details: updateData,
          });

          return McpErrorHandler.success(updated, `Successfully updated expense #${args.id}.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'UPDATE_EXPENSE', 'FAILED', {
            targetId: args.id,
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'delete_expense',
      description: 'Delete an expense or income entry. High-risk destructive operation. Requires explicit confirmation: set "confirm: true" to proceed.',
      inputSchema: z.object({
        id: z.number().describe('ID of the expense entry to delete'),
        confirm: z.boolean().default(false).describe('Must explicitly be true to confirm deletion'),
      }),
      execute: async (args: { id: number; confirm: boolean }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);

          if (!args.confirm) {
            return McpErrorHandler.confirmationRequired({
              action: 'DELETE_EXPENSE',
              targetId: args.id,
              description: `delete expense entry #${args.id}`,
              impact: 'This expense entry will be permanently removed from financial ledgers.',
            });
          }

          const result = await financeService.delete(args.id);
          AuditLogger.logWrite(context.user, 'DELETE_EXPENSE', 'SUCCESS', {
            targetResource: 'Expense',
            targetId: args.id,
          });

          return McpErrorHandler.success(result, `Expense #${args.id} deleted successfully.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'DELETE_EXPENSE', 'FAILED', {
            targetId: args.id,
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_expense_statistics',
      description: 'Get total amounts and breakdown by category for expenses and income. Supports filtering by type and date range.',
      inputSchema: z.object({
        type: z.enum(['COMPANY', 'HOME', 'HOME_INCOME']).optional().describe('Expense type to calculate statistics for'),
        dateRange: z.string().optional().describe('Date range like "this month", "last month", "this year"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const stats = await financeService.getStatistics(
            {
              type: args.type as ExpenseType,
              startDate: start,
              endDate: end,
            },
            args.type as ExpenseType,
          );

          return McpErrorHandler.success(stats, 'Retrieved expense statistics.');
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'list_expense_categories',
      description: 'Get all unique expense categories currently recorded in StitchHub. Useful for autocomplete and categorization.',
      inputSchema: z.object({
        type: z.enum(['COMPANY', 'HOME', 'HOME_INCOME']).optional().describe('Optional type filter'),
      }),
      execute: async (args: { type?: 'COMPANY' | 'HOME' | 'HOME_INCOME' }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);
          const categories = await financeService.getCategories(args.type as ExpenseType);
          return McpErrorHandler.success(categories, `Retrieved ${categories.length} category name(s).`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },
  ];
}
