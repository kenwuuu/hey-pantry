import base64
from io import BytesIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from .app import create_app
from .recipes import Recipe


def photo_bytes() -> bytes:
    buffer = BytesIO()
    Image.new('RGB', (640, 480), 'white').save(buffer, format='JPEG')
    return buffer.getvalue()


def reply(items):
    return BytesIO(json.dumps({
        'status': 'completed',
        'steps': [{'type': 'model_output', 'content': [{'type': 'text', 'text': json.dumps({'items': items})}]}],
    }).encode())


class CounterScanTests(TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, {
            'HEY_PANTRY_DATABASE': str(Path(directory) / 'inventory.sqlite3'),
            'HEY_PANTRY_CAMERA': '',
            'HEY_PANTRY_CONFIG': '',
            'GEMINI_API_KEY': 'fixture-key',
            'GOOGLE_API_KEY': '',
            'GEMINI_MODEL': 'fixture-model',
        }))

    def test_scan_sends_one_image_and_returns_individual_boxes_and_recipe_order(self):
        items = [
            {'label': 'Egg', 'ingredient': 'egg', 'certainty': 'identified', 'box_2d': [100, 600, 450, 720]},
            {'label': 'All-purpose flour', 'ingredient': 'flour', 'certainty': 'identified', 'box_2d': [100, 40, 800, 400]},
            {'label': 'Egg', 'ingredient': 'egg', 'certainty': 'identified', 'box_2d': [400, 600, 800, 720]},
            {'label': 'Unidentified jar', 'ingredient': 'flour', 'certainty': 'uncertain', 'box_2d': [0, 800, 700, 1000]},
        ]
        recipe = Recipe.model_validate({
            'id': 'cake', 'title': 'Cake',
            'steps': [
                {'instruction': 'Mix the dry ingredients.', 'ingredients': [{'name': 'Flour'}]},
                {'instruction': 'Add egg.', 'ingredients': [{'name': 'Egg'}, {'name': 'Flour'}]},
            ],
        })
        image = photo_bytes()
        app = create_app()
        with TestClient(app) as client, patch('backend.counter.urlopen', return_value=reply(items)) as provider:
            app.state.live.active_recipe = recipe
            response = client.post('/api/counter/scan', content=image, headers={'Content-Type': 'image/jpeg'})
            self.assertEqual(response.status_code, 200, response.text)
            result = response.json()
            self.assertEqual(result['frame']['coordinates'], 'normalized-1000-yxyx')
            self.assertEqual((result['frame']['width'], result['frame']['height']), (640, 480))
            self.assertEqual([item['box_2d'] for item in result['items']], [item['box_2d'] for item in items])
            self.assertEqual([item['first_recipe_step'] for item in result['items']], [2, 1, 2, None])
            self.assertEqual(len({item['id'] for item in result['items']}), 4)
            self.assertEqual(client.get('/api/counter/latest').json(), result)
            self.assertEqual(client.get('/api/inventory').json(), [])
            provider.assert_called_once()
            request = provider.call_args.args[0]
            payload = json.loads(request.data)
            self.assertEqual(payload['model'], 'fixture-model')
            self.assertFalse(payload['store'])
            self.assertEqual([part['type'] for part in payload['input']], ['text', 'image'])
            self.assertEqual(base64.b64decode(payload['input'][1]['data']), image)
            self.assertIn('"Flour", "Egg"', payload['input'][0]['text'])
            self.assertEqual(payload['response_format']['mime_type'], 'application/json')

    def test_invalid_geometry_is_rejected(self):
        item = {'label': 'Egg', 'ingredient': 'egg', 'certainty': 'identified', 'box_2d': [300, 5, 100, 40]}
        with TestClient(create_app()) as client, patch('backend.counter.urlopen', return_value=reply([item])):
            response = client.post('/api/counter/scan', content=photo_bytes(), headers={'Content-Type': 'image/jpeg'})
            self.assertEqual(response.status_code, 502)
            self.assertIsNone(client.get('/api/counter/latest').json())

    def test_missing_credentials_and_invalid_input_never_call_gemini(self):
        with TestClient(create_app()) as client, patch('backend.counter.urlopen') as provider:
            with patch.dict(os.environ, {'GEMINI_API_KEY': '', 'GOOGLE_API_KEY': ''}):
                self.assertFalse(client.get('/api/counter/status').json()['configured'])
                self.assertEqual(client.post('/api/counter/scan', content=photo_bytes(), headers={'Content-Type': 'image/jpeg'}).status_code, 503)
            self.assertEqual(client.post('/api/counter/scan', content=b'broken', headers={'Content-Type': 'image/jpeg'}).status_code, 422)
            self.assertEqual(client.post('/api/counter/scan', content=photo_bytes(), headers={'Content-Type': 'image/jpeg', 'Origin': 'https://example.com'}).status_code, 403)
            provider.assert_not_called()
