"""HTTP API for the catalogue, word finder and dataset proposals."""
from collections import deque
import csv
import io
import json
import logging
import os
import re
import time
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlparse

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from rdflib.plugins.sparql.parser import parseQuery
from starlette.responses import Response
from starlette.exceptions import HTTPException as StarletteHTTPException
from fastapi.exceptions import RequestValidationError

from assistant import Conversation, generate_plan
from search import CATALOG, SearchRequest, build_sparql, format_results
from errors import http_error, validation_error

load_dotenv(Path(__file__).with_name('.env'))
logger = logging.getLogger(__name__)
SPARQL_ENDPOINT = os.getenv('SPARQL_ENDPOINT', 'https://kg.app.citius.gal/data/sparql/emofinder/query')
MAX_UPLOAD_BYTES = 1_000_000
app = FastAPI()
app.add_exception_handler(StarletteHTTPException, http_error)
app.add_exception_handler(RequestValidationError, validation_error)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[x.strip() for x in os.getenv('CORS_ORIGINS', 'http://localhost:5173,http://127.0.0.1:5173').split(',') if x.strip()],
    allow_methods=['GET', 'POST'],
    allow_headers=['Content-Type'],
)

@app.get('/api/catalog')
def catalog():
    return CATALOG

@app.get('/api/health')
def health():
    return {'status': 'ok', 'searchConfigured': bool(SPARQL_ENDPOINT),
            'assistantConfigured': bool(os.getenv('DATABRICKS_TOKEN') and os.getenv('DATABRICKS_BASE_URL', '').startswith('https://')),
            'uploadsConfigured': all(os.getenv(x) for x in ('GITHUB_OWNER', 'GITHUB_REPO', 'GITHUB_TOKEN'))}

async def execute_query(query: str):
    if not SPARQL_ENDPOINT:
        raise HTTPException(503, 'The search service is not configured.')
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=5.0)) as client:
            response = await client.post(SPARQL_ENDPOINT, content=query.encode('utf-8'), headers={
                'Content-Type': 'application/sparql-query', 'Accept': 'application/sparql-results+json',
            })
    except httpx.TimeoutException as exc:
        raise HTTPException(504, 'The query took too long. Select fewer datasets or narrow the filters.') from exc
    except httpx.RequestError as exc:
        raise HTTPException(502, 'Could not connect to the knowledge graph.') from exc
    if response.status_code >= 300:
        logger.warning('SPARQL endpoint returned %s', response.status_code)
        raise HTTPException(502, 'The knowledge graph could not resolve the query.')
    return response

@app.post('/api/sparql-query')
async def sparql_query(search: SearchRequest):
    response = await execute_query(build_sparql(search))
    try:
        return format_results(response.json(), search)
    except (ValueError, KeyError, TypeError) as exc:
        logger.exception('Invalid SPARQL result')
        raise HTTPException(502, 'The graph returned an invalid response.') from exc

def validate_console_query(query: str, *, assistant=False):
    if not query.strip() or len(query) > 20_000:
        raise HTTPException(422, 'Enter a query of up to 20,000 characters.')
    try:
        parsed = parseQuery(query)
    except Exception as exc:
        raise HTTPException(422, 'The SPARQL query syntax is invalid.') from exc
    if parsed[1].name not in ('SelectQuery', 'AskQuery'):
        raise HTTPException(422, 'Only SELECT and ASK queries are allowed.')
    def forbidden(node):
        if getattr(node, 'name', None) in ('ServiceGraphPattern', 'DatasetClause'):
            return True
        if assistant and (getattr(node, 'name', None) in ('GraphGraphPattern', 'Function', 'FunctionCall')
                          or (getattr(node, 'name', None) == 'PathElt' and node.get('mod') in ('*', '+'))):
            return True
        if isinstance(node, dict):
            return any(forbidden(v) for v in node.values())
        if isinstance(node, (list, tuple)) or hasattr(node, 'as_list'):
            return any(forbidden(v) for v in node)
        return False
    if forbidden(parsed):
        raise HTTPException(422, 'SERVICE and FROM are not allowed in this console.')
    if parsed[1].name == 'SelectQuery':
        limits = parsed[1]['limitoffset'] if 'limitoffset' in parsed[1] else {}
        if 'limit' not in limits or int(limits['limit']) > 1000 or (assistant and not int(limits['limit'])):
            raise HTTPException(422, 'SELECT queries must include a LIMIT of up to 1000 results.')

