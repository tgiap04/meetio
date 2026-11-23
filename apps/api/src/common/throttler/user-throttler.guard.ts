import { Injectable, SetMetadata, type ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

const THROTTLE_BUCKET = 'meetio:throttle-bucket';

/**
 * Handlers with the same bucket share one counter. Without it every handler counts on its own, so a
 * second route to the same costly action (the streaming Q&A endpoints) would double the allowance.
 */
export const ThrottleBucket = (bucket: string) => SetMetadata(THROTTLE_BUCKET, bucket);

/**
 * Counts requests per authenticated user rather than per IP — api-spec §10
 * states `/search` and Q&A limits "per user", and many users can share one
 * office NAT address. The global JwtAuthGuard runs first, so `req.user` is set.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user as { userId?: string } | undefined;
    return user?.userId ? `user:${user.userId}` : `ip:${String(req.ip)}`;
  }

  protected override generateKey(context: ExecutionContext, suffix: string, name: string): string {
    const bucket = this.reflector.get<string | undefined>(THROTTLE_BUCKET, context.getHandler());
    return bucket ? `bucket:${bucket}:${name}:${suffix}` : super.generateKey(context, suffix, name);
  }
}
