/**
 * HTTP-level tests for the validate() middleware: wires it into a real Express
 * app with the central error handler and asserts on the responses clients see.
 */
import express, { Response } from 'express';
import request from 'supertest';
import { z } from 'zod';
import { validate, ValidatedRequest, formatValidationIssues } from './validate';
import { errorHandler } from './errorHandler';

const schema = z.object({
  name: z.string().min(2, 'name must be at least 2 characters'),
  age: z.number().int().positive(),
});

function buildApp() {
  const app = express();
  app.use(express.json());

  app.post('/throw', validate(schema), (req: ValidatedRequest<typeof schema>, res: Response) => {
    res.json({ received: req.body });
  });
  app.post('/issues', validate(schema, { errorShape: 'issues' }), (req, res) => {
    res.json({ received: req.body });
  });
  app.post('/dictionary', validate(schema, { statusCode: 422, errorShape: 'dictionary' }), (req, res) => {
    res.json({ received: req.body });
  });
  app.post('/list', validate(schema, { errorShape: 'list' }), (req, res) => {
    res.json({ received: req.body });
  });
  app.get(
    '/query',
    validate(z.object({ page: z.coerce.number().int().min(1) }), { source: 'query' }),
    (_req, res) => {
      res.json({ validated: res.locals.validated });
    }
  );

  app.use(errorHandler);
  return app;
}

describe('validate middleware over HTTP', () => {
  const app = buildApp();

  it('passes typed, stripped data to the handler on success', async () => {
    const res = await request(app).post('/throw').send({ name: 'Ada', age: 36, isAdmin: true });
    expect(res.status).toBe(200);
    expect(res.body.received).toEqual({ name: 'Ada', age: 36 });
  });

  it('returns 400 with structured details through the error handler by default', async () => {
    const res = await request(app).post('/throw').send({ name: 'A', age: -1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toBe('Validation failed');
    expect(res.body.error.details.details).toEqual({
      name: ['name must be at least 2 characters'],
      age: [expect.any(String)],
    });
    expect(res.body.error.details.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'name', code: 'too_small' }),
        expect.objectContaining({ field: 'age', code: 'too_small' }),
      ])
    );
  });

  it('rejects a missing body', async () => {
    const res = await request(app).post('/throw');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it("keeps the existing { error, details: issues } contract with errorShape 'issues'", async () => {
    const res = await request(app).post('/issues').send({ name: 'Ada' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(res.body.details)).toBe(true);
    expect(res.body.details[0].path).toEqual(['age']);
  });

  it("supports a custom status code with errorShape 'dictionary'", async () => {
    const res = await request(app).post('/dictionary').send({ name: 'A', age: 3 });
    expect(res.status).toBe(422);
    expect(res.body.details).toEqual({ name: ['name must be at least 2 characters'] });
  });

  it("supports errorShape 'list'", async () => {
    const res = await request(app).post('/list').send({ name: 'Ada', age: 'old' });
    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([{ field: 'age', message: expect.any(String) }]);
  });

  it('validates the query string and exposes the parsed result on res.locals', async () => {
    const ok = await request(app).get('/query?page=3');
    expect(ok.status).toBe(200);
    expect(ok.body.validated).toEqual({ query: { page: 3 } });

    const bad = await request(app).get('/query?page=0');
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.details).toHaveProperty('page');
  });
});

describe('formatValidationIssues', () => {
  it('groups object-level errors under _root', () => {
    const refined = z
      .object({ a: z.number().optional(), b: z.number().optional() })
      .refine((v) => v.a !== undefined || v.b !== undefined, { message: 'a or b is required' });
    const result = refined.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(formatValidationIssues(result.error.issues).details).toEqual({
        _root: ['a or b is required'],
      });
    }
  });
});
