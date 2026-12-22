/**
 * GraphQL query depth and complexity limits (issue #1681).
 *
 * Implemented with plain `graphql` AST traversal so no extra dependency is
 * required. Both limits are configurable via environment variables:
 *   - GRAPHQL_MAX_DEPTH       (default 10)
 *   - GRAPHQL_MAX_COMPLEXITY  (default 1000)
 */
import {
  type DocumentNode,
  type FragmentDefinitionNode,
  type SelectionSetNode,
  type ValidationContext,
  GraphQLError,
  Kind,
} from 'graphql';

export const DEFAULT_MAX_DEPTH = 10;
export const DEFAULT_MAX_COMPLEXITY = 1000;

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Maximum allowed query nesting depth (GRAPHQL_MAX_DEPTH). */
export const GRAPHQL_MAX_DEPTH = parsePositiveInt(
  process.env.GRAPHQL_MAX_DEPTH,
  DEFAULT_MAX_DEPTH
);

/** Maximum allowed query complexity score (GRAPHQL_MAX_COMPLEXITY). */
export const GRAPHQL_MAX_COMPLEXITY = parsePositiveInt(
  process.env.GRAPHQL_MAX_COMPLEXITY,
  DEFAULT_MAX_COMPLEXITY
);

/** Collect fragment definitions by name for inline expansion. */
function collectFragments(doc: DocumentNode): Map<string, FragmentDefinitionNode> {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const def of doc.definitions) {
    if (def.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(def.name.value, def);
    }
  }
  return fragments;
}

/**
 * Compute the maximum selection-set nesting depth of a document, expanding
 * fragment spreads (with cycle protection).
 */
export function computeQueryDepth(doc: DocumentNode): number {
  const fragments = collectFragments(doc);

  const depthOfSelectionSet = (
    selectionSet: SelectionSetNode | undefined,
    seen: Set<string>
  ): number => {
    if (!selectionSet) return 0;
    let max = 0;
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.FIELD) {
        const child = depthOfSelectionSet(selection.selectionSet, seen);
        max = Math.max(max, 1 + child);
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        max = Math.max(max, depthOfSelectionSet(selection.selectionSet, seen));
      } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
        const name = selection.name.value;
        if (seen.has(name)) continue;
        const frag = fragments.get(name);
        if (!frag) continue;
        const nextSeen = new Set(seen);
        nextSeen.add(name);
        max = Math.max(max, depthOfSelectionSet(frag.selectionSet, nextSeen));
      }
    }
    return max;
  };

  let maxDepth = 0;
  for (const def of doc.definitions) {
    if (def.kind === Kind.OPERATION_DEFINITION) {
      maxDepth = Math.max(maxDepth, depthOfSelectionSet(def.selectionSet, new Set()));
    }
  }
  return maxDepth;
}

/**
 * Compute a complexity score for a document: each field costs 1, multiplied by
 * the requested list size when a `first`/`limit` argument is supplied.
 */
export function computeQueryComplexity(doc: DocumentNode): number {
  const fragments = collectFragments(doc);

  const listMultiplier = (
    args: { name: { value: string }; value: { kind: string; value?: string } }[]
  ): number => {
    for (const arg of args) {
      if (arg.name.value === 'first' || arg.name.value === 'limit') {
        if (arg.value.kind === Kind.INT && arg.value.value) {
          const n = Number.parseInt(arg.value.value, 10);
          if (Number.isFinite(n) && n > 0) return n;
        }
      }
    }
    return 1;
  };

  const complexityOfSelectionSet = (
    selectionSet: SelectionSetNode | undefined,
    seen: Set<string>
  ): number => {
    if (!selectionSet) return 0;
    let total = 0;
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.FIELD) {
        const args = (selection.arguments ?? []) as unknown as {
          name: { value: string };
          value: { kind: string; value?: string };
        }[];
        const multiplier = listMultiplier(args);
        const child = complexityOfSelectionSet(selection.selectionSet, seen);
        total += multiplier * (1 + child);
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        total += complexityOfSelectionSet(selection.selectionSet, seen);
      } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
        const name = selection.name.value;
        if (seen.has(name)) continue;
        const frag = fragments.get(name);
        if (!frag) continue;
        const nextSeen = new Set(seen);
        nextSeen.add(name);
        total += complexityOfSelectionSet(frag.selectionSet, nextSeen);
      }
    }
    return total;
  };

  let total = 0;
  for (const def of doc.definitions) {
    if (def.kind === Kind.OPERATION_DEFINITION) {
      total += complexityOfSelectionSet(def.selectionSet, new Set());
    }
  }
  return total;
}

/**
 * GraphQL validation rule rejecting documents deeper than `maxDepth`.
 */
export function createDepthLimitRule(maxDepth: number = GRAPHQL_MAX_DEPTH) {
  return (context: ValidationContext) => ({
    Document(node: DocumentNode) {
      const depth = computeQueryDepth(node);
      if (depth > maxDepth) {
        context.reportError(
          new GraphQLError(
            `Query depth ${depth} exceeds the maximum allowed depth of ${maxDepth}.`,
            { nodes: node }
          )
        );
      }
    },
  });
}

/**
 * GraphQL validation rule rejecting documents whose complexity exceeds
 * `maxComplexity`.
 */
export function createComplexityLimitRule(maxComplexity: number = GRAPHQL_MAX_COMPLEXITY) {
  return (context: ValidationContext) => ({
    Document(node: DocumentNode) {
      const complexity = computeQueryComplexity(node);
      if (complexity > maxComplexity) {
        context.reportError(
          new GraphQLError(
            `Query complexity ${complexity} exceeds the maximum allowed complexity of ${maxComplexity}.`,
            { nodes: node }
          )
        );
      }
    },
  });
}

/** Convenience: both validation rules configured from the environment. */
export function createGraphQLLimitRules(
  maxDepth: number = GRAPHQL_MAX_DEPTH,
  maxComplexity: number = GRAPHQL_MAX_COMPLEXITY
) {
  return [createDepthLimitRule(maxDepth), createComplexityLimitRule(maxComplexity)];
}
