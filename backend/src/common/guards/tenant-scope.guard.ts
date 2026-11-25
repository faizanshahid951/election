import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';

@Injectable()
export class TenantScopeGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('User context missing.');
    }

    // Super Admin has global platform-level access
    if (user.role === UserRole.SUPER_ADMIN) {
      return true;
    }

    // All other operational roles must belong to an active organization
    if (!user.organizationId) {
      throw new ForbiddenException('Operational access requires valid political party affiliation.');
    }

    // If request contains target organizationId (in params or body), strictly verify match
    const targetOrgId =
      request.params?.organizationId || request.body?.organizationId || request.query?.organizationId;
    if (targetOrgId && targetOrgId !== user.organizationId) {
      throw new ForbiddenException("Cross-tenant access forbidden. You cannot access another organization's records.");
    }

    return true;
  }
}
