/**
 * The gates' parts-cache access lives in scripts/lib/jlc/db.ts; this module adds the
 * mapping to the public `Row` shape that only the parts server uses.
 */

import type { RawRow } from "../../../scripts/lib/jlc/db.ts";
import { libraryName } from "../../../scripts/lib/jlc/types.ts";
import type { Row } from "./schemas.ts";

export * from "../../../scripts/lib/jlc/db.ts";

/**
 * Map a raw DB row + pre-decoded attrs + units map to the public `Row` shape.
 */
export function rawToRow(
  raw: RawRow,
  attrs: Record<string, unknown>,
  unitsForName: ReadonlyMap<string, string>,
): Row {
  const library = libraryName(raw.library_type);
  const attributes: Record<string, string> = {};
  const attribute_units: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) {
    attributes[k] = typeof v === "string" ? v : String(v);
    const unit = unitsForName.get(k);
    if (unit) attribute_units[k] = unit;
  }
  return {
    lcsc: `C${raw.lcsc}`,
    mpn: raw.mpn,
    manufacturer: raw.manufacturer,
    package: raw.package,
    category: raw.category,
    subcategory: raw.subcategory,
    library,
    basic: library === "basic",
    preferred: library === "preferred",
    in_stock: raw.stock > 0,
    stock: raw.stock,
    price: raw.price,
    datasheet_url: raw.datasheet,
    product_url: `https://jlcpcb.com/partdetail/C${raw.lcsc}`,
    attributes,
    attribute_units,
  };
}
