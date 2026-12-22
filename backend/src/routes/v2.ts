/**
 * API v2 router (ADR-011).
 *
 * Mounts the GraphQL endpoint at /api/v2/graphql (closes #1537).
 * All other /api/v2/* paths return 501 until they are implemented.
 */
import { Router, Request, Response } from 'express';
import express from 'express';
import { createGraphQLMiddleware } from '../graphql/server';
import { jwtMiddleware } from '../middleware/auth';
import logger from '../utils/logger';

export const v2Router = Router();

/**
 * @openapi
 * /v2/graphql:
 *   post:
 *     tags:
 *       - graphql
 *     summary: GraphQL API v2 endpoint
 *     description: Apollo Server v4 GraphQL endpoint exposing Query { loans, loan, collateral, collateralById, user } and Mutation { requestLoan, repayLoan }. Requires a bearer JWT; the authenticated wallet address is forwarded to resolvers as GraphQLContext.userPublicKey.
 *     operationId: graphqlV2
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       description: GraphQL request envelope (query, optional variables and operationName).
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/GraphQLRequest'
 *     responses:
 *       '200':
 *         description: GraphQL execution result. Errors are reported in the top-level errors array rather than via HTTP status codes.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/GraphQLResponse'
 *       '400':
 *         description: Malformed JSON body or invalid GraphQL request envelope.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '401':
 *         description: Missing or invalid bearer JWT.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *   get:
 *     tags:
 *       - graphql
 *     summary: GraphQL Sandbox / schema explorer
 *     description: Served unauthenticated in non-production environments so the Apollo Sandbox can load the schema. Returns the Sandbox HTML page.
 *     operationId: graphqlV2Sandbox
 *     security: []
 *     responses:
 *       '200':
 *         description: Apollo Sandbox HTML page.
 *         content:
 *           text/html:
 *             schema:
 *               type: string
 *       '404':
 *         description: Sandbox is disabled in production.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 * /v2/{path}:
 *   get:
 *     tags:
 *       - graphql
 *     summary: Unimplemented v2 endpoint
 *     description: Catch-all for /api/v2/* paths that are not yet implemented. Always responds 501 until the route is built.
 *     operationId: v2NotImplemented
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: path
 *         required: true
 *         description: Requested v2 sub-path.
 *         schema:
 *           type: string
 *     responses:
 *       '501':
 *         description: Endpoint not yet available in API v2.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/NotImplementedResponse'
 */

// Add API-Version header to all v2 responses
v2Router.use((_req: Request, res: Response, next) => {
  res.setHeader('API-Version', '2');
  next();
});

// ── GraphQL endpoint ──────────────────────────────────────────────────────────
// Mounted at /api/v2/graphql
// JWT middleware guards all POST operations (queries and mutations).
// GET is allowed unauthenticated so the Apollo Sandbox can load the schema.
(async () => {
  try {
    const { middleware } = await createGraphQLMiddleware();
    v2Router.use('/graphql', express.json(), jwtMiddleware, middleware as any);
    logger.info('GraphQL API v2 endpoint mounted at /api/v2/graphql');
  } catch (err) {
    logger.error('Failed to mount GraphQL API v2 endpoint', { error: (err as Error).message });
  }
})();

// ── Catch-all stub for unimplemented v2 routes ────────────────────────────────
// Express 5 / path-to-regexp v8 syntax: use /:path{0,} for optional catch-all
v2Router.all(['/', '/:path{0,}'], (req: Request, res: Response) => {
  // Don't intercept /graphql — handled above
  if (req.path.startsWith('/graphql')) return;
  res.status(501).json({
    error: 'Not Implemented',
    message: 'This API v2 endpoint is not yet available. Use /api/v1 endpoints.',
  });
});
