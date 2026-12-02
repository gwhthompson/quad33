/**
 * Non-schema helper types for the JLC tools.
 *
 * All Zod schemas + inferred types (including `Row`, `SearchOutput`, etc.)
 * live in ./schemas.ts — the schema is the single source of truth. This
 * file only holds the library-code helper used by db.ts's row mapping.
 */

export type LibraryCode = "b" | "p" | "e"; // basic / preferred / extended
export type LibraryName = "basic" | "preferred" | "extended";

export const libraryName = (c: LibraryCode): LibraryName =>
  c === "b" ? "basic" : c === "p" ? "preferred" : "extended";
