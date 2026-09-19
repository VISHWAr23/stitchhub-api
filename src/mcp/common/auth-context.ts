import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthenticatedUser } from '../types/mcp-context';

export class AuthContextValidator {
  /**
   * Ensure user is authenticated.
   */
  static requireAuth(user?: AuthenticatedUser): AuthenticatedUser {
    if (!user) {
      throw new UnauthorizedException('Authentication required to execute this tool.');
    }
    return user;
  }

  /**
   * Enforce OWNER role.
   */
  static requireOwner(user?: AuthenticatedUser): AuthenticatedUser {
    const authUser = this.requireAuth(user);
    if (authUser.role !== Role.OWNER) {
      throw new ForbiddenException(`Permission denied: This operation requires OWNER privileges. Your role is ${authUser.role}.`);
    }
    return authUser;
  }

  /**
   * Check if user is OWNER or accessing their own resource.
   */
  static requireOwnerOrSelf(user: AuthenticatedUser | undefined, targetUserId: number): AuthenticatedUser {
    const authUser = this.requireAuth(user);
    if (authUser.role !== Role.OWNER && authUser.id !== targetUserId) {
      throw new ForbiddenException('Permission denied: You can only access your own records.');
    }
    return authUser;
  }
}
