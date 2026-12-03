import sys
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import kosis  # noqa: E402


def _rows(tbl, data):
    """data: [(C1_NM, C2_NM, 'YYYYMM', 값)]"""
    return [{"C1_NM": a, "C2_NM": b, "PRD_DE": p, "DT": str(v)} for a, b, p, v in data]


class SupplyTest(unittest.TestCase):
    def test_permit_cumulative_to_monthly_and_regions(self):
        permit = _rows("p", [("부산", "아파트", "202511", 100), ("부산", "아파트", "202512", 130),
                             ("부산", "아파트", "202601", 20), ("부산", "아파트", "202602", 50),
                             ("전국", "아파트", "202601", 900), ("수도권", "아파트", "202601", 500),
                             ("전남광주", "아파트", "202607", 5830)])
        start = _rows("s", [("부산", "아파트", "202601", 7), ("부산", "아파트", "202603", 4),   # 2월은 실적 없음(행 없음)
                            ("총계", "아파트", "202601", 70)])
        sale = _rows("b", [("지방", "부산", "202601", 3), ("합계", "합계", "202601", 30), ("수도권", "소계", "202601", 9)])

        def fake(params):
            return {"DT_MLTM_1948": permit, "DT_MLTM_5387": start, "DT_MLTM_5557": sale}[params["tblId"]]

        with mock.patch.object(kosis, "_get", side_effect=fake), \
             mock.patch.object(kosis, "_windows", return_value=[("200701", "202612")]):
            d = kosis.fetch_supply("k", date(2026, 12, 3))
        m = (2025 - 1986) * 12 + 10   # 2025.11
        # 2025.11은 지난달 누계가 없어 빼고, 12월 = 130−100, 1월 = 누계 그대로, 2월 = 50−20
        self.assertEqual(d["permit"]["부산광역시"], [m + 1, [30, 20, 30]])
        self.assertEqual(d["permit"]["전국"], [m + 2, [900]])
        self.assertNotIn("전남광주", d["permit"])
        self.assertEqual(set(d["permit"]), {"부산광역시", "전국"})
        self.assertEqual(d["start"]["전국"], [m + 2, [70]])
        self.assertEqual(d["start"]["부산광역시"], [m + 2, [7, 0, 4]])   # 빈 달은 0
        self.assertEqual(d["sale"], {"부산광역시": [m + 2, [3]], "전국": [m + 2, [30]]})


if __name__ == "__main__":
    unittest.main()
