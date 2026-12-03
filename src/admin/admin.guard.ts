import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { AdminAuthService } from "./admin-auth.service";
import type { AdminRequest } from "./admin.interface";

/** Lets a request through only with a live admin session cookie. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly auth: AdminAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const admin = await this.auth.authenticate(req);
    if (!admin) throw new UnauthorizedException("Sign in to continue.");
    req.admin = admin;
    return true;
  }
}
