"""Synchronize just the default graph of the local emoFinder Fuseki dataset."""
import getpass
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import zipfile

BASE = 'http://127.0.0.1:3030/emofinder'
RESOURCE = b'https://w3id.org/citius-kg/emofinder/resource/'


def fingerprint(source, destination):
    # Graphs are sets: compression, order and duplicate lines are irrelevant.
    with destination.open('wb') as stream:
        subprocess.run(['sort', '-u', '-T', str(destination.parent), str(source)],
                       stdout=stream, env={**os.environ, 'LC_ALL': 'C'}, check=True)
    digest = hashlib.sha256()
    count = 0
    with destination.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
            count += chunk.count(b'\n')
    return digest.hexdigest(), count


class Fuseki:
    def __init__(self):
        self.auth = ''

    def request(self, path, *args):
        # curl reads credentials from stdin, never from process arguments or Git.
        for attempt in range(2):
            result = subprocess.run(['curl', '-q', '--noproxy', '*', '--silent', '--show-error',
                                     '--connect-timeout', '5', '--max-time', '1800',
                                     '--config', '-', '--write-out', '%{http_code}', *args, BASE + path],
                                    input=self.auth, stdout=subprocess.PIPE, text=True, check=True)
            if result.stdout.startswith('2'):
                return
            if result.stdout not in ('401', '403') or self.auth:
                sys.exit(f'Fuseki {path} returned HTTP {result.stdout}. Check the dataset and permissions.')
            user = os.getenv('FUSEKI_USER', 'admin')
            password = os.getenv('FUSEKI_PASSWORD') or getpass.getpass('Fuseki password for ' + user + ': ')
            if not password or any(c in user + password for c in '\n\r'):
                sys.exit('Invalid Fuseki credentials.')
            self.auth = 'anyauth\nuser = ' + json.dumps(user + ':' + password, ensure_ascii=False) + '\n'

    def count(self, temp):
        response = temp / 'count.json'
        self.request('/query', '--data-urlencode', 'query=SELECT (COUNT(*) AS ?n) WHERE { ?s ?p ?o }',
                     '-H', 'Accept: application/sparql-results+json', '-o', str(response))
        return int(json.loads(response.read_text())['results']['bindings'][0]['n']['value'])

    def replace(self, path):
        # One Graph Store PUT, never CLEAR followed by an independent upload.
        self.request('/data?default', '--upload-file', str(path), '-H', 'Content-Type: application/n-triples',
                     '-o', os.devnull)


def sync_graph(archive, state, check=False):
    fuseki = Fuseki()
    with TemporaryDirectory(prefix='emofinder-graph-') as directory:
        temp = Path(directory)
        source, live = temp / 'release.nt', temp / 'live.nt'
        with zipfile.ZipFile(archive) as dump:
            if dump.namelist().count('knowledge-graph.nt') != 1:
                sys.exit('Expected one knowledge-graph.nt in the release ZIP.')
            with dump.open('knowledge-graph.nt') as data, source.open('wb') as handle:
                shutil.copyfileobj(data, handle, 1024 * 1024)
        checksum = hashlib.sha256()
        with source.open('rb') as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b''):
                checksum.update(chunk)
        marker = state / 'graph.json'
        previous = json.loads(marker.read_text()) if marker.exists() else {}
        count = fuseki.count(temp)
        if not check and previous.get('sha256') == checksum.hexdigest() and previous.get('triples') == count:
            print('Fuseki already has the deployed snapshot.', count, 'triples.')
            return
        print('Checking RDF snapshot against the default graph of', BASE, flush=True)
        target = temp / 'sorted.nt'
        digest, expected = fingerprint(source, target)
        with target.open('rb') as stream:
            if not expected or not any(RESOURCE in row and b'emolex#affects>' in row for row in stream):
                sys.exit('Empty or unrecognized emoFinder graph.')
        fuseki.request('/query', '--data-urlencode', 'query=CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }',
                       '-H', 'Accept: application/n-triples', '-o', str(live))
        current, exported = fingerprint(live, target)
        if exported != count:
            sys.exit('Incomplete Fuseki export. No changes made.')
        if count:
            with live.open('rb') as previous_graph:
                if not any(RESOURCE in row and b'emolex#affects>' in row for row in previous_graph):
                    sys.exit('The current default graph is not recognized as emoFinder.')
        if digest != current:
            print(f'Graph differs. Current triples {count}, release triples {expected}.')
            if check:
                return
            if not count:
                sys.exit('Unexpected empty graph. Verify the dataset before initializing it.')
            fuseki.replace(source)
            if fuseki.count(temp) != expected:
                if count:
                    fuseki.replace(live)
                    if fuseki.count(temp) != count:
                        sys.exit('Could not verify the restored graph. Inspect Fuseki.')
                sys.exit('Unexpected triple count after loading. Deployment stopped.')
        if not check:
            pending = marker.with_suffix('.tmp')
            pending.write_text(json.dumps({'sha256': checksum.hexdigest(), 'triples': expected}))
            pending.replace(marker)
        print('Fuseki verified.', expected, 'triples.')
