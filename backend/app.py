import asyncio
import json
import os
import sqlite3
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from time import monotonic, time_ns
from uuid import uuid4

from anyio import CancelScope, create_task_group
from fastapi import FastAPI, HTTPException, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from .counter import router as counter_router
from .inventory import InventoryItem, InventoryStore
from .recipes import Recipe, RecipeStore
from .vision import CameraPipeline, FloorTracker, Kitchen


DEFAULT_ORIGINS = ','.join(
    f'http://{host}:{port}' for host in ('localhost', '127.0.0.1') for port in (5173, 4173)
)
RECIPE_COMMANDS = {'recipe.setStep', 'recipe.next', 'recipe.previous', 'recipe.repeat', 'recipe.load', 'recipe.gather'}


def message(kind: str, **payload) -> dict:
    return {'v': 1, 'type': kind, **payload}


class LiveTelemetry:
    def __init__(self, kitchen: Kitchen, camera: CameraPipeline | None, recipe_store: RecipeStore, recipe: Recipe, step_index: int, phase: str = 'gather'):
        self.kitchen = kitchen
        self.camera = camera
        self.started = monotonic()
        self.changed = asyncio.Condition()
        self.stopping = asyncio.Event()
        self.inventory_revision = 0
        self.recipe_store = recipe_store
        self.recipe_lock = asyncio.Lock()
        self.active_recipe = recipe
        self.recipe = self.recipe_progress(recipe, step_index, phase)
        self.recipe_repeats = 0
        self.frame = None
        self.jpeg = None

    async def run(self) -> None:
        tracker = FloorTracker()
        previous_time = self.started
        last_capture = None
        calibration = None
        homography = None
        seq = 0
        while not self.stopping.is_set():
            tick = monotonic()
            kitchen = self.kitchen
            setup = (kitchen.camera.id, kitchen.camera.position, kitchen.camera.resolution, kitchen.floorCalibration)
            if self.camera is not None and setup != calibration:
                homography = self.camera.homography(kitchen.floorCalibration)
                tracker.reset()
                calibration = setup

            capture = await run_in_threadpool(self.camera.read, kitchen.camera) if self.camera else None
            if kitchen.camera != self.kitchen.camera or kitchen.floorCalibration != self.kitchen.floorCalibration:
                continue  # A frame captured during recalibration belongs to the old geometry.
            now = monotonic()
            detections = capture.detections if capture else []
            track = tracker.step(detections, homography, self.kitchen, (now - previous_time) * 1000)
            previous_time = now
            fps = 1 / (now - last_capture) if last_capture is not None and capture else 0
            last_capture = now if capture else None
            seq += 1
            frame = {
                'seq': seq,
                't': (now - self.started) * 1000,
                'wallMs': time_ns() // 1_000_000,
                'detections': [d.wire() for d in detections],
                'track': track.wire(),
                'health': {
                    'camera': {
                        'state': 'offline' if capture is None else 'degraded' if homography is None else 'online',
                        'fps': fps, 'inferenceMs': capture.inference_ms if capture else 0,
                        'pipelineMs': (now - tick) * 1000 if capture else 0,
                        'droppedFrames': 0, 'exposureMs': 0,
                    },
                    'projector': {'state': 'offline', 'panelTempC': 0, 'uptimeS': 0},
                    'hue': {
                        'state': 'offline', 'bridgeRttMs': 0, 'brightness': 0, 'on': False,
                        'ambientLux': self.kitchen.environment.daylightLux,
                    },
                },
            }
            async with self.changed:
                self.frame = frame
                self.jpeg = capture.jpeg if capture else None
                self.changed.notify_all()
            interval = 1 / kitchen.camera.nominalFps if capture else 1
            try:
                await asyncio.wait_for(self.stopping.wait(), timeout=max(0, tick + interval - monotonic()))
            except TimeoutError:
                pass

    async def inventory_changed(self) -> None:
        async with self.changed:
            self.inventory_revision += 1
            self.changed.notify_all()

    @staticmethod
    def recipe_progress(recipe: Recipe, step: int, phase: str) -> dict:
        return {'recipeId': recipe.id, 'phase': phase, 'stepIndex': step, 'definition': recipe.model_dump(exclude_none=True)}

    async def update_recipe(self, command: dict) -> None:
        kind = command['type']
        async with self.recipe_lock:
            recipe = self.active_recipe
            last = len(recipe.steps) - 1
            step = self.recipe['stepIndex']
            phase = self.recipe['phase']
            if kind == 'recipe.load':
                recipe = Recipe.model_validate(command.get('recipe'))
                if recipe.id == self.active_recipe.id:
                    step = min(step, len(recipe.steps) - 1)
                else:
                    step, phase = 0, 'gather'
            elif kind == 'recipe.setStep':
                step = command.get('stepIndex')
                if type(step) is not int or not 0 <= step <= last:
                    raise ValueError(f'Recipe stepIndex must be an integer between 0 and {last}')
                phase = 'cook'
            elif kind == 'recipe.gather':
                step, phase = 0, 'gather'
            elif kind == 'recipe.next':
                step = 0 if phase == 'gather' else min(step + 1, last)
                phase = 'cook'
            elif kind == 'recipe.previous':
                if phase == 'cook' and step == 0:
                    phase = 'gather'
                else:
                    step = max(step - 1, 0)

            progress = self.recipe_progress(recipe, step, phase)
            if kind == 'recipe.repeat':
                self.recipe_repeats += 1
                progress['repeatId'] = self.recipe_repeats
            # A disconnect during the write must leave disk and the live snapshot in agreement.
            with CancelScope(shield=True):
                if recipe is not self.active_recipe or step != self.recipe['stepIndex'] or phase != self.recipe['phase']:
                    await run_in_threadpool(self.recipe_store.save, recipe, step, phase)
                async with self.changed:
                    self.active_recipe = recipe
                    self.recipe = progress
                    self.changed.notify_all()

    async def update_kitchen(self, kitchen: Kitchen) -> None:
        async with self.changed:
            if self.kitchen.camera != kitchen.camera:
                self.jpeg = None
            self.kitchen = kitchen
            self.changed.notify_all()

    async def stream(self, camera_id: str):
        previous = None
        while True:
            async with self.changed:
                await self.changed.wait_for(lambda: camera_id != self.kitchen.camera.id or (
                    self.jpeg is not None and self.jpeg is not previous
                ))
                if camera_id != self.kitchen.camera.id:
                    return
                previous = self.jpeg
            yield b'--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n%s\r\n' % (len(previous), previous)

    def event(self, kind: str, level: str, detail: str, source: str = 'backend') -> dict:
        return message('event', event={
            'id': str(uuid4()), 'kind': kind, 'level': level, 'source': source, 'message': detail,
            't': (monotonic() - self.started) * 1000, 'wallMs': time_ns() // 1_000_000,
        })


