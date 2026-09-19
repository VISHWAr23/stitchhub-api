import { z } from 'zod';
import { UsersService } from '../../users/users.service';
import { McpRequestContext } from '../types/mcp-context';
import { AuthContextValidator } from '../common/auth-context';
import { EntityResolver } from '../common/entity-resolver';
import { McpErrorHandler } from '../common/error-handler';
import { AuditLogger } from '../common/audit-logger';
import { IdempotencyManager } from '../common/idempotency';
import { parseDateExpression, parseDateRangeExpression } from '../common/date-parser';
import { Role } from '@prisma/client';

export function registerUsersTools(
  usersService: UsersService,
  resolver: EntityResolver,
) {
  return [
    {
      name: 'list_workers',
      description: 'List all workers and users in StitchHub. Returns user IDs, names, emails, roles, and monthly salaries. Requires OWNER role.',
      inputSchema: z.object({
        role: z.enum(['OWNER', 'WORKER']).optional().describe('Filter by role (OWNER or WORKER)'),
      }),
      execute: async (args: { role?: 'OWNER' | 'WORKER' }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          let users = await usersService.findAll();
          if (args.role) {
            users = users.filter((u) => u.role === args.role);
          }
          return McpErrorHandler.success(users, `Retrieved ${users.length} user(s).`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_worker_details',
      description: 'Get comprehensive details for a worker including monthly salary, payments made this month, remaining balance, and daily work totals. Supports worker name or ID, and natural language month (e.g. "this month", "last month", or "2026-09").',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).describe('Worker ID or worker name/email to look up'),
        month: z.string().optional().describe('Month string like "this month", "last month", or "YYYY-MM" (e.g. "2026-09")'),
      }),
      execute: async (args: { worker: number | string; month?: string }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);
          const resolved = await resolver.resolveWorker(args.worker);
          if (resolved.notFound) {
            return McpErrorHandler.handle(new Error(resolved.message || 'Worker not found'));
          }
          if (resolved.ambiguous && resolved.matches) {
            return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolved.matches);
          }

          const targetWorker = resolved.entity!;
          AuthContextValidator.requireOwnerOrSelf(context.user, targetWorker.id);

          // Normalize month if relative
          let monthParam: string | undefined = args.month;
          if (monthParam) {
            const clean = monthParam.trim().toLowerCase();
            const now = new Date();
            if (clean === 'this month' || clean === 'current month') {
              const y = now.getUTCFullYear();
              const m = String(now.getUTCMonth() + 1).padStart(2, '0');
              monthParam = `${y}-${m}`;
            } else if (clean === 'last month') {
              const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
              const y = prev.getUTCFullYear();
              const m = String(prev.getUTCMonth() + 1).padStart(2, '0');
              monthParam = `${y}-${m}`;
            }
          }

          const details = await usersService.getWorkerDetails(targetWorker.id, monthParam);
          return McpErrorHandler.success(details, `Retrieved details for worker ${targetWorker.name}.`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_user_statistics',
      description: 'Get an overview of user counts and breakdown by role in StitchHub. Requires OWNER role.',
      inputSchema: z.object({}),
      execute: async (_args: {}, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const stats = await usersService.getStatistics();
          return McpErrorHandler.success(stats, 'Retrieved user statistics.');
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'create_worker',
      description: 'Create a new worker or owner account in StitchHub with email, name, password, role, and optional monthly salary. Requires OWNER role.',
      inputSchema: z.object({
        name: z.string().min(1).describe('Full name of the worker'),
        email: z.string().email().describe('Unique email address'),
        password: z.string().min(6).describe('Initial password (min 6 characters)'),
        role: z.enum(['OWNER', 'WORKER']).default('WORKER').describe('Role for the user (default: WORKER)'),
        monthlySalary: z.number().positive().optional().describe('Fixed monthly salary if applicable (e.g. 500.0)'),
        idempotencyKey: z.string().optional().describe('Unique client token to prevent duplicate creation on retry'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          // Check idempotency
          const cached = IdempotencyManager.get(args.idempotencyKey || context.idempotencyKey);
          if (cached) {
            return McpErrorHandler.success(cached, 'Worker created (retrieved from idempotency cache).');
          }

          const created = await usersService.create({
            name: args.name,
            email: args.email,
            password: args.password,
            role: args.role as Role,
            monthlySalary: args.monthlySalary,
          });

          AuditLogger.logWrite(context.user, 'CREATE_WORKER', 'SUCCESS', {
            targetResource: 'User',
            targetId: created.id,
            details: { name: args.name, email: args.email, role: args.role, monthlySalary: args.monthlySalary },
          });

          IdempotencyManager.set(args.idempotencyKey || context.idempotencyKey, created);
          return McpErrorHandler.success(created, `Successfully created worker account for ${args.name}.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'CREATE_WORKER', 'FAILED', {
            details: { name: args.name, email: args.email },
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'update_worker',
      description: 'Update worker details such as name, email, role, or monthly salary. Requires OWNER role, or worker updating their own profile (cannot change role).',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).describe('Worker ID or current name/email to update'),
        name: z.string().optional().describe('New name'),
        email: z.string().email().optional().describe('New email'),
        role: z.enum(['OWNER', 'WORKER']).optional().describe('New role (OWNER only)'),
        monthlySalary: z.number().optional().describe('New monthly salary amount'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireAuth(context.user);
          const resolved = await resolver.resolveWorker(args.worker);
          if (resolved.notFound) {
            return McpErrorHandler.handle(new Error(resolved.message || 'Worker not found'));
          }
          if (resolved.ambiguous && resolved.matches) {
            return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolved.matches);
          }

          const targetWorker = resolved.entity!;
          AuthContextValidator.requireOwnerOrSelf(context.user, targetWorker.id);

          if (args.role && context.user.role !== Role.OWNER) {
            throw new Error('Non-owner users cannot modify their own role.');
          }

          const updated = await usersService.update(targetWorker.id, {
            name: args.name,
            email: args.email,
            role: args.role as Role,
            monthlySalary: args.monthlySalary,
          });

          AuditLogger.logWrite(context.user, 'UPDATE_WORKER', 'SUCCESS', {
            targetResource: 'User',
            targetId: targetWorker.id,
            details: { name: args.name, email: args.email, role: args.role, monthlySalary: args.monthlySalary },
          });

          return McpErrorHandler.success(updated, `Successfully updated profile for ${updated.name}.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'UPDATE_WORKER', 'FAILED', {
            targetId: String(args.worker),
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'delete_worker',
      description: 'Delete a worker account. High-risk destructive operation. Requires explicit confirmation: set "confirm: true" to proceed. Requires OWNER role.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).describe('Worker ID or name to delete'),
        confirm: z.boolean().default(false).describe('Must explicitly be true to confirm deletion'),
      }),
      execute: async (args: { worker: number | string; confirm: boolean }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const resolved = await resolver.resolveWorker(args.worker);
          if (resolved.notFound) {
            return McpErrorHandler.handle(new Error(resolved.message || 'Worker not found'));
          }
          if (resolved.ambiguous && resolved.matches) {
            return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolved.matches);
          }

          const targetWorker = resolved.entity!;

          if (targetWorker.id === context.user.id) {
            throw new Error('You cannot delete your own user account.');
          }

          if (!args.confirm) {
            return McpErrorHandler.confirmationRequired({
              action: 'DELETE_WORKER',
              targetId: targetWorker.id,
              description: `delete worker "${targetWorker.name}" (ID: ${targetWorker.id}, Email: ${targetWorker.email})`,
              impact: 'This will permanently remove the worker profile and cascade to their associated attendance and salary records.',
            });
          }

          const result = await usersService.delete(targetWorker.id);
          AuditLogger.logWrite(context.user, 'DELETE_WORKER', 'SUCCESS', {
            targetResource: 'User',
            targetId: targetWorker.id,
            details: { name: targetWorker.name, email: targetWorker.email },
          });

          return McpErrorHandler.success(result, `Worker "${targetWorker.name}" deleted successfully.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'DELETE_WORKER', 'FAILED', {
            targetId: String(args.worker),
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'record_salary_payment',
      description: 'Record a salary disbursement to a worker. Deducts from their monthly salary balance. Requires OWNER role.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).describe('Worker ID or name/email receiving the payment'),
        amount: z.number().positive().describe('Disbursed amount (e.g. 250.00)'),
        date: z.string().optional().describe('Payment date ("today", "yesterday", or "YYYY-MM-DD", default: today)'),
        note: z.string().optional().describe('Optional note or description for this payment'),
        idempotencyKey: z.string().optional().describe('Unique client token to avoid duplicate payment records'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          const cached = IdempotencyManager.get(args.idempotencyKey || context.idempotencyKey);
          if (cached) {
            return McpErrorHandler.success(cached, 'Salary payment recorded (from idempotency cache).');
          }

          const resolved = await resolver.resolveWorker(args.worker);
          if (resolved.notFound) {
            return McpErrorHandler.handle(new Error(resolved.message || 'Worker not found'));
          }
          if (resolved.ambiguous && resolved.matches) {
            return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolved.matches);
          }

          const targetWorker = resolved.entity!;
          const paymentDate = parseDateExpression(args.date);

          const payment = await usersService.createSalaryPayment(targetWorker.id, {
            amount: args.amount,
            date: paymentDate,
            note: args.note,
          });

          AuditLogger.logWrite(context.user, 'RECORD_SALARY_PAYMENT', 'SUCCESS', {
            targetResource: 'SalaryPayment',
            targetId: payment.id,
            details: { workerId: targetWorker.id, workerName: targetWorker.name, amount: args.amount, date: paymentDate },
          });

          IdempotencyManager.set(args.idempotencyKey || context.idempotencyKey, payment);
          return McpErrorHandler.success(payment, `Successfully recorded salary payment of $${args.amount} for ${targetWorker.name}.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'RECORD_SALARY_PAYMENT', 'FAILED', {
            targetId: String(args.worker),
            details: { amount: args.amount },
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'list_salary_payments',
      description: 'Get salary payment history for a specific worker with optional date range ("this month", "last month", etc.). Requires OWNER role.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).describe('Worker ID or name/email'),
        dateRange: z.string().optional().describe('Date range expression like "this month", "last month", "this year"'),
        startDate: z.string().optional().describe('Explicit start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('Explicit end date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const resolved = await resolver.resolveWorker(args.worker);
          if (resolved.notFound) {
            return McpErrorHandler.handle(new Error(resolved.message || 'Worker not found'));
          }
          if (resolved.ambiguous && resolved.matches) {
            return McpErrorHandler.ambiguousMatches('worker', String(args.worker), resolved.matches);
          }

          const targetWorker = resolved.entity!;
          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const payments = await usersService.getSalaryPayments(targetWorker.id, start, end);
          return McpErrorHandler.success(payments, `Retrieved ${payments.length} salary payment(s) for ${targetWorker.name}.`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'delete_salary_payment',
      description: 'Delete a salary payment entry. High-risk destructive operation. Requires explicit confirmation: set "confirm: true" to proceed. Requires OWNER role.',
      inputSchema: z.object({
        paymentId: z.number().describe('ID of the salary payment to delete'),
        confirm: z.boolean().default(false).describe('Must explicitly be true to confirm deletion'),
      }),
      execute: async (args: { paymentId: number; confirm: boolean }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          if (!args.confirm) {
            return McpErrorHandler.confirmationRequired({
              action: 'DELETE_SALARY_PAYMENT',
              targetId: args.paymentId,
              description: `delete salary payment #${args.paymentId}`,
              impact: 'This payment amount will be restored to the worker balance.',
            });
          }

          const result = await usersService.deleteSalaryPayment(args.paymentId);
          AuditLogger.logWrite(context.user, 'DELETE_SALARY_PAYMENT', 'SUCCESS', {
            targetResource: 'SalaryPayment',
            targetId: args.paymentId,
          });

          return McpErrorHandler.success(result, `Salary payment #${args.paymentId} deleted successfully.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'DELETE_SALARY_PAYMENT', 'FAILED', {
            targetId: args.paymentId,
          });
          return McpErrorHandler.handle(error);
        }
      },
    },
  ];
}
