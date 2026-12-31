"""How far NVE's data reaches after this run, for the workflow summary (morning against evening, open from Phase 0).
Reads the pipeline's own cache and meta.json. No network."""
import datetime as dt
import json
from pathlib import Path

import numpy as np

ROT = Path(__file__).resolve().parents[1]


def main() -> None:
    na = dt.datetime.now(dt.timezone.utc)
    print(f"### NVE reach, run at {na:%Y-%m-%d %H:%M} UTC")
    meta = ROT / "data" / "meta.json"
    if meta.exists():
        st = next(k for k in json.loads(meta.read_text(encoding="utf-8"))["kilder"] if k["id"] == "nve-gts")
        print(f"nve-gts ok: {st['ok']}, hentet {st['hentet']}{'' if st['ok'] else ', ' + str(st['feil'])}")
    fil = ROT / ".cache" / "kilder" / "nve.npz"
    if not fil.exists():
        print("no NVE data")
        return
    with np.load(fil, allow_pickle=False) as z:
        start, i_dag = dt.date.fromisoformat(str(z["start"])), dt.date.fromisoformat(str(z["i_dag"]))
        print(f"\nData as of the fetch for {i_dag}\n\n| theme | last label | days ahead | cells with it |\n|---|---|---|---|")
        for navn in z.files:
            if not navn.startswith("tema_"):
                continue
            har = np.isfinite(z[navn])
            dager = np.flatnonzero(har.any(axis=0))
            if not len(dager):
                print(f"| {navn[5:]} | none | | 0 |")
                continue
            siste = start + dt.timedelta(int(dager[-1]))
            print(f"| {navn[5:]} | {siste} | +{(siste - i_dag).days} | {int(har[:, dager[-1]].sum())}/{len(har)} |")


if __name__ == "__main__":
    main()
