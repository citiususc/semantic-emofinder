"""Update an existing emoFinder Compose installation on the Docker host."""
import argparse
import fcntl
import getpass
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen

from graph import sync_graph

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = 'https://kg.app.citius.gal/emofinder/'
LABEL = 'com.docker.compose.'
STATE = Path.home() / '.config' / 'emofinder'
OVERRIDE = STATE / 'compose.json'
CREDENTIALS = STATE / 'databricks.env'


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def discover():
    found = {}
    for service in ('backend', 'frontend'):
        name = 'emofinder-' + service
        labels = json.loads(output('docker', 'inspect', '--format', '{{json .Config.Labels}}', name)) or {}
        if labels.get(LABEL + 'service') != service:
            sys.exit('Unexpected Compose service for ' + name)
        found[service] = (name, service, labels)
    if output('docker', 'inspect', '--format', '{{.State.Running}}', 'fuseki') != 'true' or not any(
            x.endswith(':3030') for x in output('docker', 'port', 'fuseki', '3030/tcp').splitlines()):
        sys.exit('Expected the local fuseki container to be running.')
    return found


def compose_args(found):
    def metadata(labels):
        return tuple(labels.get(LABEL + key, '') for key in
                     ('project', 'project.working_dir', 'project.config_files', 'project.environment_file'))

    project, directory, files, env = metadata(found['backend'][2])
    if not all((project, directory, files)) or metadata(found['frontend'][2]) != (project, directory, files, env):
        sys.exit('Cannot confirm a single Compose project and configuration for both containers.')
    configs = [Path(f) for f in files.split(',') if Path(f) != OVERRIDE]
    if configs != [Path('/home/citius/docker-compose.yml')]:
        sys.exit('Unexpected original Compose configuration.')
    if not all(f.is_absolute() and f.is_file() for f in configs) or not Path(directory).is_dir():
        sys.exit('Original Compose files or project directory unavailable. Run on the Docker host.')
    args = ['docker', 'compose', '--project-directory', directory, '-p', project]
    for path in env.split(','):
        if path:
            args.extend(['--env-file', path])
    for path in configs:
        args.extend(['-f', str(path)])
    return args


def write_private(path, text):
    temporary = path.with_suffix('.tmp')
    with temporary.open('x') as stream:
        stream.write(text)
    temporary.replace(path)


def configure():
    url = input('Databricks gateway URL (ending in /ai-gateway/mlflow/v1): ').strip().rstrip('/')
    org = input('Databricks organization ID: ').strip()
    if not re.fullmatch(r'https://[a-zA-Z0-9.-]+\.databricks\.com/ai-gateway/mlflow/v1', url) or not org.isdigit():
        sys.exit('Invalid Databricks URL or organization ID.')
    token = getpass.getpass('Databricks token (hidden): ').strip()
    if not token or any(c.isspace() or c in "'\\$#" for c in token):
        sys.exit('Invalid token format.')
    write_private(CREDENTIALS, f'DATABRICKS_BASE_URL={url}\nDATABRICKS_ORG_ID={org}\nDATABRICKS_TOKEN={token}\n')


def probe(url):
    try:
        with urlopen(url, timeout=5) as response:
            if url.endswith('/api/health'):
                status = json.load(response)
                if not isinstance(status, dict) or status.get('status') != 'ok':
                    return 'unexpected API health response'
                missing = [key for key in ('searchConfigured', 'assistantConfigured') if not status.get(key)]
                if missing:
                    return 'missing configuration: ' + ', '.join(missing)
            elif b'/emofinder/assets/' not in response.read():
                return 'expected /emofinder/assets/ in the frontend HTML'
    except (TimeoutError, URLError) as error:
        if isinstance(getattr(error, 'reason', error), TimeoutError):
            return 'timed out'
        return f'{type(error).__name__}: {error}'
    except (OSError, ValueError) as error:
        return f'{type(error).__name__}: {error}'
    return None


