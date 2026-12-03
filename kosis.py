"""통계청 KOSIS 오픈API: 국토교통부 미분양주택현황 (시·군·구, 월별).

- DT_MLTM_2082 시·군·구별 미분양현황 (2000.01~)
- DT_MLTM_5328 공사완료후(준공 후) 미분양현황 (2007.01~)

결과 키는 'KB 부동산 탭의 시·도 이름' 또는 '시·도/시군구 이름' (예: '대구광역시', '대구광역시/수성구').
화면(JS)에서 KB 지역 키에 맞춘다.

2026.07부터 광주·전남은 '전남광주' 아래에 함께 나오지만 시·군·구는 따로 나오므로,
광주광역시 = 광주 5개 구의 합, 전라남도 = 나머지 시·군의 합 으로 계산해 섞이지 않게 잇는다.
"""
from __future__ import annotations

import json
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date

from sources import SourceError

URL = "https://kosis.kr/openapi/Param/statisticsParameterData.do"
ORG = "116"
SIDO = {"전국": "전국", "서울": "서울특별시", "부산": "부산광역시", "대구": "대구광역시", "인천": "인천광역시",
        "광주": "광주광역시", "대전": "대전광역시", "울산": "울산광역시", "세종": "세종특별자치시", "경기": "경기도",
        "강원": "강원특별자치도", "충북": "충청북도", "충남": "충청남도", "전북": "전북특별자치도", "전남": "전라남도",
        "경북": "경상북도", "경남": "경상남도", "제주": "제주특별자치도", "전남광주": "전남광주"}
GWANGJU_GU = {"동구", "서구", "남구", "북구", "광산구"}
TOTAL = {"계", "합계"}

# (화면 키, 통계표, 시도 분류ID, 시군구 분류ID, 시작, 추가 고정 분류 {objL3: 코드, ...})
TABLES = [
    ("unsold", "DT_MLTM_2082", "13102871087A", "13102871087B", "200001", {}),
    ("unsold_done", "DT_MLTM_5328", "13102871088A", "13102871088B", "200701",
     {"objL3": "13102871088C.0001", "objL4": "13102871088D.0001"}),  # 부문 계, 규모 계
]


def _get(params: dict) -> list:
    q = urllib.parse.urlencode({**params, "method": "getList", "format": "json", "jsonVD": "Y"})
    try:
        with urllib.request.urlopen(f"{URL}?{q}", timeout=90) as r:
            data = json.loads(r.read().decode("utf-8"))
    except Exception as e:  # noqa: BLE001
        raise SourceError(f"KOSIS 접속 실패: {type(e).__name__}") from None
    if isinstance(data, dict):  # 오류는 {err, errMsg}
        raise SourceError(f"KOSIS {data.get('err')}: {str(data.get('errMsg', ''))[:120]}")
    return data


def _num(v):
    try:
        return float(str(v).replace(",", ""))
    except ValueError:
        return None


WINDOW_YEARS = 7  # 한 번 요청에 받는 기간 (시군구 220여 개 × 84개월 < 4만 칸)


def _windows(start: str, end: str):
    y0, m0, y1, m1 = int(start[:4]), int(start[4:]), int(end[:4]), int(end[4:])
    a = y0 * 12 + m0 - 1
    b = y1 * 12 + m1 - 1
    while a <= b:
        e = min(a + WINDOW_YEARS * 12 - 1, b)
        yield f"{a // 12}{a % 12 + 1:02d}", f"{e // 12}{e % 12 + 1:02d}"
        a = e + 1


def fetch_table(key: str, tbl: str, sido_cls: str, sgg_cls: str, start: str, fixed: dict,
                today: date | None = None) -> dict:
    """{'대구광역시': {month_no: 값}, '대구광역시/수성구': {...}, ...} (month_no: 1986.01=0)."""
    today = today or date.today()
    out: dict[str, dict[int, float]] = defaultdict(dict)
    jn_parts: dict[str, dict[int, float]] = defaultdict(dict)   # 전남광주 시군구 → 광주/전남 합계용
    # 시도마다 따로 요청 (KOSIS는 한 번에 받을 수 있는 칸 수가 정해져 있음)
    rows = []
    for i in range(1, 20):
        sido_code = f"{sido_cls}.{i:04d}"
        for a, b in _windows(start, today.strftime("%Y%m")):
            try:
                rows += _get({"apiKey": key, "orgId": ORG, "tblId": tbl, "itmId": "ALL", "objL1": sido_code,
                              "objL2": "ALL", **fixed, "prdSe": "M", "startPrdDe": a, "endPrdDe": b})
            except SourceError as e:
                if "30" in str(e)[:9]:   # 30: 데이터 없음 (그 기간에 해당 시도 자료 없음)
                    continue
                raise
    if True:
        for r in rows:
            sido = SIDO.get(str(r.get("C1_NM", "")).strip())
            sgg = str(r.get("C2_NM", "")).strip()
            v, prd = _num(r.get("DT")), str(r.get("PRD_DE", ""))
            if not sido or v is None or len(prd) != 6:
                continue
            m = (int(prd[:4]) - 1986) * 12 + int(prd[4:]) - 1
            if sido == "전남광주":
                if sgg and sgg not in TOTAL:
                    top = "광주광역시" if sgg in GWANGJU_GU else "전라남도"
                    out[f"{top}/{sgg}"][m] = v
                    jn_parts[top][m] = jn_parts[top].get(m, 0) + v
                continue
            out[sido if sgg in TOTAL or not sgg else f"{sido}/{sgg}"][m] = v
    # 광주·전남 시도 합계가 끊긴 달은 시군구 합으로 채운다
    for top, months in jn_parts.items():
        for m, v in months.items():
            out[top].setdefault(m, v)
    return out


def pack(d: dict[int, float]) -> list:
    lo, hi = min(d), max(d)
    return [lo, [d.get(m) for m in range(lo, hi + 1)]]


def unpack(p: list) -> dict[int, float]:
    st, vals = p
    return {st + i: v for i, v in enumerate(vals) if v is not None}


def fetch_unsold(key: str, prev: dict | None = None, today: date | None = None) -> dict:
    """{'unsold': {지역: [시작월, [값...]]}, 'unsold_done': {...}}

    prev(이전 결과)가 있으면 최근 2년치만 새로 받아 덮어쓴다 (과거 값은 그대로, 수정분은 반영).
    """
    today = today or date.today()
    res = {}
    for sid, tbl, sido_cls, sgg_cls, start, fixed in TABLES:
        old = (prev or {}).get(sid)
        recent = f"{today.year - 2}{today.month:02d}"
        data = fetch_table(key, tbl, sido_cls, sgg_cls, max(start, recent) if old else start, fixed, today)
        if not data:
            raise SourceError(f"KOSIS {tbl}: 자료가 비어 있음")
        merged = {k: unpack(v) for k, v in (old or {}).items()}
        for k, months in data.items():
            merged.setdefault(k, {}).update(months)
        res[sid] = {k: pack(v) for k, v in merged.items() if v}
    return res
