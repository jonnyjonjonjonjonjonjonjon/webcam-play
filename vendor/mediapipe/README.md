# MediaPipe Tasks Vision (vendored)

`@mediapipe/tasks-vision` version 1.2.3 from npm, Apache License 2.0
(https://github.com/google-ai-edge/mediapipe). Copied here so the app works
without depending on a CDN.

Models in `/models` are Google's published MediaPipe models (Apache 2.0):
- `pose_landmarker_full.task`: body skeleton for up to 4 people (more accurate; used by default)
- `pose_landmarker_lite.task`: faster skeleton, used automatically on slow computers
- `selfie_segmenter.tflite`: person outline (the body collider)
- `person_finder.tflite`: EfficientDet-Lite0 (int8), checks that what the others found is a person (`js/track/spotter.js`)
- `blaze_face_short_range.tflite`: face finder, used only by the face filters (animal faces, funhouse heads, face swap)
- `face_landmarker.task`: 478-point face mesh, used only by Face swap
