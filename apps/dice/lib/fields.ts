import type { Param } from "@w6w/types";
import { type FieldDef, type ObjectType, SCHEMA } from "./schema.ts";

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
/** A word for each camelCase part, with the acronyms DICE uses spelled out. */
const WORDS: Record<string, string> = {
  id: "ID",
  url: "URL",
  dob: "date of birth",
  ip: "IP",
  sku: "SKU",
  skus: "SKUs",
  qty: "quantity",
  datetime: "time",
};
/** Friendlier names for the records people look for by another word. */
const NAMES: Record<string, string> = {
  images: "Images (flyer)",
  artists: "Artists (lineup)",
  venues: "Venues (location)",
  holder: "Ticket holder",
  fan: "Buyer",
};

function humanize(name: string): string {
  if (NAMES[name]) return NAMES[name];
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(" ")
    .map((w) => WORDS[w.toLowerCase()] ?? w.toLowerCase());
  const text = words.join(" ");
  return text[0].toUpperCase() + text.slice(1);
}

const isLeafType = (type: string) => [...SCHEMA.get(type)!.values()].every((d) => !d.type);

/**
 * The pickable field paths of `typeName`: its own values, every value of each related record
 * (one level), and of small records inside those (a fan, seat, price tier, address…). Each
 * related record also gets a `name.*` "all fields" entry. Paths already in `defaults` are left
 * out, since they are always returned. Paginated lists are reachable only through Custom fields.
 */
export function fieldOptions(typeName: string, defaults: string) {
  const have = new Set<string>();
  const walk = (selection: Selection, prefix: string) => {
    for (const node of selection.values()) {
      const path = prefix + node.name;
      if (node.children) walk(node.children, `${path}.`);
      else have.add(path);
    }
  };
  walk(parse(typeName, defaults), "");
  const options: { value: string; label: string }[] = [];
  const visit = (type: string, prefix: string, label: string, depth: number, seen: string[]) => {
    for (const [name, def] of SCHEMA.get(type)!) {
      const path = prefix + name;
      const text = label + humanize(name);
      if (!def.type) {
        if (!have.has(path)) options.push({ value: path, label: text });
        continue;
      }
      if (def.args.length || seen.includes(def.type)) continue;
      if (depth > 0 && !isLeafType(def.type)) continue;
      if (depth > 1) continue;
      const before = options.length;
      visit(def.type, `${path}.`, `${text} › `, depth + 1, [...seen, def.type]);
      if (options.length - before > 1) {
        options.splice(before, 0, { value: `${path}.*`, label: `${text} › all fields` });
      }
    }
  };
  visit(typeName, "", "", 0, [typeName]);
  return options;
}

/** Picked paths (`venues.city`, `images.*`) as a GraphQL selection, checked by `parse` later. */
function pathsToSelection(typeName: string, paths: unknown[]): string {
  const tree = new Map<string, unknown>();
  for (const raw of paths) {
    if (typeof raw !== "string" || !/^\w+(\.\w+)*(\.\*)?$/.test(raw.trim())) {
      throw new Error(`fields: "${String(raw)}" is not a field path like venues.city.`);
    }
    let level = tree;
    let type: string | null = typeName;
    const parts = raw.trim().split(".");
    for (const [i, part] of parts.entries()) {
      if (part === "*") {
        for (const [name, def] of SCHEMA.get(type!)!) if (!def.type) level.set(name, null);
        break;
      }
      const def: FieldDef | undefined = type ? SCHEMA.get(type)!.get(part) : undefined;
      if (!def) {
        throw new Error(
          `fields: ${type} has no field "${part}" (in ${raw}). ` +
            describeType(type!, SCHEMA.get(type!)!),
        );
      }
      if (i === parts.length - 1 && def.type) {
        throw new Error(`fields: ${raw} is a record; pick ${raw}.* or one of its fields.`);
      }
      if (!def.type) {
        level.set(part, null);
        break;
      }
      if (!(level.get(part) instanceof Map)) level.set(part, new Map());
      level = level.get(part) as Map<string, unknown>;
      type = def.type;
    }
  }
  const printTree = (t: Map<string, unknown>): string =>
    [...t].map(([k, v]) => (v instanceof Map ? `${k} { ${printTree(v)} }` : k)).join(" ");
  return printTree(tree);
}

