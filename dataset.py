"""원자료 수집(+캐시) → 화면용 데이터 만들기."""
from __future__ import annotations

import json
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path

import calc
import sample
from indicators import FULL_START, RAW, START, SURVEY_GROUPS
from sources import SourceError, fetch_ecos, fetch_fred

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / "cache" / "data.json"
_lock = threading.Lock()
VERBOSE = bool(os.environ.get("GITHUB_ACTIONS"))  # GitHub에서는 지표별 진행 상황을 기록
CACHE_VERSION = 12  # 지표 구성이 바뀌면 올려서 예전 캐시를 버린다


# ── 수집 ────────────────────────────────────────────────────────────
def _fetch_one(spec: dict, keys: dict, today: date, tries: int = 3):
    """ECOS가 가끔 일시적으로 빈 응답을 주므로 몇 번 다시 시도한다."""
    for i in range(tries):
        try:
            return _fetch_once(spec, keys, today)
        except SourceError:
            if i == tries - 1:
                raise
            time.sleep(1.5 * (i + 1))


def _fetch_once(spec: dict, keys: dict, today: date):
    start = FULL_START if spec.get("full") else spec.get("start", START)
    if spec["source"] == "ecos":
        pts = fetch_ecos(keys["ecos"], spec["stat"], spec["freq"], spec["item"], start, today)
    else:
        pts = fetch_fred(keys["fred"], spec["series_id"], start)
    if spec.get("factor"):
        pts = calc.scale(pts, spec["factor"])
    if not pts:
        raise SourceError("데이터가 비어 있음")
    return pts


def collect(config: dict, prev: dict | None, today: date | None = None) -> dict:
    """모든 원자료를 받아 캐시 구조로 반환. 실패한 항목은 이전 캐시 → 샘플 순으로 대체."""
    today = today or date.today()
    keys = {"ecos": (config.get("ecos_api_key") or "").strip(),
            "fred": (config.get("fred_api_key") or "").strip()}
    prev_raw = (prev or {}).get("raw", {})
    prev_sample = set((prev or {}).get("sample_ids", []))
    fake = sample.generate(today)

    raw, sample_ids, errors = {}, [], []
    jobs = {}
    with ThreadPoolExecutor(max_workers=4) as ex:
        for sid, spec in RAW.items():
            if keys[spec["source"]]:
                jobs[sid] = ex.submit(_fetch_one, spec, keys, today)
        for sid, spec in RAW.items():
            if sid not in jobs:
                raw[sid] = fake[sid]
                sample_ids.append(sid)
                continue
            t0 = time.time()
            try:
                raw[sid] = jobs[sid].result()
                if VERBOSE:
                    print(f"  받음 {sid}: {len(raw[sid])}개 ({time.time() - t0:.1f}초 대기)", flush=True)
            except Exception as e:  # noqa: BLE001 — 어떤 실패든 화면은 계속 보여준다
                msg = str(e) if isinstance(e, SourceError) else f"{type(e).__name__}: {e}"
                errors.append({"id": sid, "name": spec["name"], "message": msg})
                if sid in prev_raw and sid not in prev_sample:
                    raw[sid] = prev_raw[sid]
                else:
                    raw[sid] = fake[sid]
                    sample_ids.append(sid)
    return {"fetched_at": time.time(), "raw": raw, "sample_ids": sample_ids, "errors": errors}