# Each API worker has one shared inference budget, including direct requests
# to the published backend port. The production overlay supplies the limit.
ASSISTANT_PER_MINUTE = int(os.getenv('ASSISTANT_PER_MINUTE', '0'))
assistant_requests = deque()


@app.post('/api/assistant')
async def ask_assistant(chat: Conversation):
    if ASSISTANT_PER_MINUTE > 0:
        now = time.monotonic()
        while assistant_requests and assistant_requests[0] <= now - 60:
            assistant_requests.popleft()
        if len(assistant_requests) >= ASSISTANT_PER_MINUTE:
            raise HTTPException(429, 'The assistant is busy. Please try again in a minute.')
        assistant_requests.append(now)
    plan = await generate_plan(chat)
    if not plan.sparql:
        return {'plan': plan}
    try:
        validate_console_query(plan.sparql, assistant=True)
    except HTTPException as exc:
        raise HTTPException(502, 'The assistant could not generate a valid query. Try rephrasing.') from exc
    response = await execute_query(plan.sparql)
    try:
        data = response.json()
        if isinstance(data.get('boolean'), bool):
            return {'plan': plan, 'boolean': data['boolean']}
        columns = data['head']['vars']
        rows = data['results']['bindings']
        if not (isinstance(columns, list) and all(isinstance(k, str) for k in columns)
                and isinstance(rows, list) and len(rows) <= 1000
                and all(isinstance(row, dict) and all(isinstance(cell['value'], str)
                        and isinstance(cell.get('datatype', ''), str) for cell in row.values()) for row in rows)):
            raise ValueError
        return {'plan': plan, 'columns': columns, 'rows': rows}
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise HTTPException(502, 'The graph returned an invalid response.') from exc


@app.api_route('/api/sparql', methods=['GET', 'POST'])
async def sparql_console(request: Request):
    if request.method == 'GET':
        query = request.query_params.get('query', '')
    elif request.headers.get('content-type', '').startswith('application/sparql-query'):
        body = await request.body()
        if len(body) > 80_000:
            raise HTTPException(413, 'The query is too large.')
        try:
            query = body.decode('utf-8')
        except UnicodeDecodeError as exc:
            raise HTTPException(422, 'The query must use UTF-8 encoding.') from exc
    else:
        query = str((await request.form()).get('query', ''))
    validate_console_query(query)
    response = await execute_query(query)
    return Response(content=response.content, media_type='application/sparql-results+json')

def validate_dataset(filename: str, contents: bytes):
    if not contents:
        raise HTTPException(422, 'The file is empty.')
    try:
        text = contents.decode('utf-8-sig')
    except UnicodeDecodeError as exc:
        raise HTTPException(422, 'The file must use UTF-8 encoding.') from exc
    suffix = Path(filename).suffix.lower()
    try:
        if suffix == '.json':
            def reject_constant(value):
                raise ValueError(f'Invalid JSON number: {value}')

            def unique_object(items):
                record = dict(items)
                if len(record) != len(items) or any(not key.strip() for key in record):
                    raise ValueError('Duplicate or empty key')
                return record

            data = json.loads(text, parse_constant=reject_constant, object_pairs_hook=unique_object)
            if isinstance(data, dict):
                data = [data]
            if not isinstance(data, list) or not data or not all(isinstance(row, dict) and row for row in data):
                raise ValueError('Expected one or more JSON records')
        elif suffix == '.csv':
            sample = re.sub(r'"(?:[^"\n]|"")*"', '', text.partition('\n')[0])
            delimiter = max((',', ';', '\t'), key=sample.count)
            rows = csv.reader(io.StringIO(text, newline=''), delimiter=delimiter, strict=True)
            header = [field.strip() for field in next(rows, [])]
            if not header or not all(header) or len(set(header)) != len(header):
                raise ValueError('Missing or duplicate CSV column')
            records = 0
            for row in rows:
                if not row:
                    continue
                if len(row) != len(header) or not any(field.strip() for field in row):
                    raise ValueError('Invalid CSV record')
                records += 1
            if not records:
                raise ValueError('Missing CSV records')
        else:
            raise HTTPException(422, 'Only CSV and JSON files are supported.')
    except (ValueError, csv.Error, RecursionError) as exc:
        raise HTTPException(422, 'The CSV or JSON file content is invalid.') from exc
    return text

