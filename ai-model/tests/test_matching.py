import os
import sys
import unittest

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from face_utils import ConfirmationTracker, match_face


def vector(offset, value=1.0):
    data = np.zeros(128, dtype=np.float64)
    data[offset] = value
    return data


class MatchFaceTests(unittest.TestCase):
    def test_accepts_clear_best_match_with_multiple_samples(self):
        known = [vector(0), vector(0) + 0.02, vector(1), vector(2)]
        owners = [10, 10, 20, 30]
        result = match_face(vector(0, 1.01), known, owners, threshold=0.5)
        self.assertTrue(result["accepted"])
        self.assertEqual(result["student_id"], 10)
        self.assertLess(result["distance"], 0.1)
        self.assertGreater(result["margin"], 0.05)

    def test_rejects_match_above_threshold(self):
        result = match_face(vector(5, 1.0), [vector(0), vector(1)], [10, 20], threshold=0.48)
        self.assertFalse(result["accepted"])
        self.assertEqual(result["reason"], "above_threshold")
        self.assertIsNone(result["student_id"])

    def test_rejects_ambiguous_match(self):
        known = [vector(0, 1.0), vector(1, 1.0)]
        query = (vector(0, 1.0) + vector(1, 1.0)) / np.sqrt(2)
        result = match_face(query, known, [10, 20], threshold=2.0, margin=0.05)
        self.assertFalse(result["accepted"])
        self.assertEqual(result["reason"], "ambiguous")
        self.assertIsNone(result["student_id"])

    def test_result_is_independent_of_encoding_order(self):
        a = vector(0, 1.0)
        b = vector(1, 1.0)
        query = vector(0, 0.95)
        first = match_face(query, [a, b], [10, 20], threshold=0.5)
        second = match_face(query, [b, a], [20, 10], threshold=0.5)
        self.assertTrue(first["accepted"])
        self.assertEqual(first["student_id"], 10)
        self.assertEqual(second["student_id"], 10)

    def test_unknown_face_with_no_known_encodings(self):
        result = match_face(vector(0), [], [], threshold=0.48)
        self.assertFalse(result["accepted"])
        self.assertEqual(result["reason"], "no_known_faces")

    def test_multiple_faces_in_one_frame_are_matched_independently(self):
        known = [vector(0, 1.0), vector(10, 1.0), vector(20, 1.0)]
        owners = [10, 20, 30]
        first = match_face(vector(0, 1.01), known, owners, threshold=0.5)
        second = match_face(vector(10, 0.99), known, owners, threshold=0.5)
        self.assertTrue(first["accepted"])
        self.assertTrue(second["accepted"])
        self.assertEqual(first["student_id"], 10)
        self.assertEqual(second["student_id"], 20)


class ConfirmationTrackerTests(unittest.TestCase):
    def test_multiple_detections_in_one_frame_count_once(self):
        tracker = ConfirmationTracker(confirm_frames=3)
        self.assertEqual(tracker.add(1, 1), 1)
        self.assertEqual(tracker.add(1, 1), 1)
        self.assertEqual(tracker.add(1, 2), 2)

    def test_requires_multiple_recent_frames(self):
        tracker = ConfirmationTracker(confirm_frames=3)
        self.assertEqual(tracker.add(1, 1), 1)
        self.assertEqual(tracker.add(1, 2), 2)
        self.assertEqual(tracker.add(1, 3), 3)

    def test_old_frames_are_pruned(self):
        tracker = ConfirmationTracker(confirm_frames=3)
        self.assertEqual(tracker.add(1, 1), 1)
        self.assertEqual(tracker.add(1, 10), 1)
        self.assertEqual(tracker.add(1, 11), 2)

    def test_clear_resets_student(self):
        tracker = ConfirmationTracker(confirm_frames=3)
        tracker.add(1, 1)
        tracker.add(1, 2)
        tracker.clear(1)
        self.assertEqual(tracker.count(1), 0)


if __name__ == "__main__":
    unittest.main()
