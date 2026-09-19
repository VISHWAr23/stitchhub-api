import { Role } from '@prisma/client';

export interface AuthenticatedUser {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export interface McpRequestContext {
  user: AuthenticatedUser;
  idempotencyKey?: string;
  source?: 'stdio' | 'http' | 'sse';
  ipAddress?: string;
  userAgent?: string;
}

export interface McpToolResult<T = any> {
  success: boolean;
  message?: string;
  data?: T;
  needsConfirmation?: boolean;
  confirmationDetails?: {
    action: string;
    targetId: number | string;
    description: string;
    impact: string;
  };
  ambiguousMatches?: {
    entityType: string;
    matches: Array<{ id: number; name: string; details?: string }>;
  };
}
