import { Request, Response, NextFunction, RequestHandler } from 'express';
import type { ParamsDictionary } from 'express-serve-static-core';
import type { ParsedQs } from 'qs';
import { z, ZodType } from 'zod';
import { AppError } from './errorHandler';
import { ErrorCode } from '../utils/errorCodes';

/**
 * Shape of the error response written when validation fails.
 *
 * - `throw` (default): throws an `AppError` with code `VALIDATION_ERROR`; the
 *   central `errorHandler` renders it as
 *   `{ error: { code, message, correlationId, details: { errors, details } } }`.
 * - `issues`: responds inline with `{ error, code, details: ZodIssue[] }`. This
 *   matches the contract the loan/collateral endpoints already expose.
 * - `list`: responds inline with `{ errors: [{ field, message }] }`.
 * - `dictionary`: responds inline with `{ error, code, details: { field: string[] } }`.
 */
export type ValidationErrorShape = 'throw' | 'issues' | 'list' | 'dictionary';

/** Part of the request to validate. */
export type ValidationSource = 'body' | 'query' | 'params';

export interface ValidateOptions {
  /** Which part of the request to validate. Defaults to `body`. */
  source?: ValidationSource;
  /** HTTP status code for validation failures. Defaults to 400. */
  statusCode?: number;
  /** Error response shape. Defaults to `throw`. */
  errorShape?: ValidationErrorShape;
}

/** A single field-level validation error. */
export interface FieldError {
  field: string;
  message: string;
  code: string;
}

/** Structured validation details attached to the thrown `AppError`. */
export interface ValidationErrorDetails {
  /** Flat list of field errors, in the order Zod reported them. */
  errors: FieldError[];
  /** The same errors grouped by field (`_root` for object-level errors). */
  details: Record<string, string[]>;
}

/**
 * An Express request whose body has been validated by `validate(schema)`.
 * Use it to type route handlers so `req.body` carries the schema's output type:
 *
 * @example
 * router.post('/webhooks', validate(webhookSchema), (req: ValidatedRequest<typeof webhookSchema>, res) => {
 *   req.body.url; // string
 * });
 */
export type ValidatedRequest<
  TBody extends ZodType = ZodType,
  TParams = ParamsDictionary,
  TQuery = ParsedQs,
> = Request<TParams, unknown, z.output<TBody>, TQuery>;

function fieldName(path: PropertyKey[]): string {
  return path.length > 0 ? path.map(String).join('.') : '_root';
}

/**
 * Converts Zod issues into the structured details returned to clients.
 * @param issues - Issues from a failed `safeParse`.
 * @returns A flat error list plus the same errors grouped by field.
 */
export function formatValidationIssues(issues: z.core.$ZodIssue[]): ValidationErrorDetails {
  const errors: FieldError[] = issues.map((issue) => ({
    field: fieldName(issue.path),
    message: issue.message,
    code: issue.code,
  }));

  const details = errors.reduce<Record<string, string[]>>((acc, error) => {
    (acc[error.field] ??= []).push(error.message);
    return acc;
  }, {});

  return { errors, details };
}

/**
 * Returns an Express middleware that validates part of the request (the body by
 * default) against a Zod schema.
 *
 * On success the parsed value replaces `req.body` (or is stored on
 * `res.locals.validated[source]` for `query` / `params`, which Express 5 does
 * not allow to be reassigned), so unknown keys are stripped and coercions /
 * defaults from the schema are applied before the handler runs.
 *
 * On failure the request never reaches the handler. By default an `AppError`
 * with code `VALIDATION_ERROR` is thrown and rendered by the central error
 * handler with HTTP 400; see {@link ValidationErrorShape} for inline shapes.
 *
 * @param schema - The Zod schema to validate against.
 * @param options - Source, status code and error response options.
 * @returns Express middleware function.
 * @example
 * router.post('/loan/request', validate(loanRequestSchema), handler);
 * router.patch('/collateral/:id', validate(updateSchema, { statusCode: 422, errorShape: 'dictionary' }), handler);
 */
export function validate<TSchema extends ZodType>(
  schema: TSchema,
  options: ValidateOptions = {}
): RequestHandler {
  const source = options.source ?? 'body';
  const statusCode = options.statusCode ?? 400;
  const errorShape = options.errorShape ?? 'throw';

  return (req: Request, res: Response, next: NextFunction): void => {
    const input = source === 'body' ? req.body : req[source];
    const result = schema.safeParse(input);

    if (!result.success) {
      const { issues } = result.error;
      const formatted = formatValidationIssues(issues);

      switch (errorShape) {
        case 'issues':
          res.status(statusCode).json({
            error: 'Validation failed',
            code: ErrorCode.VALIDATION_ERROR,
            details: issues,
          });
          return;
        case 'dictionary':
          res.status(statusCode).json({
            error: 'Validation failed',
            code: ErrorCode.VALIDATION_ERROR,
            details: formatted.details,
          });
          return;
        case 'list':
          res.status(statusCode).json({
            errors: formatted.errors.map(({ field, message }) => ({
              field: field === '_root' ? '' : field,
              message,
            })),
          });
          return;
        case 'throw':
        default: {
          const error = new AppError(ErrorCode.VALIDATION_ERROR, 'Validation failed', formatted);
          if (statusCode !== error.statusCode) {
            (error as { statusCode: number }).statusCode = statusCode;
          }
          throw error;
        }
      }
    }

    if (source === 'body') {
      req.body = result.data;
    } else {
      const locals = res.locals as { validated?: Partial<Record<ValidationSource, unknown>> };
      locals.validated = { ...locals.validated, [source]: result.data };
    }
    next();
  };
}