def create_app() -> FastAPI:
    origins = [origin.strip() for origin in os.getenv('HEY_PANTRY_ORIGINS', DEFAULT_ORIGINS).split(',') if origin.strip()]

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        database = Path(os.getenv('HEY_PANTRY_DATABASE', str(Path(__file__).with_name('inventory.sqlite3'))))
        config_path = os.getenv('HEY_PANTRY_CONFIG')
        camera_source = os.getenv('HEY_PANTRY_CAMERA')
        kitchen = Kitchen.model_validate_json(Path(config_path).read_bytes()) if config_path else Kitchen(version=1)
        store = InventoryStore(database)
        await run_in_threadpool(store.initialize)
        recipe_store = RecipeStore(store)
        recipe, step_index, phase = await run_in_threadpool(recipe_store.load)
        camera = CameraPipeline(camera_source) if camera_source else None
        live = LiveTelemetry(kitchen, camera, recipe_store, recipe, step_index, phase)
        app.state.inventory = store
        app.state.live = live
        try:
            async with asyncio.TaskGroup() as tasks:
                tasks.create_task(live.run())
                try:
                    yield
                finally:
                    live.stopping.set()
        finally:
            if camera:
                await run_in_threadpool(camera.close)

    app = FastAPI(title='Hey Pantry', lifespan=lifespan)
    app.state.counter_origins = frozenset(origins)
    app.state.counter_latest = None
    app.state.counter_generation = 0
    app.add_middleware(
        CORSMiddleware, allow_origins=origins, allow_methods=['GET', 'POST', 'PUT', 'DELETE'],
        allow_headers=['Content-Type'],
    )
    app.include_router(counter_router)

    @app.get('/api/inventory', response_model=list[InventoryItem])
    def list_inventory():
        return app.state.inventory.list()

    @app.put('/api/inventory/{item_id:path}', response_model=InventoryItem)
    async def upsert_inventory(item_id: str, item: InventoryItem):
        if item_id != item.id:
            raise HTTPException(422, 'Inventory item ID must match the URL')
        saved = await run_in_threadpool(app.state.inventory.upsert, item)
        await app.state.live.inventory_changed()
        return saved

    @app.delete('/api/inventory/{item_id:path}', status_code=204)
    async def delete_inventory(item_id: str):
        if await run_in_threadpool(app.state.inventory.remove, item_id):
            await app.state.live.inventory_changed()
        return Response(status_code=204)

    @app.get('/stream/{camera_id}.mjpg')
    async def stream_camera(camera_id: str):
        live = app.state.live
        if live.camera is None or camera_id != live.kitchen.camera.id:
            raise HTTPException(404, 'Camera stream unavailable')
        return StreamingResponse(
            live.stream(camera_id), media_type='multipart/x-mixed-replace; boundary=frame',
            headers={'Cache-Control': 'no-store'},
        )

    @app.websocket('/ws/telemetry')
    async def telemetry(socket: WebSocket):
        origin = socket.headers.get('origin')
        if origin and origin not in origins:
            await socket.close(code=1008)
            return
        live = app.state.live
        revision = live.inventory_revision
        await socket.accept()
        await socket.send_json(message('hello', backend='hey-pantry-python'))
        send_lock = asyncio.Lock()

        async def send(envelope: dict) -> None:
            async with send_lock:
                await socket.send_json(envelope)

        async def updates() -> None:
            nonlocal revision
            previous = None
            previous_recipe = None
            while True:
                async with live.changed:
                    await live.changed.wait_for(lambda: live.frame is not previous or live.inventory_revision != revision
                                                or live.recipe is not previous_recipe)
                    frame, latest_revision = live.frame, live.inventory_revision
                    recipe = live.recipe
                if recipe is not previous_recipe:
                    await send(message('recipe', progress=recipe))
                    previous_recipe = recipe
                if latest_revision != revision:
                    await send(message('inventory.changed'))
                    revision = latest_revision
                if frame is not previous:
                    await send(message('telemetry', frame=frame))
                    previous = frame

        async def commands() -> None:
            while True:
                try:
                    envelope = json.loads(await socket.receive_text())
                    if (not isinstance(envelope, dict) or type(envelope.get('v')) is not int
                            or envelope['v'] != 1 or envelope.get('type') != 'command'):
                        raise ValueError
                    command = envelope.get('command')
                    if not isinstance(command, dict) or not isinstance(command.get('type'), str):
                        raise ValueError
                except (KeyError, ValueError):
                    await send(live.event('error', 'warn', 'Expected a v1 command envelope'))
                    continue
                kind = command['type']
                if kind == 'config.update':
                    try:
                        kitchen = Kitchen.model_validate(command.get('config'))
                    except ValidationError:
                        await send(live.event('error', 'warn', 'Invalid kitchen configuration'))
                        continue
                    await live.update_kitchen(kitchen)
                    if not command.get('preview'):
                        await send(live.event('calibration', 'info', 'Kitchen configuration applied'))
                elif kind in RECIPE_COMMANDS:
                    try:
                        await live.update_recipe(command)
                    except ValidationError as exc:
                        error = exc.errors()[0]
                        field = '.'.join(map(str, error['loc'])) or 'recipe'
                        await send(live.event('error', 'warn', f'{field}: {error["msg"]}', source='recipe'))
                    except ValueError as exc:
                        await send(live.event('error', 'warn', str(exc), source='recipe'))
                    except sqlite3.Error:
                        await send(live.event('error', 'error', 'Could not save cooking session.', source='recipe'))
                elif kind != 'selection.context':  # Selection is derived in HardwareProvider.
                    await send(live.event('error', 'warn', f'Unsupported backend command: {kind}'))

        async with create_task_group() as tasks:
            async def connected(worker: Callable[[], Awaitable[None]]) -> None:
                try:
                    await worker()
                except WebSocketDisconnect:
                    pass
                finally:
                    tasks.cancel_scope.cancel()

            tasks.start_soon(connected, updates)
            tasks.start_soon(connected, commands)

    frontend = os.getenv('HEY_PANTRY_FRONTEND')
    if frontend:
        @app.get('/counter', include_in_schema=False)
        @app.get('/counter/', include_in_schema=False)
        async def counter_dashboard():
            return FileResponse(Path(frontend) / 'index.html')

        app.mount('/', StaticFiles(directory=frontend, html=True), name='dashboard')
    return app


app = create_app()
