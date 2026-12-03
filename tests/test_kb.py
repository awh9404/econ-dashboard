import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import kb  # noqa: E402


class KbParseTest(unittest.TestCase):
    def test_period_labels(self):
        self.assertEqual(kb.parse_period("86.1", None), (1986, 1))
        self.assertEqual(kb.parse_period("'00.1", None), (2000, 1))
        self.assertEqual(kb.parse_period("2015.12", None), (2015, 12))
        self.assertEqual(kb.parse_period("7", 2003), (2003, 7))       # 같은 해의 월만 적힌 행
        self.assertIsNone(kb.parse_period("자료: KB", 2003))

    def test_region_name_normalize(self):
        self.assertEqual(kb.norm("부산광역시  Busan"), "부산광역시")
        self.assertEqual(kb.norm("6개광역시 6 Large Cities"), "6개광역시")
        self.assertEqual(kb.norm("5개광역시 (인천外)"), "5개광역시")
        self.assertEqual(kb.norm("전남광주 통합특별시"), "전남광주통합특별시")

    def test_align_handles_order_and_si_suffix(self):
        regions = [{"key": k, "name": k.split("/")[-1], "level": k.count("/")} for k in
                   ["전국", "부산광역시", "부산광역시/중구", "대구광역시", "대구광역시/중구", "수도권", "경기도",
                    "경기도/의왕", "제주특별자치도", "기타지방"]]
        labels = [(1, "전국"), (2, "부산광역시"), (3, "중구"), (4, "대구광역시"), (5, "중구"),
                  (6, "경기도"), (7, "의왕시"), (8, "수도권"), (9, "기타지방"), (10, "제주특별자치도")]
        got = kb._align(labels, regions)
        self.assertEqual(got[3], "부산광역시/중구")      # 같은 이름 '중구'는 순서로 구분
        self.assertEqual(got[5], "대구광역시/중구")
        self.assertEqual(got[7], "경기도/의왕")         # '의왕시' = '의왕'
        self.assertEqual(got[8], "수도권")              # 순서가 달라도 찾음
        self.assertEqual(got[10], "제주특별자치도")


class KbZeroTest(unittest.TestCase):
    def test_zero_index_is_missing(self):
        # 인천 중구처럼 없어진 지역의 0은 빈칸, 매수우위 같은 지수의 0은 진짜 값
        self.assertIsNone(kb.cell_value("sale", "0"))
        self.assertIsNone(kb.cell_value("jeonse", 0.0))
        self.assertIsNone(kb.cell_value("ratio", 0))
        self.assertEqual(kb.cell_value("sale", "97.6964"), 97.696)
        self.assertEqual(kb.cell_value("buyer", "0"), 0.0)
        self.assertIsNone(kb.cell_value("sale", ""))


class KbMergeTest(unittest.TestCase):
    def _sample(self, a_vals, b_start, b_vals):
        return {"regions": [
            {"key": "전남광주통합특별시", "name": "전남광주통합특별시", "parent": None, "level": 0, "agg": False},
            {"key": "(구)광주광역시", "name": "(구)광주광역시", "parent": None, "level": 0, "agg": False},
            {"key": "(구)광주광역시/동구", "name": "동구", "parent": "(구)광주광역시", "level": 1, "agg": False}],
            "series": {"sale": {"meta": {}, "data": {
                "(구)광주광역시": [0, a_vals], "전남광주통합특별시": [b_start, b_vals],
                "(구)광주광역시/동구": [0, [1.0]]}}}}

    def test_merge_keeps_gwangju_when_it_continues(self):
        out = kb.merge_regions(self._sample([1.0, 2.0, 3.0, 4.0], 2, [9.0, 9.0]))
        keys = [r["key"] for r in out["regions"]]
        self.assertEqual(keys, ["광주광역시", "광주광역시/동구"])       # 전남광주는 목록에서 빠짐
        self.assertEqual(out["series"]["sale"]["data"]["광주광역시"], [0, [1.0, 2.0, 3.0, 4.0]])
        self.assertNotIn("joined", out)

    def test_merge_continues_with_jeonnam_gwangju_after_gwangju_stops(self):
        out = kb.merge_regions(self._sample([1.0, 2.0, None, None], 2, [9.0, 9.5]))
        self.assertEqual(out["series"]["sale"]["data"]["광주광역시"], [0, [1.0, 2.0, 9.0, 9.5]])
        self.assertEqual(out["joined"]["광주광역시"]["since"]["sale"], "1986-03")

    def test_rename_drops_old_prefix(self):
        s = self._sample([1.0], 0, [1.0])
        s["regions"] += [{"key": "(구)전라남도", "name": "(구)전라남도", "parent": None, "level": 0, "agg": False},
                         {"key": "(구)전라남도/목포시", "name": "목포시", "parent": "(구)전라남도", "level": 1, "agg": False}]
        s["series"]["sale"]["data"]["(구)전라남도/목포시"] = [0, [5.0]]
        out = kb.merge_regions(s)
        keys = [r["key"] for r in out["regions"]]
        self.assertIn("전라남도", keys)
        self.assertIn("전라남도/목포시", keys)
        self.assertFalse(any("(구)" in r["name"] for r in out["regions"]))
        self.assertEqual(out["series"]["sale"]["data"]["전라남도/목포시"], [0, [5.0]])


if __name__ == "__main__":
    unittest.main()
