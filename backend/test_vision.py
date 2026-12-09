import importlib.util
from unittest import TestCase, skipUnless

from .vision import CameraPipeline, Detection, FloorTracker, Kitchen


@skipUnless(importlib.util.find_spec('cv2'), 'OpenCV vision dependencies are optional')
class VisionTests(TestCase):
    def test_calibrated_track_acquires_coasts_and_expires(self):
        kitchen = Kitchen(version=1, floorCalibration=[
            {'image': {'u': u, 'v': v}, 'floor': {'x': u / 100, 'y': v / 100}}
            for u, v in [(0, 0), (100, 0), (100, 100), (0, 100)]
        ])
        camera = CameraPipeline('0')
        mapping = camera.homography(kitchen.floorCalibration)
        self.assertIsNotNone(mapping)
        self.assertIsNone(camera.homography([kitchen.floorCalibration[0]] * 4))
        tracker = FloorTracker()
        subject = Detection((40, 0, 60, 50), 0.9)
        first = tracker.step([subject], mapping, kitchen, 33).wire()
        self.assertEqual(first['status'], 'tentative')
        self.assertEqual(first['footPixel'], {'u': 50, 'v': 50})
        self.assertAlmostEqual(first['rawFloor']['x'], 0.5 + 0.2 / 2**0.5)
        self.assertAlmostEqual(first['rawFloor']['y'], first['rawFloor']['x'])
        self.assertEqual(tracker.step([subject], mapping, kitchen, 33).status, 'tentative')
        self.assertEqual(tracker.step([subject], mapping, kitchen, 33).status, 'confirmed')
        self.assertEqual(tracker.step([], mapping, kitchen, 100).status, 'coasting')
        self.assertEqual(tracker.step([subject], mapping, kitchen, 33).id, first['id'])
        self.assertEqual(tracker.step([], mapping, kitchen, 901).status, 'lost')
        self.assertNotEqual(tracker.step([subject], mapping, kitchen, 33).id, first['id'])
