import { z } from 'zod';
import { AttendanceService } from '../../attendance/attendance.service';
import { McpRequestContext } from '../types/mcp-context';
import { AuthContextValidator } from '../common/auth-context';
import { EntityResolver } from '../common/entity-resolver';
import { McpErrorHandler } from '../common/error-handler';
import { AuditLogger } from '../common/audit-logger';
import { parseDateExpression, parseDateRangeExpression } from '../common/date-parser';
import { Role } from '@prisma/client';
import { AttendanceStatus } from '../../attendance/dto/attendance.dto';

export function registerAttendanceTools(
  attendanceService: AttendanceService,
  resolver: EntityResolver,
) {
  return [
    {
      name: 'get_daily_attendance',
      description: 'Get full factory attendance status and summary (total, present, absent, half-day, leave) for a specific date ("today", "yesterday", "YYYY-MM-DD"). Requires OWNER role.',
      inputSchema: z.object({
        date: z.string().optional().describe('Date to check attendance for ("today", "yesterday", or "YYYY-MM-DD", default: today)'),
      }),
      execute: async (args: { date?: string }, context: McpRequestContext) => {
        try {
          AuthContextValidator.requireOwner(context.user);
          const targetDate = parseDateExpression(args.date);
          const attendance = await attendanceService.getAttendanceByDate(targetDate);
          return McpErrorHandler.success(
            attendance,
            `Attendance for ${targetDate}: ${attendance.summary.present} present, ${attendance.summary.absent} absent, ${attendance.summary.halfDay} half-day, ${attendance.summary.leave} on leave.`,
          );
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_attendance_records',
      description: 'Query individual attendance records across a date range. Workers can view their own; owners can filter by worker or query all.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).optional().describe('Worker ID or name (OWNER only; workers automatically filter to self)'),
        dateRange: z.string().optional().describe('Date range expression like "this week", "last week", "this month", "last month"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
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
          } else {
            const range = parseDateRangeExpression('this month');
            if (!start) start = range.startDate;
            if (!end) end = range.endDate;
          }

          const records = await attendanceService.getAttendanceRange(start!, end!, targetUserId);
          return McpErrorHandler.success(records, `Retrieved ${records.length} attendance record(s) from ${start} to ${end}.`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_attendance_summary',
      description: 'Get statistical attendance rates (attendance rate %, total days, present days, absent days, half-days, leave days) and per-worker breakdown over a period.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).optional().describe('Worker ID or name (workers automatically filtered to self)'),
        dateRange: z.string().optional().describe('Date range like "this month", "last month", "this week"'),
        startDate: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        endDate: z.string().optional().describe('End date (YYYY-MM-DD)'),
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
          } else {
            const range = parseDateRangeExpression('this month');
            if (!start) start = range.startDate;
            if (!end) end = range.endDate;
          }

          const summary = await attendanceService.getAttendanceSummary(start!, end!, targetUserId);
          return McpErrorHandler.success(
            summary,
            `Attendance summary for ${start} to ${end}: Attendance Rate ${summary.summary.attendanceRate}%.`,
          );
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'get_all_attendance_report',
      description: 'Get a full factory attendance matrix report for all workers across a date range. Requires OWNER role.',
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
          } else {
            const range = parseDateRangeExpression('this month');
            if (!start) start = range.startDate;
            if (!end) end = range.endDate;
          }

          const report = await attendanceService.getAllAttendanceReport(start!, end!);
          return McpErrorHandler.success(report, `Full attendance report generated for ${start} to ${end}.`);
        } catch (error) {
          return McpErrorHandler.handle(error);
        }
      },
    },

    {
      name: 'record_manual_attendance',
      description: 'Manually mark or update attendance status (PRESENT, ABSENT, HALF_DAY, LEAVE) for a worker on a date. Supports worker name or ID, and natural dates. Requires OWNER role.',
      inputSchema: z.object({
        worker: z.union([z.number(), z.string()]).describe('Worker ID or name/email'),
        status: z.enum(['PRESENT', 'ABSENT', 'HALF_DAY', 'LEAVE']).describe('Attendance status to assign'),
        date: z.string().optional().describe('Date ("today", "yesterday", or "YYYY-MM-DD", default: today)'),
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
          const worker = resolved.entity!;
          const targetDate = parseDateExpression(args.date);

          // Check if attendance exists
          const existing = await attendanceService.getAttendanceForUser(worker.id, targetDate);

          let result;
          if (existing) {
            result = await attendanceService.updateAttendanceStatus(targetDate, {
              userId: worker.id,
              status: args.status as AttendanceStatus,
            });
          } else {
            result = await attendanceService.createAttendance({
              userId: worker.id,
              date: targetDate,
              status: args.status as AttendanceStatus,
            });
          }

          AuditLogger.logWrite(context.user, 'RECORD_ATTENDANCE', 'SUCCESS', {
            targetResource: 'Attendance',
            details: { workerId: worker.id, workerName: worker.name, status: args.status, date: targetDate },
          });

          return McpErrorHandler.success(
            result,
            `Successfully marked ${worker.name} as ${args.status} for ${targetDate}.`,
          );
        } catch (error) {
          AuditLogger.logWrite(context.user, 'RECORD_ATTENDANCE', 'FAILED', {
            details: { worker: args.worker, status: args.status },
          });
          return McpErrorHandler.handle(error);
        }
      },
    },
  ];
}
