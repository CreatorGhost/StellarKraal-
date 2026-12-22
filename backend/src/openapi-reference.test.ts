import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(__dirname, '../..');
const openapi = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'backend/openapi.json'), 'utf8')
) as {
  paths: Record<string, Record<string, unknown>>;
  security?: unknown[];
};
const reference = fs.readFileSync(path.join(repoRoot, 'docs/API_V1_REFERENCE.md'), 'utf8');
const methods = ['get', 'post', 'put', 'patch', 'delete'];

interface Operation {
  method: string;
  path: string;
  operation: {
    requestBody?: { content?: Record<string, { schema?: unknown; example?: unknown }> };
    responses?: Record<string, unknown>;
    security?: unknown[];
  };
}

function getOperations(): Operation[] {
  return Object.entries(openapi.paths).flatMap(([path, pathItem]) =>
    methods
      .filter((method) => pathItem[method])
      .map((method) => ({
        method,
        path,
        operation: pathItem[method] as Operation['operation'],
      }))
  );
}

describe('API v1 reference documentation (#1348)', () => {
  const operations = getOperations();

  it('documents every OpenAPI operation', () => {
    expect(operations.length).toBeGreaterThan(20);
    for (const operation of operations) {
      const heading = `### ${operation.method.toUpperCase()} \`/api/v1${operation.path}\``;
      expect(reference).toContain(heading);
    }
  });

  it('documents authentication requirements for every operation', () => {
    for (const operation of operations) {
      const heading = `### ${operation.method.toUpperCase()} \`/api/v1${operation.path}\``;
      const sectionStart = reference.indexOf(heading);
      expect(sectionStart).toBeGreaterThanOrEqual(0);
      const nextHeading = reference.indexOf('\n### ', sectionStart + 1);
      const section = reference.slice(
        sectionStart,
        nextHeading === -1 ? reference.length : nextHeading
      );
      expect(section).toContain('**Authentication:**');
    }
  });

  it('includes request examples for every operation with a request body', () => {
    const withBodies = operations.filter((operation) => operation.operation.requestBody);
    expect(withBodies.length).toBeGreaterThan(10);

    for (const operation of withBodies) {
      const heading = `### ${operation.method.toUpperCase()} \`/api/v1${operation.path}\``;
      const sectionStart = reference.indexOf(heading);
      const nextHeading = reference.indexOf('\n### ', sectionStart + 1);
      const section = reference.slice(
        sectionStart,
        nextHeading === -1 ? reference.length : nextHeading
      );
      expect(section).toContain('Example request:');
      expect(section).toContain('Request body');
    }
  });

  it('includes schemas and examples for every documented response status', () => {
    for (const operation of operations) {
      const heading = `### ${operation.method.toUpperCase()} \`/api/v1${operation.path}\``;
      const sectionStart = reference.indexOf(heading);
      const nextHeading = reference.indexOf('\n### ', sectionStart + 1);
      const section = reference.slice(
        sectionStart,
        nextHeading === -1 ? reference.length : nextHeading
      );

      for (const status of Object.keys(operation.operation.responses ?? {})) {
        expect(section).toContain(`##### HTTP ${status}`);
        expect(section).toContain('Example response:');
      }
    }
  });

  it('documents JWT acquisition, bearer usage, and refresh rotation', () => {
    expect(reference).toContain('## Authentication and JWT usage');
    expect(reference).toContain('POST /api/v1/auth/login');
    expect(reference).toContain('Authorization: Bearer <accessToken>');
    expect(reference).toContain('POST `/api/v1/auth/refresh`');
  });
});
