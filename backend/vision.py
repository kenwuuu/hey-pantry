import logging
from dataclasses import dataclass
from math import exp, hypot, isfinite
from time import monotonic
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class FiniteModel(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)


class Point(FiniteModel):
    x: float
    y: float


class Pixel(FiniteModel):
    u: float
    v: float


class Marker(BaseModel):
    floor: Point
    image: Pixel


class Resolution(BaseModel):
    width: int = Field(default=1280, gt=0, le=8192)
    height: int = Field(default=720, gt=0, le=8192)


class Camera(FiniteModel):
    id: str = Field(default='cam0', min_length=1)
    position: Point = Field(default_factory=lambda: Point(x=0, y=0))
    resolution: Resolution = Field(default_factory=Resolution)
    nominalFps: float = Field(default=30, gt=0)


class Tracking(FiniteModel):
    minConfidence: float = Field(default=0.4, ge=0, le=1)
    alpha: float = Field(default=0.5, ge=0, le=1)
    beta: float = Field(default=0.1, ge=0, le=1)
    coastMs: float = Field(default=900, ge=0)
    footOffsetM: float = Field(default=0.2, ge=0)


class Environment(FiniteModel):
    daylightLux: float = Field(default=110, ge=0)


class Kitchen(BaseModel):
    # The workbench owns the other fields of the exported KitchenConfig.
    version: Literal[1]
    camera: Camera = Field(default_factory=Camera)
    tracking: Tracking = Field(default_factory=Tracking)
    floorCalibration: list[Marker] = Field(default_factory=list)
    environment: Environment = Field(default_factory=Environment)


@dataclass(frozen=True)
class Detection:
    bbox: tuple[float, float, float, float]
    confidence: float
    visible_fraction: float = 1

    def wire(self) -> dict:
        return {
            'bbox': dict(zip(('u0', 'v0', 'u1', 'v1'), self.bbox)),
            'confidence': self.confidence,
            'classLabel': 'person',
            'visibleFraction': self.visible_fraction,
        }


@dataclass
class Track:
    id: int | None = None
    status: str = 'lost'
    position: tuple[float, float] | None = None
    velocity: tuple[float, float] | None = None
    raw_floor: tuple[float, float] | None = None
    foot_pixel: tuple[float, float] | None = None
    confidence: float = 0
    age_ms: float = 0
    since_last_detection_ms: float = 0

    def wire(self) -> dict:
        return {
            'id': self.id, 'status': self.status,
            'position': dict(zip(('x', 'y'), self.position)) if self.position else None,
            'velocity': dict(zip(('x', 'y'), self.velocity)) if self.velocity else None,
            'rawFloor': dict(zip(('x', 'y'), self.raw_floor)) if self.raw_floor else None,
            'footPixel': dict(zip(('u', 'v'), self.foot_pixel)) if self.foot_pixel else None,
            'confidence': self.confidence, 'ageMs': self.age_ms,
            'sinceLastDetectionMs': self.since_last_detection_ms,
            'heading': None, 'headingSource': None, 'headingConfidence': 0,
        }


class FloorTracker:
    def __init__(self):
        self.next_id = 1
        self.reset()

    def reset(self) -> None:
        self.track = Track()
        self.hits = 0

    def step(self, detections: list[Detection], homography, config: Kitchen, dt_ms: float) -> Track:
        tracking = config.tracking
        detection = max(detections, key=lambda d: d.confidence, default=None)
        if homography is not None and detection and detection.confidence >= tracking.minConfidence:
            u0, _, u1, v1 = detection.bbox
            foot = ((u0 + u1) / 2, v1)
            x, y, w = homography @ (*foot, 1)
            if abs(w) > 1e-9 and all(isfinite(value) for value in (x / w, y / w)):
                self.update(detection, foot, (float(x / w), float(y / w)), config, dt_ms)
                return self.track
        self.miss(tracking, dt_ms)
        return self.track

    def update(self, detection: Detection, foot, floor, config: Kitchen, dt_ms: float) -> None:
        x, y = floor
        camera = config.camera.position
        dx, dy = x - camera.x, y - camera.y
        distance = hypot(dx, dy)
        if distance:
            offset = config.tracking.footOffsetM / distance
            x, y = x + dx * offset, y + dy * offset

        track = self.track
        if track.position is None:
            track.id = self.next_id
            self.next_id += 1
            track.status = 'tentative'
            track.position = (x, y)
            track.velocity = (0, 0)
        else:
            dt = dt_ms / 1000
            px, py = track.position
            vx, vy = track.velocity
            px, py = px + vx * dt, py + vy * dt
            rx, ry = x - px, y - py
            alpha, beta = config.tracking.alpha, config.tracking.beta
            track.position = (px + alpha * rx, py + alpha * ry)
            if dt > 0:
                track.velocity = (vx + beta * rx / dt, vy + beta * ry / dt)
            track.age_ms += dt_ms
        self.hits += 1
        if self.hits >= 3:
            track.status = 'confirmed'
        track.raw_floor = (x, y)
        track.foot_pixel = foot
        track.confidence = detection.confidence
        track.since_last_detection_ms = 0

    def miss(self, tracking: Tracking, dt_ms: float) -> None:
        track = self.track
        if track.position is None:
            return
        track.since_last_detection_ms += dt_ms
        if track.status == 'tentative' or track.since_last_detection_ms > tracking.coastMs:
            self.reset()
            return
        track.status = 'coasting'
        track.raw_floor = track.foot_pixel = None
        track.age_ms += dt_ms
        dt = dt_ms / 1000
        x, y = track.position
        vx, vy = track.velocity
        decay = exp(-dt * 3)
        vx, vy = vx * decay, vy * decay
        track.velocity = (vx, vy)
        track.position = (x + vx * dt, y + vy * dt)
        track.confidence *= exp(-dt * 2)


