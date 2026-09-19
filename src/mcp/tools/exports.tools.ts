import { z } from 'zod';
import { ExportsService } from '../../exports/exports.service';
import { McpRequestContext } from '../types/mcp-context';
import { AuthContextValidator } from '../common/auth-context';
import { EntityResolver } from '../common/entity-resolver';
import { McpErrorHandler } from '../common/error-handler';
import { AuditLogger } from '../common/audit-logger';
import { IdempotencyManager } from '../common/idempotency';
import { parseDateExpression, parseDateRangeExpression } from '../common/date-parser';

export function registerExportsTools(
  exportsService: ExportsService,
  resolver: EntityResolver,
) {
  return [
    {
      name: 'list_companies',
      description: 'Get all buyer companies and client brands in StitchHub with their export shipment counts. Requires OWNER role.',
      inputSchema: z.object({}),
      execute: async (_args: {}, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const companies = await exportsService.getCompanies();
          return McpErrorHandler.success(companies, `Retrieved ${companies.length} company/client record(s).`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'create_company',
      description: 'Register a new buyer company / client brand in StitchHub. Requires OWNER role.',
      inputSchema: z.object({
        name: z.string().min(1).describe('Company / brand name (e.g. "Zara", "H&M", "Global Garments")'),
      }),
      execute: async (args: { name: string }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const created = await exportsService.createCompany({ name: args.name.trim() });
          AuditLogger.logWrite(context.user, 'CREATE_COMPANY', 'SUCCESS', {
            targetResource: 'Company',
            targetId: created.id,
            details: { name: created.name },
          });
          return McpErrorHandler.success(created, `Successfully created company "${created.name}".`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'update_company',
      description: 'Update or rename a buyer company. Requires OWNER role.',
      inputSchema: z.object({
        company: z.union([z.number(), z.string()]).describe('Company ID or existing name'),
        newName: z.string().min(1).describe('New company name'),
      }),
      execute: async (args: { company: number | string; newName: string }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const resolved = await resolver.resolveCompany(args.company);
          if (resolved.notFound) {
            return McpErrorHandler.handle(new Error(resolved.message || 'Company not found'));
          }
          if (resolved.ambiguous && resolved.matches) {
            return McpErrorHandler.ambiguousMatches('company', String(args.company), resolved.matches);
          }
          const target = resolved.entity!;

          const updated = await exportsService.updateCompany(target.id, { name: args.newName.trim() });
          AuditLogger.logWrite(context.user, 'UPDATE_COMPANY', 'SUCCESS', {
            targetResource: 'Company',
            targetId: target.id,
            details: { oldName: target.name, newName: updated.name },
          });

          return McpErrorHandler.success(updated, `Company #${target.id} renamed to "${updated.name}".`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'delete_company',
      description: 'Delete a buyer company. Can only be deleted if there are no linked export shipments. High-risk destructive operation. Requires explicit confirmation: set "confirm: true" to proceed. Requires OWNER role.',
      inputSchema: z.object({
        company: z.union([z.number(), z.string()]).describe('Company ID or name to delete'),
        confirm: z.boolean().default(false).describe('Must explicitly be true to confirm deletion'),
      }),
      execute: async (args: { company: number | string; confirm: boolean }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const resolved = await resolver.resolveCompany(args.company);
          if (resolved.notFound) {
            return McpErrorHandler.handle(new Error(resolved.message || 'Company not found'));
          }
          if (resolved.ambiguous && resolved.matches) {
            return McpErrorHandler.ambiguousMatches('company', String(args.company), resolved.matches);
          }
          const target = resolved.entity!;

          if (!args.confirm) {
            return McpErrorHandler.confirmationRequired({
              action: 'DELETE_COMPANY',
              targetId: target.id,
              description: `delete company "${target.name}" (ID: ${target.id})`,
              impact: 'The company record will be permanently deleted. Fails if shipments are attached.',
            });
          }

          const result = await exportsService.deleteCompany(target.id);
          AuditLogger.logWrite(context.user, 'DELETE_COMPANY', 'SUCCESS', {
            targetResource: 'Company',
            targetId: target.id,
            details: { name: target.name },
          });

          return McpErrorHandler.success(result, `Company "${target.name}" deleted successfully.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'DELETE_COMPANY', 'FAILED', {
            targetId: String(args.company),
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'record_export',
      description: 'Log an export shipment of finished garments to a buyer company. Automatically creates the company or description if they do not already exist. Requires OWNER role.',
      inputSchema: z.object({
        company: z.union([z.number(), z.string()]).describe('Company ID or company name (e.g. "Zara")'),
        description: z.union([z.number(), z.string()]).describe('Garment description ID or text (e.g. "Cotton Shirts")'),
        quantity: z.number().int().positive().describe('Quantity of units exported'),
        pricePerUnit: z.number().positive().describe('Export sale price per unit'),
        date: z.string().optional().describe('Shipment date ("today", "yesterday", or "YYYY-MM-DD", default: today)'),
        paymentReceived: z.boolean().default(false).describe('Whether payment has been collected for this shipment'),
        updateDescriptionPrice: z.boolean().default(false).describe('Whether to update default catalog unit price'),
        idempotencyKey: z.string().optional().describe('Unique client token to prevent duplicate shipments'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          const cached = IdempotencyManager.get(args.idempotencyKey || context.idempotencyKey);
          if (cached) {
            return McpErrorHandler.success(cached, 'Export shipment recorded (from idempotency cache).');
          }

          // Company resolution
          let companyName: string;
          if (typeof args.company === 'number' || !isNaN(Number(args.company))) {
            const resolved = await resolver.resolveCompany(args.company);
            if (resolved.entity) {
              companyName = resolved.entity.name;
            } else {
              companyName = String(args.company);
            }
          } else {
            companyName = String(args.company).trim();
          }

          // Description resolution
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

          const exportDate = parseDateExpression(args.date);

          const created = await exportsService.createExport({
            companyName,
            description: descriptionText,
            descriptionId,
            quantity: args.quantity,
            pricePerUnit: args.pricePerUnit,
            date: exportDate,
            paymentReceived: args.paymentReceived,
            updateDescriptionPrice: args.updateDescriptionPrice,
          });

          AuditLogger.logWrite(context.user, 'RECORD_EXPORT', 'SUCCESS', {
            targetResource: 'Export',
            targetId: created.id,
            details: {
              company: companyName,
              quantity: args.quantity,
              totalAmount: created.totalAmount,
              paymentReceived: args.paymentReceived,
              date: exportDate,
            },
          });

          IdempotencyManager.set(args.idempotencyKey || context.idempotencyKey, created);
          return McpErrorHandler.success(
            created,
            `Successfully recorded export of ${args.quantity} units ($${created.totalAmount}) to ${companyName} on ${exportDate}.`,
          );
        } catch (error) {
          AuditLogger.logWrite(context.user, 'RECORD_EXPORT', 'FAILED', {
            details: { company: args.company, quantity: args.quantity },
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'list_exports',
      description: 'Query export shipments with filters: company, natural date range ("this month", "last month", "this year"), and payment status. Requires OWNER role.',
      inputSchema: z.object({
        company: z.union([z.number(), z.string()]).optional().describe('Filter by company ID or name'),
        paymentReceived: z.boolean().optional().describe('Filter by payment received status (true = paid, false = pending)'),
        dateRange: z.string().optional().describe('Natural date range like "this month", "last month", "this year"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          let companyName: string | undefined;
          if (args.company !== undefined) {
            const resolved = await resolver.resolveCompany(args.company);
            if (resolved.notFound) {
              return McpErrorHandler.handle(new Error(resolved.message || 'Company not found'));
            }
            if (resolved.ambiguous && resolved.matches) {
              return McpErrorHandler.ambiguousMatches('company', String(args.company), resolved.matches);
            }
            companyName = resolved.entity!.name;
          }

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const records = await exportsService.getAllExports({
            companyName,
            startDate: start,
            endDate: end,
          });

          return McpErrorHandler.success(records, `Retrieved ${records.length} export record(s).`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_export_by_id',
      description: 'Get full details of a single export record by ID. Requires OWNER role.',
      inputSchema: z.object({
        id: z.number().describe('ID of the export shipment'),
      }),
      execute: async (args: { id: number }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const exp = await exportsService.getExportById(args.id);
          return McpErrorHandler.success(exp, `Retrieved export #${args.id}.`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'update_export',
      description: 'Update export shipment fields: quantity, price, company, paymentReceived status. Recalculates total revenue. Requires OWNER role.',
      inputSchema: z.object({
        id: z.number().describe('ID of export shipment to update'),
        quantity: z.number().int().positive().optional().describe('Updated quantity'),
        pricePerUnit: z.number().positive().optional().describe('Updated price per unit'),
        paymentReceived: z.boolean().optional().describe('Update payment status'),
        date: z.string().optional().describe('Updated date (YYYY-MM-DD or "today")'),
        companyName: z.string().optional().describe('Updated company name'),
        descriptionId: z.number().optional().describe('Updated description ID'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          const updateData: any = {};
          if (args.quantity !== undefined) updateData.quantity = args.quantity;
          if (args.pricePerUnit !== undefined) updateData.pricePerUnit = args.pricePerUnit;
          if (args.paymentReceived !== undefined) updateData.paymentReceived = args.paymentReceived;
          if (args.date !== undefined) updateData.date = parseDateExpression(args.date);
          if (args.companyName !== undefined) updateData.companyName = args.companyName;
          if (args.descriptionId !== undefined) updateData.descriptionId = args.descriptionId;

          const updated = await exportsService.updateExport(args.id, updateData);

          AuditLogger.logWrite(context.user, 'UPDATE_EXPORT', 'SUCCESS', {
            targetResource: 'Export',
            targetId: args.id,
            details: updateData,
          });

          return McpErrorHandler.success(updated, `Export #${args.id} updated successfully.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'UPDATE_EXPORT', 'FAILED', {
            targetId: args.id,
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'delete_export',
      description: 'Delete an export record. High-risk destructive operation. Requires explicit confirmation: set "confirm: true" to proceed. Requires OWNER role.',
      inputSchema: z.object({
        id: z.number().describe('ID of the export record to delete'),
        confirm: z.boolean().default(false).describe('Must explicitly be true to confirm deletion'),
      }),
      execute: async (args: { id: number; confirm: boolean }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          if (!args.confirm) {
            return McpErrorHandler.confirmationRequired({
              action: 'DELETE_EXPORT',
              targetId: args.id,
              description: `delete export record #${args.id}`,
              impact: 'This shipment record and its associated revenue metrics will be permanently deleted.',
            });
          }

          const result = await exportsService.deleteExport(args.id);
          AuditLogger.logWrite(context.user, 'DELETE_EXPORT', 'SUCCESS', {
            targetResource: 'Export',
            targetId: args.id,
          });

          return McpErrorHandler.success(result, `Export record #${args.id} deleted successfully.`);
        } catch (error) {
          AuditLogger.logWrite(context.user, 'DELETE_EXPORT', 'FAILED', {
            targetId: args.id,
          });
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_export_statistics',
      description: 'Get aggregated export metrics: total quantity exported, total revenue, received payments, and pending revenue. Supports date range and company filters. Requires OWNER role.',
      inputSchema: z.object({
        company: z.union([z.number(), z.string()]).optional().describe('Filter by company ID or name'),
        dateRange: z.string().optional().describe('Date range like "this month", "last month", "this year"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
      }),
      execute: async (args: any, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);

          let companyName: string | undefined;
          if (args.company !== undefined) {
            const resolved = await resolver.resolveCompany(args.company);
            if (resolved.notFound) {
              return McpErrorHandler.handle(new Error(resolved.message || 'Company not found'));
            }
            if (resolved.ambiguous && resolved.matches) {
              return McpErrorHandler.ambiguousMatches('company', String(args.company), resolved.matches);
            }
            companyName = resolved.entity!.name;
          }

          let start = args.startDate;
          let end = args.endDate;
          if (args.dateRange) {
            const range = parseDateRangeExpression(args.dateRange);
            start = range.startDate;
            end = range.endDate;
          }

          const stats = await exportsService.getStatistics({
            companyName,
            startDate: start,
            endDate: end,
          });

          return McpErrorHandler.success(stats, 'Retrieved export statistics.');
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },
  ];
}
