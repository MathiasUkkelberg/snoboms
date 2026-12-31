"""Rebuilds params.json from the frozen history, winters 24/25 and 25/26 (never December 2026).

    python -m pipeline.modell.tilpass            # writes params.json
    python -m pipeline.modell.tilpass --sjekk    # writes nothing, exits 1 if the file would change

Command only. In code: `from pipeline.modell import tilpass` (the function). Importing this file would hide that function.
"""
import json
import sys
from pathlib import Path

if __name__ != "__main__":
    raise ImportError("pipeline.modell.tilpass is a command; use `from pipeline.modell import tilpass`")

from pipeline.modell.tilpasning import PARAMS_FIL, tilpass, treningsrader

HISTORIKK = Path(__file__).resolve().parents[2] / "tests/fixtures/historikk/nve_history_obs.json.gz"

rader = treningsrader(HISTORIKK, ("2024-11-01", "2025-11-01"))
modell = tilpass(rader)
tekst = json.dumps(modell, indent=1, ensure_ascii=False) + "\n"
if "--sjekk" in sys.argv:
    lik = PARAMS_FIL.read_text(encoding="utf-8") == tekst
    print(f"{modell['versjon']}: {len(rader)} rows, params.json is {'identical' if lik else 'DIFFERENT'}")
    sys.exit(0 if lik else 1)
PARAMS_FIL.write_text(tekst, encoding="utf-8")
print(f"{modell['versjon']}: {len(rader)} rows, wrote {PARAMS_FIL}")
