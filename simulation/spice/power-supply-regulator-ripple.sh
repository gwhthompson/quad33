#!/usr/bin/env bash
# Runs the power supply's regulator ripple deck, power-supply-regulator-ripple.cir, which the acceptance
# gate skips because it is a template: its @FREQ@ and @TSTEP@ tokens are filled in here for
# 100 Hz and 1 kHz, each run is checked for a failed solve, and scripts/post_psrr_tran.py then
# prints the TPS7A4700 model's ripple rejection at each frequency.
#
# Usage: simulation/spice/power-supply-regulator-ripple.sh
# Exit: 0 when every run solved, 1 when one failed.

set -uo pipefail

NGSPICE="${NGSPICE:-$(command -v ngspice || true)}"
if [ -z "$NGSPICE" ]; then echo "ngspice not found on PATH" >&2; exit 2; fi
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
DECK="power-supply-regulator-ripple.cir"
FREQS=(100 1000)
FAIL_PATTERNS='Singular matrix|singular matrix|Timestep too small|timestep too small|doAnalyses: TRAN failed|DC solution failed|did not converge|operating point could not be simulated'

WORK="$(mktemp -d)"
FAIL=0
for freq in "${FREQS[@]}"; do
  tstep="10u"
  [[ $freq -gt 1000 ]] && tstep="1u"
  tmp="$WORK/psrr_${freq}.cir"
  log="$WORK/psrr_${freq}.log"
  sed -e "s|@FREQ@|$freq|g" -e "s|@TSTEP@|$tstep|g" "$SCRIPT_DIR/$DECK" > "$tmp"
  (cd "$SCRIPT_DIR" && "$NGSPICE" -b "$tmp" > "$log" 2>&1)
  if [[ $? -ne 0 ]] || grep -qE "$FAIL_PATTERNS" "$log"; then
    printf "  %-6s FAIL (log %s)\n" "${freq}Hz" "$log"
    FAIL=1
  else
    printf "  %-6s solved\n" "${freq}Hz"
  fi
done

(cd "$REPO_ROOT" && uv run python scripts/post_psrr_tran.py "${FREQS[@]}")
exit $FAIL
