"""The time budget is a hard limit: a server on this machine that trickles its answer, and the real transport."""
import datetime as dt
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import pytest

from pipeline.kilder import ecmwf, nve, nve_celler, sonde
from pipeline.kilder.nett import Feil, Nett, Svar
from pipeline.kilder.opptak import Opptak
from test_kilder_nve_celler import I_DAG, NA, Nve, celler, kl

BUDSJETT = 3
SLINGRING = 5
DRYPP = 15          # a trickled answer ends by itself after this long, so a broken limit fails the test and doesn't hang it


class Tjener(ThreadingHTTPServer):
    """The first `gode` requests are answered by `svar(metode, path, headers, data)`, the rest send a byte each 0.2 s."""

    daemon_threads = True
    block_on_close = False

    def __init__(self, svar, gode=0, deretter_godt=False, lengde=True):
        super().__init__(("127.0.0.1", 0), Behandler)
        self.svar, self.gode, self.deretter_godt, self.lengde = svar, gode, deretter_godt, lengde
        self.antall, self.laas, self.stopp = 0, threading.Lock(), threading.Event()
        self.url = f"http://127.0.0.1:{self.server_port}"

    def __enter__(self):
        threading.Thread(target=self.serve_forever, args=(0.05,), daemon=True).start()
        return self

    def __exit__(self, *a):
        self.stopp.set()
        self.shutdown()
        self.server_close()

    def handle_error(self, request, client_address):
        pass            # the client hangs up on purpose


class Behandler(BaseHTTPRequestHandler):
    def do_GET(self):
        s = self.server
        kropp = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        with s.laas:
            nr, s.antall = s.antall, s.antall + 1
        godt = nr >= 1 if s.deretter_godt else nr < s.gode
        if godt:
            r = s.svar(self.command, self.path, dict(self.headers), json.loads(kropp) if kropp else None)
            self.send_response(r.status)
            self.send_header("Content-Length", str(len(r.content)))
            self.end_headers()
            self.wfile.write(r.content)
            return
        self.send_response(200)
        if s.lengde:
            self.send_header("Content-Length", "1000000")
        self.end_headers()
        start = time.monotonic()
        while time.monotonic() - start < DRYPP and not s.stopp.wait(0.2):
            self.wfile.write(b"x")
            self.wfile.flush()

    do_POST = do_GET

    def log_message(self, *a):
        pass


def ok(*_):
    return Svar(200, b"hele svaret")


def tidtatt(f):
    start = time.monotonic()
    ut = f()
    return ut, time.monotonic() - start


@pytest.mark.parametrize("lengde", [True, False])
def test_a_trickling_answer_is_dropped_when_the_budget_is_used_up(lengde):
    with Tjener(ok, lengde=lengde) as t:
        nett = Nett(frist={"ecmwf": BUDSJETT})

        def hent():
            with pytest.raises(Feil):               # never half a body as an answer, also without Content-Length
                nett.hent("ecmwf", "GET", t.url, timeout=90, pause=0.1)

        _, brukt = tidtatt(hent)
    assert brukt <= BUDSJETT + SLINGRING


def test_one_slow_connection_is_dropped_at_the_cap_and_asked_again():
    with Tjener(ok, deretter_godt=True) as t:
        svar, brukt = tidtatt(lambda: Nett(tak=1).hent("ecmwf", "GET", t.url, pause=0.1))
    assert svar.content == b"hele svaret" and t.antall == 2 and brukt < 1 + SLINGRING


def test_ecmwf_keeps_its_budget_and_what_it_got(tmp_path, monkeypatch):
    opptak = Opptak(Path(__file__).resolve().parents[1] / "fixtures" / "pipeline")
    def svar(metode, sti, hode, data):
        return opptak(metode, ecmwf.S3 + sti[3:], headers=hode)      # sti is /s3/... or /dat/... ; S3 is patched

    na, i_dag = dt.datetime(2026, 12, 31, 15, 45, tzinfo=dt.timezone.utc), dt.date(2026, 12, 31)
    with Tjener(svar, gode=20) as t:
        monkeypatch.setattr(ecmwf, "S3", f"{t.url}/s3")
        monkeypatch.setattr(ecmwf, "VERTER", (f"{t.url}/s3", f"{t.url}/dat"))
        (vaer, st), brukt = tidtatt(lambda: ecmwf.hent(Nett(frist={"ecmwf": BUDSJETT}), tmp_path, na, i_dag))
        assert t.antall > 20                                     # it did reach the trickle
    assert brukt <= BUDSJETT + SLINGRING and not st["ok"]
    lagret = list(tmp_path.rglob("??????????.npz"))             # one file of fields per run (ecmwf.Lager)
    assert lagret and all(len(np.load(f)["nokler"]) for f in lagret)


def test_the_cells_keep_their_budget_and_what_they_got(tmp_path, monkeypatch):
    monkeypatch.setattr(nve, "BOLK", 2)                          # 5 cells: 3 batches per theme
    nede = Nve()

    def svar(metode, sti, hode, data):
        return nede(metode, sonde.GTS_URL, data=data)      # the patched address

    t0 = kl(NA)
    with Tjener(svar, gode=4) as t:
        monkeypatch.setattr(sonde, "GTS_URL", t.url)
        nett = Nett(frist={"nve-celler": BUDSJETT})
        (sett, melding), brukt = tidtatt(lambda: nve_celler.hent(nett, tmp_path, celler(), t0.date(), t0))
    assert brukt <= BUDSJETT + SLINGRING
    assert sett is None and melding.startswith("4 of ")
    ferdig = [np.load(f) for f in (tmp_path / "celler" / "ny").glob("*.ferdig.npy")]
    assert sum(int(f.sum()) for f in ferdig) == 4 and I_DAG == t0.date()