def verify(*, strict=True):
    local = ('http://127.0.0.1:3000/api/health', 'http://127.0.0.1:5173/')
    public = (PUBLIC + 'api/health', PUBLIC)
    failures = []
    for label, urls, attempts in [('Local', local, 8), ('Public', public, 2)]:
        for attempt in range(1, attempts + 1):
            print(f'{label} health check {attempt}/{attempts}', flush=True)
            errors = [(url, probe(url)) for url in urls]
            if not any(error for _, error in errors):
                print(f'{label} API and frontend ready.', flush=True)
                break
            for url, error in errors:
                if error:
                    print(f'{url} — {error}', file=sys.stderr)
            if attempt < attempts:
                time.sleep(2)
        else:
            failures.append(label)
    if failures == ['Public']:
        if not strict and all(error == 'timed out' for _, error in errors):
            print('Warning: local checks passed but both public URLs timed out from this host. '
                  'Verify from another network: ' + PUBLIC, file=sys.stderr)
            return
        sys.exit('Local checks passed. The host could not verify the public site. '
                 'Check external access before redeploying.')
    if failures:
        sys.exit('Local checks failed. Check the published ports and container logs.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Inspect the deployment without making changes')
    parser.add_argument('--configure', action='store_true', help='Replace the local Databricks settings')
    parser.add_argument('--verify', action='store_true', help='Only test local and public web endpoints')
    args = parser.parse_args()
    if args.verify:
        verify()
        return
    os.umask(0o077)
    os.environ['COMPOSE_REMOVE_ORPHANS'] = 'false'
    lock = os.open(ROOT, os.O_RDONLY)  # Hold through process exit.
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    found = discover()
    compose = compose_args(found)
    services = [found[role][1] for role in ('backend', 'frontend')]
    config = json.loads(output(*compose, 'config', '--format', 'json'))['services']
    for name, service, _ in found.values():
        ids = output(*compose, 'ps', '-a', '-q', service).splitlines()
        if (service not in config or len(ids) != 1
                or not output('docker', 'inspect', '--format', '{{.Id}}', name).startswith(ids[0])):
            sys.exit('Container does not match Compose service: ' + service)
        print(service, '->', name)
    backend, frontend = services
    existing = config[backend].get('environment', {})
    configured = all(existing.get(k) for k in ('DATABRICKS_BASE_URL', 'DATABRICKS_TOKEN', 'DATABRICKS_ORG_ID'))
    if not existing.get('GITHUB_TOKEN') and output(
            'docker', 'inspect', '--format',
            '{{range .Config.Env}}{{if and (eq (index (split . "=") 0) "GITHUB_TOKEN") (ne . "GITHUB_TOKEN=")}}yes{{end}}{{end}}',
            found['backend'][0]):
        sys.exit('Original Compose configuration is missing GITHUB_TOKEN. Check the original env files.')
    if args.check:
        sync_graph(ROOT / 'kg/emo-kg.zip', STATE, check=True)
        print('Compose verified. Databricks settings present:', configured or CREDENTIALS.is_file())
        return
    STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
    if args.configure or (not configured and not CREDENTIALS.exists()):
        configure()
    tag = output('git', '-C', str(ROOT), 'rev-parse', '--short=12', 'HEAD')
    overrides = {}
    for role, (_, service, _) in found.items():
        overrides[service] = {'image': f'emofinder-local-{role}:{tag}', 'pull_policy': 'never'}
    overrides[backend]['environment'] = {'ASSISTANT_PER_MINUTE': existing.get('ASSISTANT_PER_MINUTE') or '10'}
    if CREDENTIALS.is_file():
        overrides[backend]['env_file'] = [str(CREDENTIALS)]
        if any(k.startswith('DATABRICKS_') for k in config[backend].get('environment', {})):
            # Compose environment keys take precedence over env_file, including blank values.
            for line in CREDENTIALS.read_text().splitlines():
                key, value = line.split('=', 1)
                os.environ[key] = value
                overrides[backend].setdefault('environment', {})[key] = '${' + key + ':?missing}'
    for role in ('backend', 'frontend'):
        image = overrides[found[role][1]]['image']
        build = ['docker', 'build', '-t', image]
        if role == 'frontend':
            build.extend(['--build-arg', 'VITE_BASE_PATH=/emofinder/', '--build-arg', 'VITE_API_URL=/emofinder'])
        subprocess.run([*build, str(ROOT / role)], check=True)
    write_private(OVERRIDE, json.dumps({'services': overrides}, indent=2))
    compose.extend(['-f', str(OVERRIDE)])
    subprocess.run([*compose, 'config', '--quiet'], check=True)
    sync_graph(ROOT / 'kg/emo-kg.zip', STATE)
    subprocess.run([*compose, 'up', '-d', '--no-deps', '--no-build', '--pull', 'never',
                    '--force-recreate', *services], check=True)
    verify(strict=False)


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(f'Command failed (exit {error.returncode}).')
