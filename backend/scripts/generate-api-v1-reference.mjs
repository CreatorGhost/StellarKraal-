#!/usr/bin/env node

/**
 * Generates docs/API_V1_REFERENCE.md from backend/openapi.json.
 *
 * The OpenAPI document is the canonical endpoint inventory. Deriving the human
 * reference from it keeps every operation, parameter, response status, schema,
 * authentication requirement, and example synchronized as v1 evolves.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../..');
const openapiPath = path.join(repoRoot, 'backend/openapi.json');
const outputPath = path.join(repoRoot, 'docs/API_V1_REFERENCE.md');
const openapi = JSON.parse(fs.readFileSync(openapiPath, 'utf8'));
const methods = ['get', 'post', 'put', 'patch', 'delete'];

function refName(ref) {
  return ref?.split('/').pop() ?? '';
}

function dereferenceSchema(schema, seen = new Set()) {
  if (!schema || typeof schema !== 'object') return schema;
  if (!schema.$ref) return schema;

  const name = refName(schema.$ref);
  if (seen.has(name)) return { $ref: schema.$ref };
  seen.add(name);

  const target =
    openapi.components?.schemas?.[name] ?? openapi.components?.securitySchemes?.[name] ?? {};
  return dereferenceSchema(target, seen);
}

function schemaName(schema) {
  const name = refName(schema?.$ref ?? '');
  return name || schema?.type || 'object';
}

function compactSchema(schema, seen = new Set()) {
  const resolved = dereferenceSchema(schema, new Set(seen));
  if (!resolved || typeof resolved !== 'object') return resolved;

  const ref = resolved.$ref;
  if (ref) {
    const name = refName(ref);
    if (seen.has(name)) return { $ref: ref };
    seen.add(name);
    return compactSchema(openapi.components?.schemas?.[name] ?? {}, seen);
  }

  const output = {};
  for (const [key, value] of Object.entries(resolved)) {
    if (key === 'description' || key === 'example' || key === 'examples') continue;
    if (key === 'properties') {
      output.properties = Object.fromEntries(
        Object.entries(value).map(([propertyName, property]) => [
          propertyName,
          compactSchema(property, new Set(seen)),
        ])
      );
      continue;
    }
    if (key === 'items') {
      output.items = compactSchema(value, new Set(seen));
      continue;
    }
    if (key === 'additionalProperties' && typeof value === 'object') {
      output.additionalProperties = compactSchema(value, new Set(seen));
      continue;
    }
    output[key] = value;
  }
  return output;
}

function schemaType(schema) {
  const resolved = dereferenceSchema(schema);
  const type = resolved?.type;
  if (type === 'array') return `array<${schemaType(resolved?.items)}>`;
  if (type) return resolved?.format ? `${type} (${resolved.format})` : type;
  if (schema?.$ref) return `ref:${refName(schema.$ref)}`;
  return 'unknown';
}

function exampleFromSchema(schema, seen = new Set(), depth = 0) {
  const resolved = dereferenceSchema(schema, new Set(seen));
  if (!resolved) return null;

  if (resolved.example !== undefined) return resolved.example;
  if (resolved.default !== undefined) return resolved.default;
  if (resolved.format === 'binary') return '<binary file>';
  if (resolved.format === 'date-time') return '2026-01-01T00:00:00Z';
  if (depth > 4) return '…';

  if (resolved.type === 'object' || resolved.properties) {
    const properties = resolved.required?.length
      ? Object.fromEntries(resolved.required.map((key) => [key, resolved.properties?.[key]]))
      : Object.fromEntries(Object.entries(resolved.properties ?? {}).slice(0, 4));
    return Object.fromEntries(
      Object.entries(properties).map(([key, property]) => {
        const value = exampleFromSchema(property, new Set(seen), depth + 1);
        return [key, value === 'string' ? `<${key}>` : value];
      })
    );
  }

  if (resolved.type === 'array') {
    return [exampleFromSchema(resolved.items, new Set(seen), depth + 1)].filter(
      (value) => value !== null
    );
  }

  switch (resolved.type) {
    case 'integer':
    case 'number':
      return typeof resolved.minimum === 'number' ? resolved.minimum : 1;
    case 'boolean':
      return true;
    default:
      return resolved.enum?.[0] ?? 'string';
  }
}

function jsonBlock(value) {
  return `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;
}

function parameterRows(operation) {
  return (operation.parameters ?? []).map((parameter) => {
    const schema = parameter.schema ?? {};
    return [
      parameter.name,
      parameter.in,
      parameter.required ? 'Yes' : 'No',
      schemaType(schema),
      parameter.description ?? schema.description ?? '',
    ];
  });
}

function responseSchema(response) {
  const json = response?.content?.['application/json'];
  return json?.schema ?? null;
}

function operations() {
  return Object.entries(openapi.paths).flatMap(([path, pathItem]) =>
    methods
      .filter((method) => pathItem[method])
      .map((method) => ({
        method,
        path,
        operation: pathItem[method],
      }))
  );
}

function endpointIndex() {
  const rows = operations().map(({ method, path, operation }) => {
    const authenticated = (operation.security ?? openapi.security ?? []).length > 0;
    return [
      `\`${method.toUpperCase()}\``,
      `\`/api/v1${path}\``,
      authenticated ? 'JWT' : 'Public',
      operation.summary ?? operation.description ?? '',
    ];
  });

  return [
    '| Method | Path | Authentication | Summary |',
    '| --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');
}

function operationSection({ method, path, operation }) {
  const authenticated = (operation.security ?? openapi.security ?? []).length > 0;
  const lines = [
    `### ${method.toUpperCase()} \`/api/v1${path}\``,
    '',
    operation.summary ? `**${operation.summary}**` : '',
    operation.description ? `\n${operation.description}` : '',
    '',
    `- **Authentication:** ${authenticated ? 'Bearer JWT required.' : 'No authentication required.'}`,
  ];

  const rows = parameterRows(operation);
  if (rows.length) {
    lines.push(
      '',
      '#### Request parameters',
      '',
      '| Name | Location | Required | Type | Description |',
      '| --- | --- | --- | --- | --- |',
      ...rows.map((row) => `| ${row.join(' | ')} |`)
    );
  }

  const requestBody = operation.requestBody;
  if (requestBody) {
    const contentTypeNames = Object.keys(requestBody.content ?? {});
    const jsonContent = requestBody.content?.['application/json'];
    const selectedContent = jsonContent ?? Object.values(requestBody.content ?? {})[0] ?? {};
    const schema = selectedContent.schema;

    lines.push(
      '',
      '#### Request body',
      '',
      `- Content types: ${contentTypeNames.join(', ') || 'none'}`,
      requestBody.required ? '- Required: Yes' : '- Required: No'
    );

    if (requestBody.description) lines.push(`- Notes: ${requestBody.description}`);
    if (schema) {
      lines.push('', `Schema (${schemaName(schema)}):`, '', jsonBlock(compactSchema(schema)));
    }
    const example = selectedContent.example ?? exampleFromSchema(schema);
    if (example !== null && example !== undefined) {
      lines.push('', 'Example request:', '', jsonBlock(example));
    }
  }

  lines.push('', '#### Responses', '');
  lines.push('| Status | Meaning | Response schema |');
  lines.push('| --- | --- | --- |');
  for (const [status, response] of Object.entries(operation.responses ?? {})) {
    const schema = responseSchema(response);
    lines.push(
      `| ${status} | ${response.description ?? 'See operation details below.'} | ${
        schema ? `\`${schemaName(schema)}\`` : 'Error envelope'
      } |`
    );
  }

  for (const [status, response] of Object.entries(operation.responses ?? {})) {
    const schema = responseSchema(response);
    lines.push('', `##### HTTP ${status}`, '', response.description ?? '');
    if (schema) {
      lines.push('', 'Response schema:', '', jsonBlock(compactSchema(schema)));
    }

    const content = response.content?.['application/json'];
    const example = content?.example ?? content?.examples?.default?.value;
    const generatedExample =
      example ?? (schema ? exampleFromSchema(schema) : errorExample(status, response));
    if (generatedExample !== null && generatedExample !== undefined) {
      lines.push('', 'Example response:', '', jsonBlock(generatedExample));
    }
  }

  return lines.join('\n') + '\n';
}

function errorExample(status, response) {
  return {
    error: response.description ?? `Request failed with HTTP ${status}.`,
    code: `HTTP_${status}`,
  };
}

const generatedWarning = [
  '<!--',
  'This file is generated by `backend/scripts/generate-api-v1-reference.mjs`.',
  'Edit backend/openapi.json and run `npm run docs:api-v1` from backend/.',
  '-->',
].join('\n');

const authSection = `## Authentication and JWT usage

Most mutating v1 operations require a Stellar wallet challenge-response JWT.

1. Request a one-time challenge:

\`\`\`bash
curl "$API_BASE_URL/api/v1/auth/challenge"
\`\`\`

1. Sign the returned challenge bytes with the wallet's ed25519 key and exchange the signature for tokens:

\`\`\`http
POST /api/v1/auth/login HTTP/1.1
Content-Type: application/json

{
  "publicKey": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN",
  "signature": "<hex-encoded-signature>",
  "challenge": "<challenge-from-previous-response>"
}
\`\`\`

1. Use the access token for every protected request:

\`\`\`http
GET /api/v1/loans/summary HTTP/1.1
Authorization: Bearer <accessToken>
\`\`\`

1. Rotate an expired access token. The refresh token may be supplied in the request body or in the scoped \`refreshToken\` cookie returned by login:

\`\`\`bash
curl -X POST "$API_BASE_URL/api/v1/auth/refresh" \\
  -H 'Content-Type: application/json' \\
  --data '{"refreshToken":"<refreshToken>"}'
\`\`\`

Access tokens are short-lived. Refresh-token rotation invalidates the previous refresh token, so store only the newest token returned. When an endpoint returns \`401\`, request a new token and retry once; do not retry repeatedly with the same expired JWT.
`;

const conventionsSection = `## Conventions

- **Base URL:** use \`/api/v1\` as the stable prefix. The server objects in the OpenAPI document describe local and deployed base URLs.
- **Content type:** request bodies and JSON responses use \`application/json\`, except the documented multipart collateral upload.
- **Error envelope:** non-2xx JSON responses use the \`ErrorResponse\` schema with a human-readable \`error\`, machine-readable \`code\`, and optional \`details\`.
- **Idempotency:** where an operation documents an \`Idempotency-Key\` header, send a unique UUID and reuse it when safely retrying the same request.
- **Pagination:** list operations document cursor, page, page size, and filter parameters in their parameter tables. Response schemas identify cursor and offset pagination fields.
`;

const output = `${generatedWarning}

# StellarKraal API v1 reference

This reference documents every operation in the v1 OpenAPI contract. Each endpoint section defines its authentication requirement, parameters, request body schema, request example, response schemas, every HTTP status code, and a response example for that status. See [API error codes](./api-error-codes.md) for the complete error-code registry and [Pagination](./PAGINATION.md) for list-navigation details.

${authSection}

${conventionsSection}

## Endpoint index

${endpointIndex()}

## Operations

${operations().map(operationSection).join('\n')}
`;

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${output.trim()}\n`, 'utf8');
console.log(`Generated ${path.relative(repoRoot, outputPath)} (${operations().length} operations)`);
