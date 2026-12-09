import os
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from .app import create_app
from .recipes import DEMO_RECIPE


ITEM = {
    'id': 'rice/basmati', 'name': 'Basmati rice', 'quantity': 500, 'unit': 'g',
    'reorderAt': 100, 'cabinetId': 'P1', 'shelf': 1, 'openedOn': '2026-01-15',
    'expiresOn': None, 'updatedAt': '2026-01-15T12:00:00.000Z',
}
ITEM_URL = '/api/inventory/rice%2Fbasmati'
ORIGIN = 'http://localhost:5173'


class BackendTests(TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.database = Path(directory) / 'inventory.sqlite3'
        self.enterContext(patch.dict(os.environ, {
            'HEY_PANTRY_DATABASE': str(self.database), 'HEY_PANTRY_CAMERA': '',
            'HEY_PANTRY_CONFIG': '', 'HEY_PANTRY_ORIGINS': ORIGIN,
        }))

    def receive_type(self, socket, kind):
        for _ in range(5):
            envelope = socket.receive_json()
            self.assertEqual(envelope['v'], 1)
            if envelope['type'] == kind:
                return envelope
        self.fail(f'No {kind} envelope received')

    def test_inventory_persists_audits_and_notifies_live_clients(self):
        with TestClient(create_app()) as client:
            with client.websocket_connect('/ws/telemetry') as first, client.websocket_connect('/ws/telemetry') as second:
                self.receive_type(first, 'hello')
                self.receive_type(second, 'hello')
                self.assertEqual(client.get('/api/inventory').json(), [])
                created = client.put(ITEM_URL, json=ITEM)
                self.assertEqual(created.status_code, 200, created.text)
                self.assertNotEqual(created.json()['updatedAt'], ITEM['updatedAt'])
                self.receive_type(first, 'inventory.changed')
                self.receive_type(second, 'inventory.changed')
                saved = client.put(ITEM_URL, json={**ITEM, 'quantity': 300, 'cabinetId': 'new-cabinet'}).json()
                self.receive_type(first, 'inventory.changed')
                self.receive_type(second, 'inventory.changed')
                self.assertEqual(client.get('/api/inventory').json(), [saved])

        with closing(sqlite3.connect(self.database)) as connection:
            self.assertEqual(connection.execute('SELECT delta, source FROM inventory_event ORDER BY id').fetchall(),
                             [(500, 'ui'), (-200, 'ui')])
        with TestClient(create_app()) as restarted:
            with restarted.websocket_connect('/ws/telemetry') as socket:
                self.receive_type(socket, 'hello')
                self.assertEqual(restarted.get('/api/inventory').json(), [saved])
                self.assertEqual(restarted.delete(ITEM_URL).status_code, 204)
                self.receive_type(socket, 'inventory.changed')
                self.assertEqual(restarted.delete(ITEM_URL).status_code, 204)
                self.assertEqual(restarted.get('/api/inventory').json(), [])

    def test_inventory_validates_path_and_payload(self):
        with TestClient(create_app()) as client:
            self.assertEqual(client.put('/api/inventory/another', json=ITEM).status_code, 422)
            self.assertEqual(client.put(ITEM_URL, json={**ITEM, 'quantity': -1}).status_code, 422)
            self.assertEqual(client.put(ITEM_URL, json={**ITEM, 'openedOn': '2026-02-30'}).status_code, 422)
            self.assertEqual(client.get('/api/inventory').json(), [])

    def test_recipe_controls_share_progress_and_restore_it_on_reconnect(self):
        initial = {'recipeId': DEMO_RECIPE.id, 'definition': DEMO_RECIPE.model_dump(exclude_none=True)}

        def send(socket, kind, **fields):
            socket.send_json({'v': 1, 'type': 'command', 'command': {'type': kind, **fields}})

        with TestClient(create_app()) as client:
            with client.websocket_connect('/ws/telemetry') as first, client.websocket_connect('/ws/telemetry') as second:
                for socket in (first, second):
                    self.receive_type(socket, 'hello')
                    self.assertEqual(self.receive_type(socket, 'recipe')['progress'], {**initial, 'stepIndex': 0})

                send(first, 'recipe.next')
                send(first, 'recipe.next')
                for socket in (first, second):
                    progress = self.receive_type(socket, 'recipe')['progress']
                    if progress['stepIndex'] == 1:
                        progress = self.receive_type(socket, 'recipe')['progress']
                    self.assertEqual(progress['stepIndex'], 2)

                for repeat_id in (1, 2):
                    send(second, 'recipe.repeat')
                    for socket in (first, second):
                        self.assertEqual(self.receive_type(socket, 'recipe')['progress'], {
                            **initial, 'stepIndex': 2, 'repeatId': repeat_id,
                        })

                send(second, 'recipe.previous')
                for socket in (first, second):
                    self.assertEqual(self.receive_type(socket, 'recipe')['progress'], {**initial, 'stepIndex': 1})

            with client.websocket_connect('/ws/telemetry') as reconnected:
                self.receive_type(reconnected, 'hello')
                self.assertEqual(self.receive_type(reconnected, 'recipe')['progress']['stepIndex'], 1)

    def test_recipe_controls_validate_direct_jumps_and_stop_at_the_ends(self):
        with TestClient(create_app()) as client, client.websocket_connect('/ws/telemetry') as socket:
            self.receive_type(socket, 'hello')
            self.receive_type(socket, 'recipe')
            last = len(DEMO_RECIPE.steps) - 1
            for command, expected in [
                ({'type': 'recipe.previous'}, 0),
                ({'type': 'recipe.setStep', 'stepIndex': last}, last),
                ({'type': 'recipe.next'}, last),
            ]:
                socket.send_json({'v': 1, 'type': 'command', 'command': command})
                self.assertEqual(self.receive_type(socket, 'recipe')['progress']['stepIndex'], expected)
            for index in (last + 1, True, 1.5):
                socket.send_json({'v': 1, 'type': 'command', 'command': {'type': 'recipe.setStep', 'stepIndex': index}})
                self.assertIn('stepIndex', self.receive_type(socket, 'event')['event']['message'])
            socket.send_json({'v': 1, 'type': 'command', 'command': {'type': 'recipe.repeat'}})
            self.assertEqual(self.receive_type(socket, 'recipe')['progress']['stepIndex'], last)

    def test_custom_recipe_and_position_survive_server_restart(self):
        recipe = {'id': 'tea', 'title': 'Tea', 'steps': [{'instruction': 'Boil water.'}, {'instruction': 'Steep.'}]}
        with TestClient(create_app()) as client, client.websocket_connect('/ws/telemetry') as socket:
            self.receive_type(socket, 'hello')
            self.receive_type(socket, 'recipe')
            socket.send_json({'v': 1, 'type': 'command', 'command': {'type': 'recipe.load', 'recipe': recipe}})
            received = self.receive_type(socket, 'recipe')['progress']
            self.assertEqual(received['recipeId'], 'tea')
            self.assertEqual(received['stepIndex'], 0)
            self.assertEqual(received['definition']['steps'][1]['index'], 1)
            socket.send_json({'v': 1, 'type': 'command', 'command': {'type': 'recipe.next'}})
            self.assertEqual(self.receive_type(socket, 'recipe')['progress']['stepIndex'], 1)
            recipe['title'] = 'Green tea'
            socket.send_json({'v': 1, 'type': 'command', 'command': {'type': 'recipe.load', 'recipe': recipe}})
            saved = self.receive_type(socket, 'recipe')['progress']
            self.assertEqual(saved['stepIndex'], 1)
            self.assertEqual(saved['definition']['title'], 'Green tea')
            socket.send_json({'v': 1, 'type': 'command', 'command': {'type': 'recipe.load', 'recipe': {**recipe, 'steps': []}}})
            self.assertEqual(self.receive_type(socket, 'event')['event']['source'], 'recipe')

        with TestClient(create_app()) as restarted, restarted.websocket_connect('/ws/telemetry') as socket:
            self.receive_type(socket, 'hello')
            self.assertEqual(self.receive_type(socket, 'recipe')['progress'], saved)

    def test_live_protocol_without_a_camera(self):
        with TestClient(create_app()) as client:
            self.assertEqual(client.get('/stream/cam0.mjpg').status_code, 404)
            response = client.options('/api/inventory', headers={
                'Origin': ORIGIN, 'Access-Control-Request-Method': 'PUT',
                'Access-Control-Request-Headers': 'content-type',
            })
            self.assertEqual(response.headers['access-control-allow-origin'], ORIGIN)
            with client.websocket_connect('/ws/telemetry', headers={'Origin': ORIGIN}) as socket:
                self.receive_type(socket, 'hello')
                initial = self.receive_type(socket, 'telemetry')['frame']
                self.assertEqual(initial['health']['camera']['state'], 'offline')
                self.assertEqual(initial['track']['status'], 'lost')
                self.assertEqual(initial['detections'], [])

                socket.send_json({'v': 2, 'type': 'command'})
                self.assertEqual(self.receive_type(socket, 'event')['event']['level'], 'warn')
                socket.send_json({'v': 1, 'type': 'command', 'command': {'type': 'config.update', 'config': {}}})
                self.assertEqual(self.receive_type(socket, 'event')['event']['kind'], 'error')
                socket.send_json({'v': 1, 'type': 'command', 'command': {
                    'type': 'config.update', 'config': {'version': 1, 'environment': {'daylightLux': 200}},
                }})
                self.assertEqual(self.receive_type(socket, 'event')['event']['kind'], 'calibration')
                next_frame = self.receive_type(socket, 'telemetry')['frame']
                self.assertGreater(next_frame['seq'], initial['seq'])
                self.assertEqual(next_frame['health']['hue']['ambientLux'], 200)
