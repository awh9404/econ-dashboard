"""한국은행 ECOS / 미국 FRED API 호출."""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date

from calc import Series

TIMEOUT = 30          # 연결·한 번 읽기 제한(초)
REQUEST_DEADLINE = 60  # 요청 하나 전체 제한(초): 서버가 응답을 아주 느리게 흘려보내도 여기서 끊는다
UA = "econ-dashboard/1.0 (personal use)"


class SourceError(Exception):
    pass


def _get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        deadline = time.monotonic() + REQUEST_DEADLINE
        chunks = []
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            while chunk := r.read(65536):
                chunks.append(chunk)
                if time.monotonic() > deadline:
                    raise SourceError(f"응답이 너무 느림({REQUEST_DEADLINE}초 초과)")
        return json.loads(b"".join(chunks).decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")
        try:
            msg = json.loads(body).get("error_message", body)
        except ValueError:
            msg = body
        raise SourceError(f"HTTP {e.code}: {msg[:200]}") from None
    except urllib.error.URLError as e:
        raise SourceError(f"접속 실패: {e.reason}") from None
    except TimeoutError:
        raise SourceError("응답 시간 초과") from None


# ── ECOS ────────────────────────────────────────────────────────────
ECOS_BASE = "https://ecos.bok.or.kr/api"
ECOS_PAGE = 10_000


def _ecos_period(freq: str, d: date) -> str:
    if freq == "D":
        return d.strftime("%Y%m%d")
    if freq == "M":
        return d.strftime("%Y%m")
    if freq == "Q":
        return f"{d.year}Q{(d.month - 1) // 3 + 1}"
    raise ValueError(freq)


def _ecos_date(freq: str, t: str) -> str:
    if freq == "D":
        return f"{t[:4]}-{t[4:6]}-{t[6:8]}"
    if freq == "M":
        return f"{t[:4]}-{t[4:6]}-01"
    if freq == "Q":
        q = int(t[5])
        return f"{t[:4]}-{(q - 1) * 3 + 1:02d}-01"
    raise ValueError(freq)


def fetch_ecos(key: str, stat: str, freq: str, item: str, start: date, end: date) -> Series:
    out: Series = []
    s = 1
    while True:
        parts = ["StatisticSearch", key, "json", "kr", s, s + ECOS_PAGE - 1, stat, freq,
                 _ecos_period(freq, start), _ecos_period(freq, end), *item.split("/")]
        url = ECOS_BASE + "/" + "/".join(urllib.parse.quote(str(p), safe="") for p in parts)
        data = _get_json(url)
        if "StatisticSearch" not in data:
            res = data.get("RESULT", {})
            if res.get("CODE") == "INFO-200":  # 데이터 없음
                break
            raise SourceError(f"ECOS {res.get('CODE')}: {res.get('MESSAGE', '')[:200]}")
        body = data["StatisticSearch"]
        for r in body["row"]:
            v = (r.get("DATA_VALUE") or "").replace(",", "").strip()
            if v and v not in ("-", "."):
                out.append((_ecos_date(freq, r["TIME"]), float(v)))
        if s + ECOS_PAGE - 1 >= body["list_total_count"]:
            break
        s += ECOS_PAGE
    out.sort()
    return out


# ── FRED ────────────────────────────────────────────────────────────
FRED_URL = "https://api.stlouisfed.org/fred/series/observations"


def fetch_fred(key: str, series_id: str, start: date) -> Series:
    q = urllib.parse.urlencode({
        "series_id": series_id, "api_key": key, "file_type": "json",
        "observation_start": start.isoformat(),
    })
    data = _get_json(f"{FRED_URL}?{q}")
    out: Series = []
    for o in data.get("observations", []):
        if o["value"] not in (".", ""):
            out.append((o["date"], float(o["value"])))
    return out
