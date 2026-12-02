/**
 * mains-domains.ts — declarative per-board mains-voltage domain config for the
 * check:copper mains-spacing phase.
 *
 * WHY THIS EXISTS. The 2026-07-17 pre-production review found a 0.382 mm live↔
 * neutral pinch on the power-supply board (N-rail × CX1.pin2) that NO structural
 * gate could see: check:copper floors at the 0.09/0.127 mm PROCESS limits, and
 * JLCDFM's pad-spacing warn band tops out at 0.15 mm. Both are blind to a
 * clearance that is legal for the fab process but lethal for a 230 V rail — mains
 * L↔N spacing is a CREEPAGE requirement (2.5 mm at 250 V on material group III,
 * IEC 62368-1:2014 Table 18, for functional and basic insulation alike), an order
 * of magnitude above any process floor. The copper was
 * fixed 2026-07-18 (every full-230 V L↔N pair now ≥ 2.80 mm) but the CLASS was
 * ungated. This config + the check:copper mains phase closes that.
 *
 * MODEL. A "domain" is a set of nets at one mains potential. On the power supply:
 *   • LIVE    (230 V) — the fused + unfused live phase. TWO nets: the raw-live
 *                       net (J1.pin1 → F1.pin2) and the fused-live net
 *                       (F1.pin1 → CX1.pin2 / RV1.pin1 / T1.pin3). BOTH must be
 *                       seeded or the fused-live net — which carries the CX1.pin2
 *                       pad that was the 0.382 mm offender — falls outside the
 *                       domain and the pinch goes unchecked.
 *   • NEUTRAL (230 V) — the neutral return (J1.pin2 → CX1.pin1 / RV1.pin2 /
 *                       T1.pin6, incl. the hand-routed N-rail).
 *   • TAP     (115 V) — the series-primary midpoint jumper (T1.pin5 ↔ T1.pin4).
 *                       Modelled as a SEPARATE 115 V-class domain, not folded
 *                       into LIVE/NEUTRAL, because the physics differs: the tap
 *                       sits ~115 V from either rail, so its creepage floor is
 *                       IEC's ~1.3 mm, not 2.5 mm. Encoding it as its own class
 *                       means a future edit that tightens a tap pair to, say,
 *                       1.5 mm is correctly PASSED (115 V allows it) instead of
 *                       spuriously hard-failed, while a true L↔N pair at 1.5 mm
 *                       still hard-fails. The net structure supports this cleanly
 *                       (the jumper is its own union-find component).
 *
 * Domains are declared by STABLE {component, pin} seeds, never by net name: the
 * mains nets are unnamed (they carry no <net> declaration), so the copper model
 * gives them `unnamed:source_port_N` identities whose port ids are build-order
 * dependent. Component refdes + pin labels come straight from the .tsx and are
 * stable across re-routes and rebuilds. The check:copper phase resolves each
 * seed → source_port → union-find root, so any copper on a net electrically
 * bonded to a seed pin joins that seed's domain automatically.
 *
 * FLOORS.
 *   • hardFloor230 — hard fail below this between two 230 V-class domains
 *     (LIVE↔NEUTRAL). This is the regression guard: the 0.382 mm pinch would
 *     have hard-failed here. IEC 62368-1:2014 Table 18 creepage at 250 V on
 *     material group III, for functional and basic insulation alike.
 *   • hardFloor115 — hard fail below this when either side is a 115 V-class (tap)
 *     domain. IEC creepage basis at ~115 V working voltage.
 *   • softTarget — a uniform, voltage-independent MANUFACTURING-comfort target
 *     (the repo's own ≥ 4 mm mains-spacing preference). Any cross-domain minimum
 *     below it that clears its hard floor is a soft warning, so the tightest
 *     approaches stay visible even when safe. Geometry-limited pairs (fixed by
 *     connector/footprint pitch or a doubly-walled channel) are silenced with
 *     reviewed geometry-envelope waivers in resources/dfm/waivers.yaml.
 *
 * BOUNDARY PHASES (added 2026-07-26). Domain-vs-domain spacing is only half the
 * creepage story: the other conductor is often not on the netlist at all. Two
 * further phases measure every mains-domain element against
 *   (a) each NPTH barrel — a mounting hole takes an earthed screw or a standoff
 *       a hand can reach, and
 *   (b) the board outline — the touchable perimeter of the assembly.
 * Both take hardFloor230 whatever the element's own voltage class: the far side
 * is potentially earth-referenced, so a 115 V tap gets no discount there. On the
 * 2026-07-26 board the tightest are LIVE→NPTH(−42,−32) 2.894 mm (RV1.pin1) and
 * LIVE→edge 3.200 mm (F1.pin1--RV1.pin1) — both clear the 2.5 mm floor and both
 * are left UNWAIVED, standing soft warnings, for the same reason as the 2.800 mm
 * L↔N minimum: they are the tightest approaches on the board and neither is
 * geometry-proven impossible to open up, which is what a copper waiver requires.
 */

export type VoltageClass = "230V" | "115V"

export interface DomainSeed {
  /** component refdes as written in the board .tsx (e.g. "CX1"). */
  component: string
  /** pin label/hint as the source_port carries it (e.g. "pin1", "pin3", "PRI_N"). */
  pin: string
}

export interface MainsDomain {
  /** short human id used in findings/messages (e.g. "LIVE"). */
  id: string
  voltageClass: VoltageClass
  /** one seed per net in the domain (a domain may span several nets). */
  seeds: DomainSeed[]
}

export interface MainsBoardConfig {
  /** hard floor (mm) between two 230 V-class domains — the L↔N regression guard. */
  hardFloor230: number
  /** hard floor (mm) when either domain in the pair is 115 V-class (a tap). */
  hardFloor115: number
  /** uniform soft-warning target (mm) for any cross-domain minimum. */
  softTarget: number
  domains: MainsDomain[]
}

export const MAINS_DOMAIN_CONFIG: Record<string, MainsBoardConfig> = {
  "power-supply": {
    hardFloor230: 2.5,
    hardFloor115: 1.3,
    softTarget: 4.0,
    domains: [
      {
        id: "LIVE",
        voltageClass: "230V",
        // raw-live (J1.pin1=F1.pin2) + fused-live (F1.pin1=CX1.pin2=RV1.pin1=T1.pin3).
        seeds: [
          { component: "J1", pin: "pin1" },
          { component: "F1", pin: "pin1" },
        ],
      },
      {
        id: "NEUTRAL",
        voltageClass: "230V",
        // neutral (J1.pin2=CX1.pin1=RV1.pin2=T1.pin6), incl. the hand-routed N-rail.
        seeds: [{ component: "J1", pin: "pin2" }],
      },
      {
        id: "TAP",
        voltageClass: "115V",
        // series-primary midpoint jumper (T1.pin5 ↔ T1.pin4).
        seeds: [{ component: "T1", pin: "pin4" }],
      },
    ],
  },
}