def load_cache() -> dict | None:
    try:
        return json.loads(CACHE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def save_cache(c: dict) -> None:
    CACHE.parent.mkdir(exist_ok=True)
    tmp = CACHE.with_suffix(".tmp")
    tmp.write_text(json.dumps(c, ensure_ascii=False), encoding="utf-8")
    tmp.replace(CACHE)


def get(config: dict, force: bool = False) -> dict:
    """캐시가 오래됐거나(force 포함) 키 상태가 바뀌었으면 새로 받는다."""
    with _lock:
        cache = load_cache()
        hours = float(config.get("cache_hours", 6))
        has_keys = bool((config.get("ecos_api_key") or "").strip()), bool((config.get("fred_api_key") or "").strip())
        stale = (cache is None or force
                 or time.time() - cache.get("fetched_at", 0) > hours * 3600
                 or tuple(cache.get("has_keys", (False, False))) != has_keys
                 or cache.get("version") != CACHE_VERSION)
        if stale:
            cache = collect(config, cache if (cache or {}).get("version") == CACHE_VERSION else None)
            cache["has_keys"] = has_keys
            cache["version"] = CACHE_VERSION
            save_cache(cache)
        return build(cache)


def load_patch(path: Path) -> dict[str, float]:
    """'YYYY-MM,값' 형식 CSV(# 주석 허용) → {'YYYY-MM-01': 값}. 파일이 없으면 빈 dict."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return {}
    out = {}
    for ln in lines:
        if not ln.strip() or ln.startswith("#") or ln.startswith("month"):
            continue
        m, v = ln.split(",")
        out[m.strip() + "-01"] = float(v)
    return out


# ── 화면용 데이터 ────────────────────────────────────────────────────
def _meta(sid: str) -> dict:
    s = RAW[sid]
    return {"name": s["name"], "unit": s["unit"], "freq": s["freq"],
            "source": {"ecos": "한국은행 ECOS", "fred": "FRED"}[s["source"]]}


def build(cache: dict, today: date | None = None) -> dict:
    today = today or date.today()
    raw, sample_ids = cache["raw"], set(cache.get("sample_ids", []))
    out: dict[str, dict] = {}

    def put(sid, points, meta, deps):
        out[sid] = {**meta, "sample": any(d in sample_ids for d in deps),
                    "points": [[d, v] for d, v in points]}

    for sid in ("kr_base_rate", "kr_usdkrw", "kr_ktb10", "kr_fx_reserves", "kr_mortgage",
                "kr_usdkrw_m_long", "kr_fx_reserves_long",
                "us_fed_upper", "us_fed_lower", "us_ust10"):
        put(sid, raw[sid], _meta(sid), [sid])

    base_m = calc.monthly_average_step(raw["kr_base_rate_long"])
    put("kr_base_rate_m", base_m, {**_meta("kr_base_rate"), "name": "기준금리(월평균)", "freq": "M"},
        ["kr_base_rate_long"])
    put("kr_mortgage_spread", calc.diff(raw["kr_mortgage"], base_m),
        {"name": "주담대 가산금리", "unit": "%p", "freq": "M", "source": "한국은행 ECOS (계산)"},
        ["kr_mortgage", "kr_base_rate_long"])

    calc_src = "한국은행 ECOS (계산)"
    put("m1_yoy", calc.yoy(raw["m1_nsa"]),
        {"name": "M1 전년동월비(원계열)", "unit": "%", "freq": "M", "source": calc_src}, ["m1_nsa"])
    put("m1_mom", calc.mom(raw["m1_sa"]),
        {"name": "M1 전월비(계절조정)", "unit": "%", "freq": "M", "source": calc_src}, ["m1_sa"])
    for basis, label in (("new", "신 M2"), ("old", "구 M2")):
        nsa, sa = f"m2_nsa_{basis}", f"m2_sa_{basis}"
        put(f"m2_yoy_{basis}", calc.yoy(raw[nsa]),
            {"name": f"{label} 전년동월비(원계열)", "unit": "%", "freq": "M", "source": calc_src}, [nsa])
        put(f"m2_mom_{basis}", calc.mom(raw[sa]),
            {"name": f"{label} 전월비(계절조정)", "unit": "%", "freq": "M", "source": calc_src}, [sa])

    # ── M1/M2 비율 (평잔 원계열)
    put("m1m2_new", calc.ratio_pct(raw["m1_nsa"], raw["m2_nsa_new"]),
        {"name": "M1/신 M2 비율", "unit": "%", "freq": "M", "source": calc_src}, ["m1_nsa", "m2_nsa_new"])
    # 장기(구 M2): 1986.01~2004.09 과거 통계 + 2004.10~ 현재 통계(M1/구 M2). 보정 없이 그대로 잇는다.
    hist = calc.ratio_pct(raw["m1_nsa_hist"], raw["m2_nsa_hist"])
    cur = calc.ratio_pct(raw["m1_nsa"], raw["m2_nsa_old"])
    break_at = calc.shift_month(calc.month_key(hist[-1][0]), 1) + "-01" if hist else None
    long_ = [p for p in hist] + [p for p in cur if break_at is None or p[0] >= break_at]
    # 2004.10~2007.03: 예전 기준 M1(MMF 일부 포함)이 ECOS에 없어 참고 그래프에서 읽은 값으로 채운다
    patch = load_patch(ROOT / "data" / "m1m2_old_2004_2007.csv")
    patched = None
    if patch:
        long_ = [(d, patch.get(d, v)) for d, v in long_]
        patched = [min(patch), max(patch)]
        break_at = calc.shift_month(calc.month_key(patched[1]), 1) + "-01"
    put("m1m2_long", long_,
        {"name": "M1/구 M2 비율", "unit": "%", "freq": "M", "source": calc_src, "break_at": break_at,
         "patched": patched},
        ["m1_nsa", "m2_nsa_old", "m1_nsa_hist", "m2_nsa_hist"])
    # 장기(신 M2): 신 M2는 2003.10부터만 있으므로 그 전은 같은 과거 통계(1986.01~2003.09)로 잇는다.
    new = calc.ratio_pct(raw["m1_nsa"], raw["m2_nsa_new"])
    nb = new[0][0] if new else None
    put("m1m2_long_new", [p for p in hist if nb is None or p[0] < nb] + new,
        {"name": "M1/신 M2 비율", "unit": "%", "freq": "M", "source": calc_src, "break_at": nb},
        ["m1_nsa", "m2_nsa_new", "m1_nsa_hist", "m2_nsa_hist"])
    put("kr_house_seoul_apt", raw["kr_house_seoul_apt"],
        {**_meta("kr_house_seoul_apt"), "source": "한국은행 ECOS (KB국민은행)"}, ["kr_house_seoul_apt"])

    for g in SURVEY_GROUPS:
        for kind in ("attitude", "risk", "demand"):
            sid = f"svy_{kind}_{g}"
            meta = _meta(sid)
            # 분기 말일이 오늘 이후인 분기 = 아직 끝나지 않은 분기 → 전망치
            fc = next((d for d, _ in raw[sid] if _q_last_day(d) > today), None)
            put(sid, raw[sid], {**meta, "forecast_from": fc}, [sid])

    errors = cache.get("errors", [])
    n_sample = sum(1 for v in out.values() if v["sample"])
    mode = "sample" if n_sample == len(out) else ("mixed" if n_sample else "live")
    return {
        "updated_at": datetime.fromtimestamp(cache["fetched_at"]).strftime("%Y-%m-%d %H:%M"),
        "mode": mode,
        "errors": errors,
        "series": out,
    }


def _q_last_day(d: str) -> date:
    y, m = int(d[:4]), int(d[5:7]) + 3  # 분기 시작월 + 3 = 다음 분기 시작월
    if m > 12:
        y, m = y + 1, m - 12
    return date(y, m, 1) - timedelta(days=1)