@dataclass(frozen=True)
class CameraFrame:
    detections: list[Detection]
    jpeg: bytes | None
    inference_ms: float


class CameraPipeline:
    """One capture and detector shared by all telemetry and MJPEG clients."""

    def __init__(self, source: str):
        try:
            import cv2
            import numpy as np
        except ImportError as exc:
            raise RuntimeError('Install backend/requirements-vision.txt to use a camera source') from exc
        self.cv = cv2
        self.np = np
        self.source = int(source) if source.isdecimal() else source
        self.capture = None
        self.detector = cv2.HOGDescriptor()
        self.detector.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())
        self.retry_at = 0.0

    def homography(self, markers: list[Marker]):
        if len(markers) < 4:
            return None
        pixels = self.np.array([(m.image.u, m.image.v) for m in markers])
        floor = self.np.array([(m.floor.x, m.floor.y) for m in markers])
        for points in (pixels, floor):
            if self.np.linalg.matrix_rank(points - points.mean(axis=0)) < 2:
                return None
        try:
            matrix, _ = self.cv.findHomography(pixels, floor, method=0)
        except self.cv.error:
            return None
        if matrix is not None and self.np.isfinite(matrix).all() and self.np.linalg.matrix_rank(matrix) == 3:
            return matrix
        return None

    def close(self) -> None:
        if self.capture is not None:
            self.capture.release()
            self.capture = None

    def read(self, camera: Camera) -> CameraFrame | None:
        if monotonic() < self.retry_at:
            return None
        try:
            if self.capture is None:
                self.capture = self.cv.VideoCapture(self.source)
            ok, frame = self.capture.read()
            if ok:
                return self.process(frame, camera.resolution)
        except self.cv.error:
            logging.getLogger(__name__).exception('OpenCV frame processing failed')
        self.close()
        self.retry_at = monotonic() + 1
        return None

    def process(self, frame, resolution: Resolution) -> CameraFrame:
        width, height = resolution.width, resolution.height
        frame = self.cv.resize(frame, (width, height))
        scale = min(1, 640 / width, 480 / height)
        small_width, small_height = max(1, round(width * scale)), max(1, round(height * scale))
        start = monotonic()
        detections = []
        if small_width >= 64 and small_height >= 128:
            small = self.cv.resize(frame, (small_width, small_height), interpolation=self.cv.INTER_AREA)
            boxes, weights = self.detector.detectMultiScale(small, winStride=(8, 8), scale=1.05)
            sx, sy = width / small_width, height / small_height
            for (u, v, w, h), score in zip(boxes, weights):
                u, v, w, h = int(u), int(v), int(w), int(h)
                u0, v0 = max(0, u), max(0, v)
                u1, v1 = min(small_width, u + w), min(small_height, v + h)
                if u0 >= u1 or v0 >= v1:
                    continue
                confidence = 1 / (1 + exp(-float(score)))
                visible_fraction = (u1 - u0) * (v1 - v0) / (w * h)
                detections.append(Detection((u0 * sx, v0 * sy, u1 * sx, v1 * sy), confidence, visible_fraction))
        inference_ms = (monotonic() - start) * 1000
        ok, buffer = self.cv.imencode('.jpg', frame)
        return CameraFrame(detections, buffer.tobytes() if ok else None, inference_ms)
