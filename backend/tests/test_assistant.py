import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import main
from assistant import Conversation, response_language


class AssistantTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.enterContext(patch.dict(os.environ, DATABRICKS_BASE_URL='https://gateway.test/v1',
                                     DATABRICKS_TOKEN='fake-secret', DATABRICKS_ORG_ID='123'))
        self.post = self.enterContext(patch('httpx.AsyncClient.post'))
        self.graph = self.enterContext(patch('main.execute_query'))

    def ask(self, plan, history=None, status=200):
        body = {'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps(plan)}]}]}
        self.post.return_value = httpx.Response(status, json=body, request=httpx.Request('POST', 'https://gateway.test'))
        return self.client.post('/api/assistant', json={'text': '¿Y año?', 'history': history or []})

    def test_language_per_turn(self):
        for text, expected in [('Compare the valence of calma, amor and alegría', 'en'),
                               ('¿Y solo para amor?', 'es'), ('Now only for alegría, please.', 'en'),
                               ('Show me "en el paraíso"', 'en'), ('Dame «the end»', 'es')]:
            fallback = 'es' if expected == 'en' else 'en'
            self.assertEqual(response_language(Conversation(text=text, language=fallback)), expected)
        chat = Conversation(text='alegría', language='en')
        self.assertEqual(response_language(chat), 'en')
        chat = Conversation(text='alegría', language='es', history=[{
            'text': 'Show me valence', 'plan': dict(status='clarification', explanation='Missing word', question='Which word?')}])
        self.assertEqual(response_language(chat), 'en')

    def test_inference_budget(self):
        plan = dict(status='unsupported', explanation='Unsupported')
        with patch.object(main, 'ASSISTANT_PER_MINUTE', 1), patch.object(main, 'assistant_requests', main.deque()):
            self.assertEqual(self.ask(plan).status_code, 200)
            self.assertEqual(self.ask(plan).status_code, 429)
            self.post.assert_awaited_once()
            main.assistant_requests[0] -= 61
            self.assertEqual(self.ask(plan).status_code, 200)

    def test_select(self):
        query = 'SELECT ?word WHERE { VALUES ?word { "año" } } LIMIT 1'
        result = {'head': {'vars': ['word']}, 'results': {'bindings': [{'word': {'value': 'año'}}]}}
        self.graph.return_value = httpx.Response(200, json=result)
        response = self.ask(dict(status='query', sparql=query, explanation='ok'),
                            [{'text': 'ano', 'plan': dict(status='clarification', explanation='ok', question='¿Qué palabra?')}])
        self.assertEqual(response.json()['rows'], result['results']['bindings'])
        self.graph.assert_awaited_once_with(query)
        req = self.post.call_args
        self.assertEqual(req.args[0], 'https://gateway.test/v1/responses')
        self.assertEqual(req.kwargs['headers']['Authorization'], 'Bearer fake-secret')
        payload = req.kwargs['json']
        self.assertEqual(payload['model'], 'system.ai.qwen35-122b-a10b')
        self.assertEqual([x['role'] for x in payload['input']], ['system', 'user', 'assistant', 'user'])
        self.assertNotIn('fake-secret', response.text)

    def test_ask(self):
        self.graph.return_value = httpx.Response(200, json={'boolean': False})
        self.assertIs(self.ask(dict(status='query', sparql='ASK {}', explanation='ok')).json()['boolean'], False)

    def test_no_query(self):
        for plan in [dict(status='clarification', question='Which study?'), dict(status='unsupported')]:
            self.assertEqual(self.ask(dict(plan, explanation='ok')).status_code, 200)
        self.graph.assert_not_called()

    def test_invalid_queries(self):
        for query in ['DELETE WHERE { ?a ?b ?c }', 'SELECT * WHERE {}', 'SELECT * WHERE {} LIMIT 1001',
                      'ASK { SERVICE <https://example.org> {} }', 'ASK FROM <https://example.org> {}',
                      'ASK { GRAPH ?g {} }', 'ASK { ?a <urn:edge>+ ?c }', 'ASK { FILTER(<urn:test>(1)) }']:
            with self.subTest(query=query):
                self.assertEqual(self.ask(dict(status='query', explanation='ok', sparql=query)).status_code, 502)
        self.graph.assert_not_called()

    def test_invalid_response(self):
        self.assertEqual(self.ask({'status': 'unsupported', 'sparql': 'ASK {}', 'explanation': 'x'}).status_code, 502)
        self.assertEqual(self.ask('invalid').status_code, 502)
        self.assertEqual(self.ask('fake-secret', status=401).status_code, 503)
        self.assertNotIn('fake-secret', self.ask('fake-secret', status=500).text)
        self.assertEqual(self.ask('Cannot create or query foundation model endpoints', status=400).status_code, 503)
        self.graph.assert_not_called()

    def test_invalid_request(self):
        for body in [{'text': ' '}, {'text': 'x', 'language': 'invalid'}, {'text': 'x' * 2001}, {'text': 'x', 'history': [{}] * 9},
                     {'text': 'x', 'model': 'different'}]:
            self.assertEqual(self.client.post('/api/assistant', json=body).status_code, 422)
        self.post.assert_not_called()