/** The caller's chosen fields (picked paths plus custom GraphQL) as one selection text. */
function chosenText(typeName: string, input: FieldsInput): string {
  const parts: string[] = [];
  const fields = input.fields;
  if (Array.isArray(fields)) parts.push(pathsToSelection(typeName, fields));
  else if (typeof fields === "string") parts.push(fields); // GraphQL text (0.4.0 form)
  else if (fields !== undefined && fields !== null) {
    throw new Error("fields must be a list of field paths.");
  }
  const custom = input.customFields;
  if (typeof custom === "string") parts.push(custom);
  else if (custom !== undefined && custom !== null) {
    throw new Error("customFields must be a GraphQL selection string.");
  }
  return parts.join("\n");
}

export interface FieldsInput {
  fields?: unknown;
  customFields?: unknown;
  onlyFields?: unknown;
}

/** Whether the caller chose any fields at all. */
export function hasChosenFields(input: FieldsInput): boolean {
  const { fields, customFields } = input;
  return (Array.isArray(fields) && fields.length > 0) ||
    (typeof fields === "string" && fields.trim() !== "") ||
    (typeof customFields === "string" && customFields.trim() !== "");
}

/**
 * The selection set for one `typeName` record: `defaults` plus the caller's fields (picked
 * paths and custom GraphQL), or only the caller's fields when `onlyFields` is true. Throws a
 * caller-readable error on anything the schema does not have.
 */
export function selectFields(typeName: string, defaults: string, input: FieldsInput): string {
  if (!SCHEMA.has(typeName)) throw new Error(`Unknown DICE type ${typeName}.`);
  if (input.onlyFields !== undefined && typeof input.onlyFields !== "boolean") {
    throw new Error("onlyFields must be a boolean.");
  }
  const chosen = parse(typeName, chosenText(typeName, input));
  if (input.onlyFields === true) {
    if (!chosen.size) throw new Error("Pick at least one field when Only these fields is on.");
    return print(chosen);
  }
  const selection = parse(typeName, defaults);
  merge(selection, chosen, "");
  return print(selection);
}

/** What each record always returns, for the Extra fields hint. */
function defaultsSummary(typeName: string, defaults: string): string {
  return [...parse(typeName, defaults).values()].map((n) => {
    const text = humanize(n.name);
    return /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
  }).join(", ");
}

/**
 * The field params every field-selectable action adds: a picker of field paths, then (advanced)
 * custom GraphQL for anything the picker does not list, and the switch that drops the defaults.
 */
export function fieldParams(
  typeName: string,
  defaults: string,
  example: string,
): Param[] {
  const noun = typeName.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const options = fieldOptions(typeName, defaults);
  const picker: Param[] = options.length
    ? [{
      key: "fields",
      label: "Extra fields",
      type: "multiselect",
      placeholder: "Add a field…",
      options,
      hint: `Add more details to each ${noun}. Always included: ` +
        `${defaultsSummary(typeName, defaults)}.`,
    }]
    : [];
  return [
    ...picker,
    {
      key: "customFields",
      label: "Custom fields (GraphQL)",
      type: "code",
      ui: "code:graphql",
      advanced: true,
      placeholder: example,
      hint: (options.length ? "For fields Extra fields does not list, written" : "Extra fields,") +
        ` the GraphQL way, e.g. ${example}`,
    },
    {
      key: "onlyFields",
      label: "Only these fields",
      type: "boolean",
      default: false,
      advanced: true,
      hint: "Return only the fields you chose, without the ones always included. " +
        "Use it when your DICE token cannot read one of those.",
    },
  ];
}

/**
 * DICE answers HTTP 500 for some valid selections (its resolver fails on the data, e.g.
 * `priceTier` or `address` on a returned ticket; verified 2026-12-04). When the caller chose
 * fields, say so instead of leaving a bare server error.
 */
export async function withFieldsHint<T>(input: FieldsInput, run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (hasChosenFields(input) && error instanceof Error && /\(HTTP 500\)/.test(error.message)) {
      throw new Error(
        `${error.message} DICE could not serve the chosen fields for these records; remove ` +
          "fields until it succeeds (known: priceTier and address on a returned ticket).",
      );
    }
    throw error;
  }
}
