import type { Param } from "@w6w/types";
import { type ObjectType, SCHEMA } from "./schema.ts";

/**
 * Caller-chosen GraphQL selections. A caller writes the fields they want as a selection set
 * (`images { type url } venues { city }`), which is parsed, checked field by field against the
 * DICE schema in ./schema.ts, merged with the action's default fields and printed back out.
 * The printed text — never the caller's raw input — goes into the document, so nothing but
 * schema fields and literal arguments reaches DICE: no variables, aliases, fragments,
 * directives or operations.
 */

const MAX_LENGTH = 10_000;
const MAX_DEPTH = 8;
const MAX_FIELDS = 400;

interface FieldNode {
  name: string;
  /** Printed arguments, e.g. `(first: 10)`, or "". Equal text means equal arguments. */
  args: string;
  children?: Selection;
}
type Selection = Map<string, FieldNode>;

type Token = { kind: "name" | "punct" | "number" | "string"; text: string; at: number };

const PUNCT = new Set(["{", "}", "(", ")", ":", "[", "]"]);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/[\s,﻿]/.test(ch)) {
      i++;
    } else if (ch === "#") {
      while (i < source.length && source[i] !== "\n" && source[i] !== "\r") i++;
    } else if (PUNCT.has(ch)) {
      tokens.push({ kind: "punct", text: ch, at: i++ });
    } else if (/[_A-Za-z]/.test(ch)) {
      const m = /^[_A-Za-z][_0-9A-Za-z]*/.exec(source.slice(i))!;
      tokens.push({ kind: "name", text: m[0], at: i });
      i += m[0].length;
    } else if (/[-0-9]/.test(ch)) {
      const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?(?![_A-Za-z0-9.])/.exec(
        source.slice(i),
      );
      if (!m) throw new Error(`Fields: invalid number at position ${i + 1}.`);
      tokens.push({ kind: "number", text: m[0], at: i });
      i += m[0].length;
    } else if (ch === '"') {
      if (source.startsWith('"""', i)) throw new Error("Fields: block strings are not supported.");
      const m = /^"(?:[^"\\\n\r]|\\["\\/bfnrt]|\\u[0-9A-Fa-f]{4})*"/.exec(source.slice(i));
      if (!m) throw new Error(`Fields: unterminated or invalid string at position ${i + 1}.`);
      tokens.push({ kind: "string", text: m[0], at: i });
      i += m[0].length;
    } else if (ch === "$") {
      throw new Error("Fields: variables ($) are not allowed; write the value literally.");
    } else if (ch === "." && source.startsWith("...", i)) {
      throw new Error("Fields: fragments (...) are not supported; list the fields directly.");
    } else if (ch === "@") {
      throw new Error("Fields: directives (@) are not supported.");
    } else {
      throw new Error(`Fields: unexpected character "${ch}" at position ${i + 1}.`);
    }
  }
  return tokens;
}

function describeType(typeName: string, type: ObjectType): string {
  const names = [...type].map(([name, def]) =>
    def.type ? `${name}${def.args.length ? "(…)" : ""} { … }` : name
  );
  return `Fields on ${typeName}: ${names.join(", ")}.`;
}

class Parser {
  private pos = 0;
  private fieldCount = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isPunct(text: string): boolean {
    const t = this.peek();
    return t?.kind === "punct" && t.text === text;
  }

  private expect(text: string, context: string): void {
    if (!this.isPunct(text)) {
      const t = this.peek();
      throw new Error(
        `Fields: expected "${text}" ${context}` +
          (t ? `, found "${t.text}" at position ${t.at + 1}.` : ", found the end of input."),
      );
    }
    this.pos++;
  }

  /** Parse every field until `}` (nested) or the end of input (top level). */
  selection(typeName: string, depth: number, path: string): Selection {
    if (depth > MAX_DEPTH) throw new Error(`Fields: nested deeper than ${MAX_DEPTH} levels.`);
    const type = SCHEMA.get(typeName)!;
    const selection: Selection = new Map();
    while (this.peek() && !this.isPunct("}")) {
      const field = this.field(typeName, type, depth, path);
      merge(selection, new Map([[field.name, field]]), path);
    }
    return selection;
  }

  private field(typeName: string, type: ObjectType, depth: number, path: string): FieldNode {
    const t = this.peek()!;
    if (t.kind !== "name") {
      throw new Error(`Fields: expected a field name at position ${t.at + 1}, found "${t.text}".`);
    }
    this.pos++;
    if (++this.fieldCount > MAX_FIELDS) throw new Error(`Fields: more than ${MAX_FIELDS} fields.`);
    const name = t.text;
    const where = path ? `${path}.${name}` : name;
    if (this.isPunct(":")) throw new Error(`Fields: aliases are not supported (${where}).`);
    if (name === "__typename") return { name, args: "" };
    const def = type.get(name);
    if (!def) {
      throw new Error(
        `Fields: ${typeName} has no field "${name}". ${describeType(typeName, type)}`,
      );
    }
    let args = "";
    if (this.isPunct("(")) {
      if (!def.args.length) throw new Error(`Fields: ${where} takes no arguments.`);
      args = this.args(def.args, where);
    }
    if (!def.type) {
      if (this.isPunct("{")) throw new Error(`Fields: ${where} is a value and has no subfields.`);
      return { name, args };
    }
    const childType = SCHEMA.get(def.type)!;
    if (!this.isPunct("{")) {
      throw new Error(
        `Fields: ${where} is an object; choose its fields, e.g. ${name} { … }. ` +
          describeType(def.type, childType),
      );
    }
    this.pos++;
    const children = this.selection(def.type, depth + 1, where);
    this.expect("}", `to close ${where}`);
    if (!children.size) throw new Error(`Fields: ${where} { } needs at least one field.`);
    return { name, args, children };
  }

