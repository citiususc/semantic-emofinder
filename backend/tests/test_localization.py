"""The API always uses English; clients localize stable error codes."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import main
from errors import ERROR_CODES


class ApiLanguageTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)

    def test_api_errors_remain_english_regardless_of_client_language(self):
        with patch.object(main, 'SPARQL_ENDPOINT', ''):
            for language in ('en', 'es', 'es-ES,en;q=0.9'):
                with self.subTest(language=language):
                    response = self.client.post('/api/sparql-query', json={'selectedBases': [{'id': 'redondo_2005'}]}, headers={'Accept-Language': language})
                    self.assertEqual(response.status_code, 503)
                    self.assertEqual(response.json(), {'code': 'server.searchNotConfigured', 'detail': 'The search service is not configured.'})

    def test_custom_validation_errors_remain_english_with_stable_codes(self):
        payload = {'matchType': 'words', 'searchText': ',', 'selectedBases': [{'id': 'redondo_2005'}]}
        response = self.client.post('/api/sparql-query', json=payload, headers={'Accept-Language': 'es'})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()['detail'][0]['code'], 'errors.words')
        self.assertEqual(response.json()['detail'][0]['msg'], 'Enter at least one word in the list.')

    def test_missing_fields_have_english_messages_and_translatable_codes(self):
        response = self.client.post('/api/sparql-query', json={}, headers={'Accept-Language': 'es'})
        self.assertEqual(response.json()['detail'][0]['code'], 'errors.required')
        self.assertEqual(response.json()['detail'][0]['msg'], 'Field required')

    def test_every_registered_error_has_an_english_ui_translation(self):
        translations = __import__('json').loads((Path(__file__).resolve().parents[2] / 'frontend/src/locales/en.json').read_text())
        for message, code in ERROR_CODES.items():
            with self.subTest(code=code):
                self.assertEqual(translations[code], message)


if __name__ == '__main__':
    unittest.main()
