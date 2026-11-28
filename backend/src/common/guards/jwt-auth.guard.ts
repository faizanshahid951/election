import { ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

const SETUP_ALLOWED = ['/auth/change-password', '/auth/logout', '/auth/me'];

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  async canActivate(context: ExecutionContext) {
    const allowed = await super.canActivate(context);
    if (!allowed) return false;
    const request = context.switchToHttp().getRequest();
    if (request.user?.setupOnly) {
      const path = String(request.path || request.url || '').split('?')[0];
      if (!SETUP_ALLOWED.includes(path)) {
        throw new ForbiddenException('Replace the temporary password before using operational APIs.');
      }
    }
    return true;
  }
}
