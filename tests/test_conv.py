import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import kosis  # noqa: E402


class ConvKeyTest(unittest.TestCase):
    def test_keys(self):
        self.assertEqual(kosis.conv_key("a0", "전국"), "전국")
        self.assertEqual(kosis.conv_key("a9", "대구"), "대구광역시")
        self.assertEqual(kosis.conv_key("a904", "수성"), "대구광역시/수성")
        self.assertEqual(kosis.conv_key("a150101", "장안"), "경기도/장안")
        self.assertEqual(kosis.conv_key("a1101", "서"), "광주광역시/서")
        self.assertEqual(kosis.conv_key("a1001", "중"), "인천광역시/중")   # a10(인천)이 a1(수도권)보다 먼저
        self.assertEqual(kosis.conv_key("a701", "강북권역"), "서울특별시/강북14개구")
        self.assertEqual(kosis.conv_key("a729", "서초"), "서울특별시/서초")

    def test_skip_groups(self):
        for code, name in [("a1", "수도권"), ("a4_1", "4대광역시"), ("a703", "도심권"), ("a24", "전남광주")]:
            self.assertIsNone(kosis.conv_key(code, name), name)


if __name__ == "__main__":
    unittest.main()
