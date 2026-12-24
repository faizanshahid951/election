import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Observable, tap } from 'rxjs';

const SENSITIVE = /authorization|cookie|password|token|refresh|secret/i;
const pendingLogs: string[] = [];
let flushScheduled = false;

function flushLogs() {
  flushScheduled = false;
  if (!pendingLogs.length) return;
  const chunk = pendingLogs.splice(0, pendingLogs.length).join('');
  if (!process.stdout.write(chunk)) {
    process.stdout.once('drain', () => {
      if (pendingLogs.length && !flushScheduled) {
        flushScheduled = true;
        setImmediate(flushLogs);
      }
    });
  }
}

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const id = String(req.headers['x-request-id'] || randomUUID());
    req.requestId = id;
    res.setHeader('x-request-id', id);
    const started = Date.now();
    return next.handle().pipe(
      tap({
        next: () => this.write(req, res.statusCode, started, id),
        error: (err) => this.write(req, err?.status || 500, started, id),
      }),
    );
  }

  private write(req: any, status: number, started: number, requestId: string) {
    const headers = Object.fromEntries(
      Object.entries(req.headers || {}).filter(([key]) => !SENSITIVE.test(key)),
    );
    pendingLogs.push(
      JSON.stringify({
        msg: 'http',
        requestId,
        method: req.method,
        path: req.originalUrl || req.url,
        status,
        ms: Date.now() - started,
        userId: req.user?.id || null,
        headers: undefined,
      }) + '\n',
    );
    void headers;
    if (!flushScheduled) {
      flushScheduled = true;
      setImmediate(flushLogs);
    }
  }
}
