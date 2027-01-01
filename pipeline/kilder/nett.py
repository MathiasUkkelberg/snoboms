"""Every network call of the pipeline goes through `Nett.hent`: User-Agent, time-out, back-off, parallel limits and a time
budget per source, so a source that hangs can't take the run past the workflow's 12 minutes. ECMWF's budget is large
because a GitHub runner far from Europe gets about 0.8 MB/s: 300 s was 514 requests on 31 December 2026, and a new run
needs about 500 fields. The sources are fetched at the same time (kjor.py), so it is the largest budget (7.5 min), not
their sum, that has to fit inside the 12 minutes together with the model and the set-up.

The budget is a hard limit. `timeout` in requests only counts silence between bytes, so an answer that trickles would go
on for ever. Every request therefore also gets a deadline, `tak`: TAK seconds or what is left of the budget, whichever is
less. At the deadline the connection is shut down and the request counts as a Nettfeil (so it is retried while there is
time). Not covered: connecting (at most KOBLE s more) and status line and headers that themselves trickle.

The transport underneath can be replaced. `Nett(transport=...)` serves recorded answers (opptak.py), and `brudd`
breaks one source on purpose for the drill: {"nve-gts": "500" | "tidsavbrudd" | "soppel" | "tom"}, live or recorded.
"""
from __future__ import annotations

import json
import random
import threading
import time
from dataclasses import dataclass, field

import requests

UA = "snoboms (+https://github.com/MathiasUkkelberg/snoboms)"
PARALLELT = {"nve-gts": 6, "ecmwf": 3, "varsom": 4, "regobs": 1, "nve-celler": 6}
FRIST = {"nve-gts": 120, "ecmwf": 450, "varsom": 60, "regobs": 120, "nve-celler": 330}  # seconds per source and run, from its first request
# The terrain cells ask the same host as nve-gts: one shared queue, so never more than 6 at NVE. Own budget and counters.
SAMME_KO = {"nve-celler": "nve-gts"}
KOBLE = 10                                               # seconds to connect
TAK = 90    # seconds for one whole request: the largest (8 MB, ECMWF) then needs 0.09 MB/s
PROV_IGJEN = (429, 500, 502, 503, 504)
BRUDD = ("500", "tidsavbrudd", "soppel", "tom")


class Feil(Exception):
    """A failure with a message that is safe to print: never a part of an answer."""


class Nettfeil(Exception):
    """The transport got no answer at all (time-out, refused)."""


@dataclass
class Svar:
    status: int
    content: bytes = b""
    headers: dict = field(default_factory=dict)

    @property
    def text(self) -> str:
        return self.content.decode("utf-8", "replace")

    def json(self):
        try:
            return json.loads(self.content)
        except ValueError:
            raise Feil("the answer is not JSON") from None


class Direkte:
    """The live transport: one requests session per thread."""

    def __init__(self):
        self._local = threading.local()

    def __call__(self, metode: str, url: str, *, headers=None, data=None, timeout: float = 60,
                 tak: float = TAK) -> Svar:
        """`timeout`: longest silence. `tak`: longest time from the request is sent until the whole body is here."""
        if not hasattr(self._local, "s"):
            self._local.s = requests.Session()
            self._local.s.headers["User-Agent"] = UA
        hode = dict(headers or {})
        if data is not None:
            hode["Content-Type"] = "application/json"
        slutt = time.monotonic() + tak
        brutt = threading.Event()
        try:
            r = self._local.s.request(metode, url, headers=hode, timeout=(min(KOBLE, timeout), timeout), stream=True,
                                      data=None if data is None else json.dumps(data))

            def bryt():
                brutt.set()
                try:
                    r.raw.shutdown()        # wakes a read that is waiting (urllib3 >= 2.3)
                except (OSError, ValueError, RuntimeError):
                    pass                    # the connection is already gone

            vakt = threading.Timer(max(0.0, slutt - time.monotonic()), bryt)
            vakt.daemon = True
            vakt.start()
            try:
                innhold = r.content
            finally:
                vakt.cancel()
                vakt.join()                 # so that it can't shut down the next request's connection
        except (requests.RequestException, OSError, ValueError) as e:
            raise Nettfeil("deadline" if brutt.is_set() else type(e).__name__) from None
        if brutt.is_set():                  # also when the read ended "well": without a length, half a body looks whole
            r.close()
            raise Nettfeil("deadline")
        return Svar(r.status_code, innhold, dict(r.headers))