@app.post('/api/create-issue')
async def create_issue(
    request: Request,
    contactName: str = Form(..., min_length=1, max_length=200),
    contactEmail: str = Form(..., max_length=254),
    fileName: str = Form(..., min_length=1, max_length=200),
    paper: str = Form(..., min_length=1, max_length=2000),
    url: str = Form(..., max_length=2000),
    words: int = Form(..., gt=0),
    datasetFile: UploadFile = File(...),
):
    owner, repo, token = (os.getenv(x) for x in ('GITHUB_OWNER', 'GITHUB_REPO', 'GITHUB_TOKEN'))
    if not all((owner, repo, token)):
        raise HTTPException(503, 'Dataset proposals are not configured.')
    if not all(x.strip() for x in (contactName, fileName, paper)):
        raise HTTPException(422, 'Complete the required fields.')
    if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', contactEmail):
        raise HTTPException(422, 'The contact email is invalid.')
    try:
        paper_url = urlparse(url)
        valid_url = paper_url.scheme in ('http', 'https') and paper_url.hostname and not re.search(r'\s', url)
        _ = paper_url.port  # Validate the optional port.
    except ValueError:
        valid_url = False
    if not valid_url:
        raise HTTPException(422, 'The paper URL must be an HTTP or HTTPS address.')
    contents = await datasetFile.read(MAX_UPLOAD_BYTES + 1)
    if len(contents) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, 'The file exceeds the 1 MB limit.')
    filename = Path(datasetFile.filename or '').name
    text = validate_dataset(filename, contents)
    form = await request.form()
    chars = []
    indexes = sorted({int(m.group(1)) for key in form if (m := re.fullmatch(r'characteristics\[(\d+)\]\.name', key))})
    if len(indexes) > 50:
        raise HTTPException(422, 'A maximum of 50 characteristics is allowed.')
    for idx in indexes:
        name = str(form[f'characteristics[{idx}].name']).strip()
        if not name or len(name) > 200:
            raise HTTPException(422, 'Enter a valid name for each characteristic.')
        low, high = (str(form.get(f'characteristics[{idx}].{key}', '')).strip() for key in ('min', 'max'))
        try:
            bounds = [Decimal(x) for x in (low, high) if x]
            if any(not x.is_finite() for x in bounds) or (low and high and Decimal(low) > Decimal(high)):
                raise ValueError('Invalid range')
        except (ValueError, ArithmeticError) as exc:
            raise HTTPException(422, 'Ranges must contain finite numbers with minimum ≤ maximum.') from exc
        chars.append(f'- {name}: min={low or "N/A"}, max={high or "N/A"}')
    headers = {'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json'}
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            gist = await client.post('https://api.github.com/gists', headers=headers, json={
                'description': f'Dataset proposal: {fileName}', 'public': False,
                'files': {filename: {'content': text}},
            })
            if gist.status_code >= 300:
                raise HTTPException(502, 'Could not save the file. The proposal has not been submitted.')
            gist_data = gist.json()
            if not gist_data.get('html_url'):
                raise HTTPException(502, 'The file storage service did not return an attachment link.')
            body = (f'**Contact:** {contactName} ({contactEmail})\n'
                    f'**Dataset:** {fileName}\n**Reference paper:** {paper}\n**URL:** {url}\n'
                    f'**Number of words:** {words}\n\n'
                    '**Characteristics and ranges:**\n' + ('\n'.join(chars) or '- Not provided') +
                    f'\n\n[Download file]({gist_data["html_url"]})\n')
            issue = await client.post(f'https://api.github.com/repos/{owner}/{repo}/issues', headers=headers,
                                      json={'title': f'New dataset: {fileName}', 'body': body, 'labels': ['dataset']})
            if issue.status_code >= 300 or not issue.json().get('html_url'):
                if gist_data.get('id'):
                    try:
                        cleanup = await client.delete(f'https://api.github.com/gists/{gist_data["id"]}', headers=headers)
                        if cleanup.status_code not in (204, 404):
                            logger.warning('Attachment cleanup failed for Gist %s (HTTP %s)',
                                           gist_data['id'], cleanup.status_code)
                    except httpx.RequestError:
                        logger.warning('Could not remove attachment after failed proposal')
                raise HTTPException(502, 'Could not create the proposal. Please try again later.')
            return {'url': issue.json()['html_url']}
    except httpx.TimeoutException as exc:
        raise HTTPException(504, 'GitHub took too long. Check whether the proposal was created before submitting again.') from exc
    except (httpx.RequestError, ValueError, KeyError) as exc:
        raise HTTPException(502, 'Could not complete the submission to GitHub.') from exc
