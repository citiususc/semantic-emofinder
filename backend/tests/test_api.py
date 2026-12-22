import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
import httpx
from fastapi.testclient import TestClient
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import main

class ApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.data = {'contactName': 'Audit', 'contactEmail': 'audit@example.test', 'fileName': 'Audit',
                     'paper': 'Paper', 'url': 'https://example.test', 'words': '1',
                     'characteristics[0].name': 'Arousal', 'characteristics[0].min': '1', 'characteristics[0].max': '9'}
        self.env = patch.dict(os.environ, {'GITHUB_OWNER': 'audit', 'GITHUB_REPO': 'audit', 'GITHUB_TOKEN': 'fake'})
        self.env.start(); self.addCleanup(self.env.stop)

    def upload(self, content=b'word,mean\nexample,1\n', filename='data.csv', **patches):
        return self.client.post('/api/create-issue', data={**self.data, **patches}, files={'datasetFile': (filename, content)})

    def github(self, responses):
        client = AsyncMock()
        client.__aenter__.return_value = client
        client.post.side_effect = responses
        client.delete.return_value = httpx.Response(204)
        return client

    def test_catalogue_and_startup_without_github(self):
        with patch.dict(os.environ, {'GITHUB_TOKEN': ''}):
            self.assertEqual(self.client.get('/api/catalog').status_code, 200)
            self.assertFalse(self.client.get('/api/health').json()['uploadsConfigured'])
            self.assertEqual(self.upload().status_code, 503)

    def test_bad_files_do_not_call_github(self):
        with patch.object(main.httpx, 'AsyncClient') as client:
            for content, name, status in [(b'\xff\xfe', 'data.csv', 422), (b'', 'data.csv', 422),
                (b'bad', 'data.exe', 422), (b'{broken', 'data.json', 422), (b'[]', 'data.json', 422),
                (b'header\n', 'data.csv', 422), (b'x' * 1_000_001, 'data.csv', 413)]:
                with self.subTest(name=name, content=content[:15]): self.assertEqual(self.upload(content, name).status_code, status)
            client.assert_not_called()

    def test_rejects_malformed_records_before_upload(self):
        with patch.object(main.httpx, 'AsyncClient') as client:
            for content in [b'word,mean\nabc\n', b'word,word\nx,y', b'word,\nx,y', b'word;mean\n;']:
                self.assertEqual(self.upload(content).status_code, 422)
            for content in [b'[1,2]', b'[{}]', b'{"a":1,"a":2}', b'{"mean":NaN}']:
                self.assertEqual(self.upload(content, 'data.json').status_code, 422)
            client.assert_not_called()

    def test_structured_uploads(self):
        for text in ['word;mean\namor;8,5', 'word,mean\n"a,b",2', 'word\tmean\namor\t2']:
            self.assertEqual(main.validate_dataset('data.csv', text.encode()), text)
        for text in ['[{"word":"amor"}]', '{"word":"amor"}']:
            self.assertEqual(main.validate_dataset('data.json', text.encode()), text)

    def test_failed_cleanup_is_logged(self):
        client = self.github([httpx.Response(201, json={'id': '123', 'html_url': 'https://gist.github.com/123'}),
                              httpx.Response(500)])
        client.delete.return_value = httpx.Response(403)
        with patch.object(main.httpx, 'AsyncClient', return_value=client), self.assertLogs(main.logger) as logs:
            self.assertEqual(self.upload().status_code, 502)
        self.assertIn('Gist 123 (HTTP 403)', logs.output[0])

    def test_metadata_is_validated(self):
        for values in [{'words': '0'}, {'contactEmail': 'invalid'}, {'url': 'javascript:foo'}, {'url': 'https://[bad'}, {'url': 'https://example.test:bad'},
                       {'characteristics[0].min': '10'}, {'characteristics[0].min': 'NaN'}]:
            with self.subTest(values=values): self.assertEqual(self.upload(**values).status_code, 422)

    def test_failed_attachment_never_reports_success_or_creates_issue(self):
        client = self.github([httpx.Response(403, json={'message': 'denied'})])
        with patch.object(main.httpx, 'AsyncClient', return_value=client):
            self.assertEqual(self.upload().status_code, 502)
        self.assertEqual(client.post.await_count, 1)

    def test_success_includes_characteristics_and_attachment(self):
        client = self.github([httpx.Response(201, json={'id': '123', 'html_url': 'https://gist.github.com/123'}),
                              httpx.Response(201, json={'html_url': 'https://github.com/audit/audit/issues/1'})])
        with patch.object(main.httpx, 'AsyncClient', return_value=client):
            response = self.upload()
        self.assertEqual(response.status_code, 200)
        body = client.post.await_args_list[1].kwargs['json']['body']
        self.assertIn('**Contact:**', body)
        self.assertIn('**Characteristics and ranges:**', body)
        self.assertIn('[Download file]', body)
        self.assertIn('Arousal: min=1, max=9', body); self.assertIn('https://gist.github.com/123', body)

    def test_issue_failure_rolls_back_attachment(self):
        client = self.github([httpx.Response(201, json={'id': '123', 'html_url': 'https://gist.github.com/123'}), httpx.Response(500)])
        with patch.object(main.httpx, 'AsyncClient', return_value=client): self.assertEqual(self.upload().status_code, 502)
        client.delete.assert_awaited_once()

    def test_search_validation_returns_422(self):
        response = self.client.post('/api/sparql-query', json={'selectedBases': []})
        self.assertEqual(response.status_code, 422)

    def test_search_missing_endpoint_is_503(self):
        with patch.object(main, 'SPARQL_ENDPOINT', ''):
            self.assertEqual(self.client.post('/api/sparql-query', json={'selectedBases': [{'id': 'redondo_2005'}]}).status_code, 503)

    def test_endpoint_failure_and_timeout_are_reported(self):
        for error, code in [(httpx.ConnectError('offline'), 502), (httpx.ReadTimeout('slow'), 504)]:
            client = self.github([]); client.post.side_effect = error
            with patch.object(main, 'SPARQL_ENDPOINT', 'https://example.test'), patch.object(main.httpx, 'AsyncClient', return_value=client):
                self.assertEqual(self.client.post('/api/sparql-query', json={'selectedBases': [{'id': 'redondo_2005'}]}).status_code, code)

    def test_read_only_console_accepts_protocol_variants(self):
        result = httpx.Response(200, json={'boolean': True})
        with patch.object(main, 'execute_query', new=AsyncMock(return_value=result)):
            self.assertEqual(self.client.get('/api/sparql', params={'query': 'ASK { ?s ?p ?o }'}).json(), {'boolean': True})
            self.assertEqual(self.client.post('/api/sparql', data={'query': 'ASK { ?s ?p ?o }'}).status_code, 200)
            self.assertEqual(self.client.post('/api/sparql', content='ASK { ?s ?p ?o }', headers={'Content-Type': 'application/sparql-query'}).status_code, 200)

    def test_console_blocks_updates_and_remote_sources(self):
        for query in ['DROP ALL', 'SELECT * WHERE { SERVICE <https://example.test> { ?s ?p ?o } }',
                      'SELECT * FROM <https://example.test> WHERE { ?s ?p ?o }', 'garbage']:
            with self.subTest(query=query): self.assertEqual(self.client.get('/api/sparql', params={'query': query}).status_code, 422)

    def test_console_limits_are_enforced_at_top_level(self):
        for query in ['SELECT * WHERE { ?s ?p ?o }', 'SELECT * WHERE { ?s ?p ?o } LIMIT 1001',
                      'SELECT * WHERE { { SELECT * WHERE { ?s ?p ?o } LIMIT 1 } }']:
            with self.subTest(query=query): self.assertEqual(self.client.get('/api/sparql', params={'query': query}).status_code, 422)
        with patch.object(main, 'execute_query', new=AsyncMock(return_value=httpx.Response(200, json={'head': {}, 'results': {'bindings': []}}))):
            self.assertEqual(self.client.get('/api/sparql', params={'query': 'SELECT * WHERE { ?s ?p ?o } LIMIT 1000'}).status_code, 200)

    def test_search_bad_endpoint_data_is_502(self):
        with patch.object(main, 'execute_query', new=AsyncMock(return_value=httpx.Response(200, json={'bad': 'data'}))):
            self.assertEqual(self.client.post('/api/sparql-query', json={'selectedBases': [{'id': 'redondo_2005'}]}).status_code, 502)

if __name__ == '__main__': unittest.main()
