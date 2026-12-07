"""Regressions for the evidence candidate gate."""

import unittest

from find_evidence import mark_character_fallback


class CharacterFallbackTest(unittest.TestCase):
    def test_requires_one_shared_stem_and_character_overlap(self):
        rows = [
            {"matched_words": 3, "char_similarity": 0.6},
            {"matched_words": 1, "char_similarity": 0.25},
            {"matched_words": 1, "char_similarity": 0.13},
            {"matched_words": 0, "char_similarity": 0.5},
        ]
        mark_character_fallback(rows)
        self.assertEqual([row["character_fallback"] for row in rows], [0, 1, 0, 0])

    def test_absolute_floor_blocks_a_weak_single_match(self):
        rows = [{"matched_words": 1, "char_similarity": 0.11}]
        mark_character_fallback(rows)
        self.assertEqual(rows[0]["character_fallback"], 0)


if __name__ == "__main__":
    unittest.main()
