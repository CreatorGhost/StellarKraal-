/**
 * OpenTelemetry tracing bootstrap (issue #1699).
 *
 * The SDK is only initialised when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, so
 * local development and tests run without a collector. When disabled, the
 * helpers below fall back to the no-op tracer from `@opentelemetry/api`.
 */
import { context, Span, SpanStatusCode, trace, Tracer } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { Resource } from '@opentelemetry/resources';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { config } from '../config';
import logger from './logger';

const TRACER_NAME = 'stellar-kraal-backend';

let provider: NodeTracerProvider | undefined;
let enabled = false;

/** True when the OTel SDK was initialised for this process. */
export function isTracingEnabled(): boolean {
  return enabled;
}

/**
 * Initialise the OTel SDK. Idempotent; returns false when no OTLP endpoint is
 * configured. Call once at process startup, before serving traffic.
 */
export function initTracing(): boolean {
  if (enabled) return true;

  const endpoint = config.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) return false;

  try {
    provider = new NodeTracerProvider({
      resource: new Resource({ [ATTR_SERVICE_NAME]: config.OTEL_SERVICE_NAME }),
    });
    provider.addSpanProcessor(
      new BatchSpanProcessor(new OTLPTraceExporter({ url: endpoint }))
    );
    provider.register();
    enabled = true;
    logger.info('OpenTelemetry tracing initialised', { endpoint });
    return true;
  } catch (error) {
    logger.warn('OpenTelemetry tracing disabled: initialisation failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    provider = undefined;
    enabled = false;
    return false;
  }
}

/** Flush and shut down the SDK. Safe to call when tracing is disabled. */
export async function shutdownTracing(): Promise<void> {
  if (!provider) return;
  const active = provider;
  provider = undefined;
  enabled = false;
  try {
    await active.shutdown();
  } catch (error) {
    logger.warn('OpenTelemetry shutdown failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Tracer used for all StellarKraal spans. */
export function getTracer(): Tracer {
  return trace.getTracer(TRACER_NAME);
}

/**
 * Run `fn` inside an active span. Records the error and sets the span status
 * on failure, and always ends the span.
 */
export async function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean | undefined>,
  fn: (span: Span) => Promise<T>
): Promise<T> {
  return getTracer().startActiveSpan(name, async (span) => {
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== undefined) span.setAttribute(key, value);
    }
    try {
      return await fn(span);
    } catch (error) {
      span.recordException(error instanceof Error ? error : String(error));
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      span.end();
    }
  });
}

/** Run `fn` with an explicit span context (used by the HTTP middleware). */
export function runInSpanContext<T>(span: Span, fn: () => T): T {
  return context.with(trace.setSpan(context.active(), span), fn);
}