def _odelagt(art: str) -> Svar:
    if art == "tidsavbrudd":
        raise Nettfeil("ConnectTimeout")
    if art == "500":
        return Svar(500, b"<html><body>Internal Server Error</body></html>")
    if art == "soppel":
        return Svar(200, b'<!doctype html><title>Vedlikehold</title>\x00{"a":')
    return Svar(200, b"")


class Nett:
    def __init__(self, transport=None, brudd: dict[str, str] | None = None, sov=None, klokke=time.monotonic,
                 frist: dict[str, float] | None = None, tak: float = TAK):
        self.tak = tak
        self.frist = FRIST | (frist or {})
        ukjent = {k: v for k, v in (brudd or {}).items() if k not in PARALLELT or v not in BRUDD}
        if ukjent:
            raise ValueError(f"unknown brudd: {ukjent}; sources {list(PARALLELT)}, kinds {list(BRUDD)}")
        self.transport = transport or Direkte()
        self.brudd = dict(brudd or {})
        # No waiting between retries against recordings or a source broken on purpose.
        self.sov = sov or ((lambda _: None) if transport else time.sleep)
        self.klokke = klokke
        self.slutt: dict[str, float] = {}                # per source, set at its first request
        self.kall = {k: 0 for k in PARALLELT}
        self.byte = {k: 0 for k in PARALLELT}
        self._laas = threading.Lock()
        self._plass = {k: threading.BoundedSemaphore(n) for k, n in PARALLELT.items()}
        self._plass |= {k: self._plass[v] for k, v in SAMME_KO.items()}

    def igjen(self, kilde: str) -> float:
        """Seconds left of the source's budget."""
        with self._laas:
            slutt = self.slutt.setdefault(kilde, self.klokke() + self.frist[kilde])
        return slutt - self.klokke()

    def hent(self, kilde: str, metode: str, url: str, *, forsok: int = 3, timeout: float = 60, pause: float = 2.0,
             headers=None, data=None, endelig=None) -> Svar:
        """An answer that is not worth retrying is returned as it is (the caller judges the status).
        `endelig(svar)` marks a 5xx that must not be retried. Raises Feil when the attempts or the source's time run out."""
        grunn = "no attempt"
        for k in range(forsok):
            vent = pause * 2 ** k * random.uniform(0.75, 1.25)  # jitter: don't retry in step with others
            try:
                with self._plass[kilde]:
                    rest = self.igjen(kilde)             # asked inside the queue: waiting for a turn costs time too
                    if rest <= 0:
                        raise Feil(f"out of time ({self.frist[kilde]:.0f} s), last: {grunn}")
                    tak = min(self.tak, rest)            # also the silence before the first byte
                    if kilde in self.brudd:
                        svar = _odelagt(self.brudd[kilde])
                    else:
                        svar = self.transport(metode, url, headers=headers, data=data,
                                              timeout=min(timeout, tak), tak=tak)
            except Nettfeil as e:
                grunn = str(e)
            else:
                with self._laas:
                    self.kall[kilde] += 1
                    self.byte[kilde] += len(svar.content)
                if svar.status not in PROV_IGJEN or (endelig and endelig(svar)):
                    return svar
                grunn = f"HTTP {svar.status}"
                ra = str(svar.headers.get("Retry-After", ""))
                if ra.isdigit():
                    vent = min(30, int(ra))
            if k + 1 < forsok and kilde not in self.brudd:
                self.sov(max(0.0, min(vent, self.igjen(kilde))))
        raise Feil(f"{grunn} after {forsok} attempts")
