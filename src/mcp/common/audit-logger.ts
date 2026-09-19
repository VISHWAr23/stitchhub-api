import { Logger } from '@nestjs/common';
import { AuthenticatedUser } from '../types/mcp-context';

export interface AuditLogEntry {
  timestamp: string;
  user: {
    id: number;
    email: string;
    role: string;
  };
  action: string;
  targetResource?: string;
  targetId?: number | string;
  status: 'SUCCESS' | 'FAILED' | 'REJECTED';
  details?: Record<string, any>;
  ipAddress?: string;
}

export class AuditLogger {
  private static readonly logger = new Logger('McpAudit');

  static logWrite(
    user: AuthenticatedUser,
    action: string,
    status: 'SUCCESS' | 'FAILED' | 'REJECTED',
    options?: {
      targetResource?: string;
      targetId?: number | string;
      details?: Record<string, any>;
      ipAddress?: string;
    },
  ) {
    // Sanitize details: strip password, tokens, etc.
    const sanitizedDetails: Record<string, any> = {};
    if (options?.details) {
      for (const [key, value] of Object.entries(options.details)) {
        if (
          key.toLowerCase().includes('password') ||
          key.toLowerCase().includes('token') ||
          key.toLowerCase().includes('secret') ||
          key.toLowerCase().includes('auth')
        ) {
          sanitizedDetails[key] = '[REDACTED]';
        } else {
          sanitizedDetails[key] = value;
        }
      }
    }

    const entry: AuditLogEntry = {
      timestamp: new Date().toISOString(),
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
      action,
      targetResource: options?.targetResource,
      targetId: options?.targetId,
      status,
      details: sanitizedDetails,
      ipAddress: options?.ipAddress,
    };

    if (status === 'SUCCESS') {
      this.logger.log(`[AUDIT] Action: ${action} by User: ${user.email} (${user.role}) - Status: SUCCESS`, JSON.stringify(entry));
    } else {
      this.logger.warn(`[AUDIT] Action: ${action} by User: ${user.email} (${user.role}) - Status: ${status}`, JSON.stringify(entry));
    }
  }
}
