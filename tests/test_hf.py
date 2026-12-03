import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import hf  # noqa: E402


class KhaiParseTest(unittest.TestCase):
    def test_quarters_to_months(self):
        rows = [
            {"DTADVS_CD": "OD", "ITM_ITM_NM": "서울", "WRTTIME_IDTFR_ID": "202601", "DTA_VAL": "160.2"},
            {"DTADVS_CD": "OD", "ITM_ITM_NM": "서울", "WRTTIME_IDTFR_ID": "202602", "DTA_VAL": "165.5"},
            {"DTADVS_CD": "PR", "ITM_ITM_NM": "서울", "WRTTIME_IDTFR_ID": "202602", "DTA_VAL": "3.3"},  # 증감률은 뺌
            {"DTADVS_CD": "OD", "ITM_ITM_NM": "경기", "WRTTIME_IDTFR_ID": "202602", "DTA_VAL": "1,082.0"},
            {"DTADVS_CD": "OD", "ITM_ITM_NM": "모름", "WRTTIME_IDTFR_ID": "202602", "DTA_VAL": "1"},
        ]
        out = hf.parse(rows)
        m_mar = (2026 - 1986) * 12 + 2      # 2026년 1분기 → 3월
        self.assertEqual(out["서울특별시"], [m_mar, [160.2, None, None, 165.5]])
        self.assertEqual(out["경기도"], [m_mar + 3, [1082.0]])
        self.assertEqual(set(out), {"서울특별시", "경기도"})


if __name__ == "__main__":
    unittest.main()