  private args(allowed: string[], where: string): string {
    this.expect("(", `after ${where}`);
    const out: string[] = [];
    const seen = new Set<string>();
    while (!this.isPunct(")")) {
      const t = this.peek();
      if (t?.kind !== "name") throw new Error(`Fields: expected an argument name in ${where}(…).`);
      this.pos++;
      if (!allowed.includes(t.text)) {
        throw new Error(
          `Fields: ${where} has no argument "${t.text}" (allowed: ${allowed.join(", ")}).`,
        );
      }
      if (seen.has(t.text)) throw new Error(`Fields: argument "${t.text}" repeated in ${where}.`);
      seen.add(t.text);
      this.expect(":", `after argument "${t.text}"`);
      out.push(`${t.text}: ${this.value(where)}`);
    }
    this.pos++;
    if (!out.length) throw new Error(`Fields: ${where}() needs at least one argument.`);
    return `(${out.join(", ")})`;
  }

  private value(where: string, depth = 0): string {
    if (depth > MAX_DEPTH) throw new Error(`Fields: argument value nested too deeply in ${where}.`);
    const t = this.peek();
    if (!t) throw new Error(`Fields: missing argument value in ${where}.`);
    this.pos++;
    if (t.kind === "number" || t.kind === "name") return t.text;
    if (t.kind === "string") return JSON.stringify(JSON.parse(t.text));
    if (t.text === "[") {
      const items: string[] = [];
      while (!this.isPunct("]")) items.push(this.value(where, depth + 1));
      this.pos++;
      return `[${items.join(", ")}]`;
    }
    if (t.text === "{") {
      const entries: string[] = [];
      while (!this.isPunct("}")) {
        const key = this.peek();
        if (key?.kind !== "name") throw new Error(`Fields: expected an input field in ${where}.`);
        this.pos++;
        this.expect(":", `after "${key.text}" in ${where}`);
        entries.push(`${key.text}: ${this.value(where, depth + 1)}`);
      }
      this.pos++;
      return `{${entries.join(", ")}}`;
    }
    throw new Error(`Fields: unexpected "${t.text}" in an argument of ${where}.`);
  }

  done(): void {
    const t = this.peek();
    if (t) throw new Error(`Fields: unexpected "${t.text}" at position ${t.at + 1}.`);
  }
}

/** Merge `extra` into `base` in place, the way GraphQL merges a field selected twice. */
function merge(base: Selection, extra: Selection, path: string): void {
  for (const [name, node] of extra) {
    const existing = base.get(name);
    if (!existing) {
      base.set(name, node);
      continue;
    }
    const where = path ? `${path}.${name}` : name;
    if (existing.args !== node.args) {
      throw new Error(`Fields: ${where} is selected twice with different arguments.`);
    }
    if (existing.children && node.children) merge(existing.children, node.children, where);
  }
}

function print(selection: Selection): string {
  return [...selection.values()].map((n) =>
    n.name + n.args + (n.children ? ` { ${print(n.children)} }` : "")
  ).join(" ");
}

function parse(typeName: string, source: string): Selection {
  if (source.length > MAX_LENGTH) throw new Error(`Fields: longer than ${MAX_LENGTH} characters.`);
  const parser = new Parser(tokenize(source));
  const selection = parser.selection(typeName, 1, "");
  parser.done();
  return selection;
}

/**
 * The selection set for one `typeName` record: `defaults` plus the caller's `fields`, or only
 * the caller's fields when `onlyFields` is true. Throws a caller-readable error on anything the
 * schema does not have.
 */
export function selectFields(
  typeName: string,
  defaults: string,
  input: { fields?: unknown; onlyFields?: unknown },
): string {
  if (!SCHEMA.has(typeName)) throw new Error(`Unknown DICE type ${typeName}.`);
  const raw = input.fields ?? "";
  if (typeof raw !== "string") throw new Error("fields must be a GraphQL selection string.");
  if (input.onlyFields !== undefined && typeof input.onlyFields !== "boolean") {
    throw new Error("onlyFields must be a boolean.");
  }
  const chosen = parse(typeName, raw);
  if (input.onlyFields === true) {
    if (!chosen.size) throw new Error("fields is required when Only these fields is on.");
    return print(chosen);
  }
  const selection = parse(typeName, defaults);
  merge(selection, chosen, "");
  return print(selection);
}

/** The two params every field-selectable action adds. */
export function fieldParams(typeName: string, example: string): Param[] {
  return [
    {
      key: "fields",
      label: "Fields",
      type: "code",
      ui: "code:graphql",
      placeholder: example,
      hint: `Extra ${typeName} fields to return, as a GraphQL selection; nest with { } to drill ` +
        `into related records, e.g. ${example}. ${describeType(typeName, SCHEMA.get(typeName)!)}`,
    },
    {
      key: "onlyFields",
      label: "Only these fields",
      type: "boolean",
      default: false,
      advanced: true,
      hint: "Return only the fields above instead of adding them to the defaults " +
        "(for a token without access to a default field).",
    },
  ];
}

/**
 * DICE answers HTTP 500 for some valid selections (its resolver fails on the data, e.g.
 * `priceTier` or `address` on a returned ticket; verified 2026-12-04). When the caller chose
 * fields, say so instead of leaving a bare server error.
 */
export async function withFieldsHint<T>(input: { fields?: unknown }, run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    const chosen = typeof input.fields === "string" && input.fields.trim() !== "";
    if (chosen && error instanceof Error && /\(HTTP 500\)/.test(error.message)) {
      throw new Error(
        `${error.message} DICE could not serve the chosen Fields for these records; remove ` +
          "fields until it succeeds (known: priceTier and address on a returned ticket).",
      );
    }
    throw error;
  }
}
