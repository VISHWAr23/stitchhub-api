import { HttpException } from '@nestjs/common';

export interface SanitizedMcpError {
  isError: true;
  code: string;
  message: string;
  details?: any;
}

export class McpErrorHandler {
  /**
   * Format any error into a safe, clean, AI-friendly message without leaking
   * internal secrets, stack traces, or raw SQL queries.
   */
  static handle(error: any): { content: Array<{ type: 'text'; text: string }>; isError: true } {
    let message = 'An unexpected error occurred while processing the request.';
    let code = 'INTERNAL_ERROR';

    if (error instanceof HttpException) {
      const response = error.getResponse();
      code = error.name || 'HTTP_EXCEPTION';
      if (typeof response === 'string') {
        message = response;
      } else if (typeof response === 'object' && response !== null) {
        const respObj = response as any;
        if (Array.isArray(respObj.message)) {
          message = respObj.message.join(', ');
        } else if (respObj.message) {
          message = String(respObj.message);
        }
      }
    } else if (error instanceof Error) {
      const errStr = error.message;
      // Filter out Prisma errors or raw SQL queries
      if (errStr.includes('prisma') || errStr.includes('database') || errStr.includes('SELECT') || errStr.includes('INSERT')) {
        message = 'A database operation failed. Please verify your input parameters.';
        code = 'DATABASE_ERROR';
      } else {
        message = errStr;
        code = error.name || 'OPERATION_ERROR';
      }
    } else if (typeof error === 'string') {
      message = error;
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              success: false,
              error: {
                code,
                message,
              },
            },
            null,
            2,
          ),
        },
      ],
      isError: true,
    };
  }

  /**
   * Format a successful response with structured JSON
   */
  static success(data: any, message?: string): { content: Array<{ type: 'text'; text: string }> } {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              success: true,
              ...(message ? { message } : {}),
              data,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  /**
   * Format confirmation required response for destructive operations
   */
  static confirmationRequired(details: {
    action: string;
    targetId: number | string;
    description: string;
    impact: string;
  }): { content: Array<{ type: 'text'; text: string }> } {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              success: false,
              needsConfirmation: true,
              message: `Confirmation required: Are you sure you want to ${details.description}? Re-run this tool with "confirm: true" to proceed.`,
              confirmationDetails: details,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  /**
   * Format ambiguous matches response
   */
  static ambiguousMatches(
    entityType: string,
    query: string,
    matches: Array<{ id: number; name: string; details?: string }>,
  ): { content: Array<{ type: 'text'; text: string }> } {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              success: false,
              ambiguous: true,
              message: `Found ${matches.length} matching ${entityType}s for "${query}". Please clarify which one you mean by specifying its ID.`,
              matches,
            },
            null,
            2,
          ),
        },
      ],
    };
  }
}
