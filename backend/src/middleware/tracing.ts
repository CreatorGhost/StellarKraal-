/**
 * HTTP tracing middleware (issue #1699).
 *
 * Starts a SERVER span per request, propagates the trace context through the
 * rest of the middleware chain (so DB and RPC spans become children), and
 * records the response status code when the response finishes.
 */
import { NextFunction, Request, Response } from 'express';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { getTracer, runInSpanContext } from '../utils/tracing';

export function tracingMiddleware(req: Request, res: Response, next: NextFunction): void {
  const span = getTracer().startSpan(`${req.method} ${req.path}`, {
    kind: SpanKind.SERVER,
    attributes: {
      'http.request.method': req.method,
      'http.route': req.path,
      'url.path': req.originalUrl,
      'server.address': req.hostname,
    },
  });

  let ended = false;
  const endSpan = (status?: { code: SpanStatusCode; message?: string }) => {
    if (ended) return;
    ended = true;
    span.setAttribute('http.response.status_code', res.statusCode);
    if (status) span.setStatus(status);
    else if (res.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
    span.end();
  };

  res.on('finish', () => endSpan());
  res.on('close', () => {
    if (!res.writableEnded) {
      endSpan({ code: SpanStatusCode.ERROR, message: 'client closed connection' });
    }
  });

  runInSpanContext(span, () => next());
}
