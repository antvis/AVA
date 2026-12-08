import unittest

from harbor_terminus.scoring import WEIGHTS, validate_rating


class ScoringTest(unittest.TestCase):
    def test_weighted_score_and_core_error_cap(self):
        rating = {
            "score": 85,
            "reason": "已核对可信参考，主要结论正确，但缺少部分方法说明。",
            "dimensions": {name: {"grade": 5, "evidence": "有明确证据。"} for name in WEIGHTS},
        }
        rating["dimensions"]["methodology"]["grade"] = 2
        rating["dimensions"]["insight"]["grade"] = 4
        self.assertEqual(validate_rating(rating)["score"], 85)

        rating["score"] = 84
        with self.assertRaisesRegex(ValueError, "weighted score"):
            validate_rating(rating)

        rating["score"] = 49
        rating["reason"] = "可信参考为 1，但报告核心结论为 2。"
        self.assertEqual(validate_rating(rating)["score"], 49)

        rating["dimensions"]["accuracy"]["grade"] = True
        with self.assertRaisesRegex(ValueError, "integer"):
            validate_rating(rating)
