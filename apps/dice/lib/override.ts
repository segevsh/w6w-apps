import type { Param } from "@w6w/types";

/**
 * Query override: the caller replaces the GraphQL document an action would send. The action
 * still computes its variables (page size, cursor, filters, ID) and passes the ones the document
 * declares, so an override can keep using them. Read actions only send queries: a mutation or
 * subscription belongs in the Run GraphQL query action, which never retries.
 */

export function overrideParam(placeholder: string, variables: string): Param {
  return {
    key: "query",
    label: "Query override",
    type: "code",
    ui: "code:graphql",
    advanced: true,
    placeholder,
    hint: "Replace the GraphQL query this action sends (the placeholder is the query it builds). " +
      `Declare any of ${variables} to receive the values set above. ` +
      "Cannot be combined with Fields.",
  };
}

function stripCommentsAndStrings(document: string): string {
  return document.replace(/"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|#[^\n\r]*/g, " ");
}

/** The caller's override document, or undefined when the field is empty. */
export function readOverride(input: Record<string, unknown>): string | undefined {
  const raw = input.query;
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string") throw new Error("query must be a GraphQL document string.");
  if (!raw.trim()) return undefined;
  const code = stripCommentsAndStrings(raw);
  if (/(^|[\s}])(mutation|subscription)\b/.test(code)) {
    throw new Error(
      "Query override only runs queries; use the Run GraphQL query action for anything else.",
    );
  }
  const hasFields = typeof input.fields === "string" && input.fields.trim() !== "";
  if (hasFields || input.onlyFields === true) {
    throw new Error("Use either Fields or Query override, not both.");
  }
  return raw;
}

/** Only the variables the document declares (`$name:`); GraphQL refuses undeclared ones. */
export function declaredVariables(
  document: string,
  variables: Record<string, unknown>,
): Record<string, unknown> {
  const declared = new Set(
    [...stripCommentsAndStrings(document).matchAll(/\$(\w+)\s*:/g)].map((m) => m[1]),
  );
  return Object.fromEntries(Object.entries(variables).filter(([k]) => declared.has(k)));
}
