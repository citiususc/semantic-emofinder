# Semantic emoFinder

A word finder for emotional and psycholinguistic norms, backed by an RDF knowledge graph, a FastAPI API and a React frontend.

## Run locally

Requires Python 3.11 or later and Node 22.12 or later:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn main:app --app-dir backend --port 3000
```

In another terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open the URL printed by Vite. The frontend proxies `/api` to the local backend. Set `API_PROXY_TARGET` to change the development proxy target, or `VITE_API_URL` to use an API on another origin. `VITE_BASE_PATH` sets the frontend's public path; deployments under a subpath must serve the assets there and forward `/api` to the backend.

The backend uses emoFinder's public endpoint by default. Copy `backend/.env.example` to `backend/.env` to change `SPARQL_ENDPOINT` or configure dataset proposals. GitHub credentials are optional for searches and are not copied into Docker images. For an API on another origin, set `CORS_ORIGINS` to the allowed frontend origins.

With Docker Compose 2.24 or later:

```bash
docker compose up --build
```

The frontend is served at `http://localhost:5173`. Nginx forwards `/api` to the backend container.

## Update the existing CiTIUS installation

Run on the Docker host with Git, curl, GNU sort, Python 3.11+ and Docker Compose 2.24+. After merging the release into main, use a dedicated checkout. This command works for first installation of the updater and later updates.

```bash
d="$HOME/emofinder-updater"; (if [ -d "$d/.git" ]; then git -C "$d" pull --ff-only origin main; else git clone --depth 1 -b main https://github.com/citiususc/semantic-emofinder.git "$d"; fi) && python3 "$d/deploy/citius.py"
```

The updater locates the existing frontend and backend via Compose labels. It expects emofinder-frontend, emofinder-backend and fuseki on the CiTIUS host with the original /home/citius/docker-compose.yml. Run `python3 "$HOME/emofinder-updater/deploy/citius.py" --check` to inspect without deploying. Keep the original Compose files, credentials, networks, port mappings and external proxy in place. The updater builds images for `/emofinder/` and recreates only these two services. Use this updater for future releases because the original Compose files alone may still reference old sources. The deployment sets a limit of 10 inference requests per minute per backend worker by default. Override it with ASSISTANT_PER_MINUTE in the backend environment. Set billing limits in Databricks separately.

The source of truth for Apache Jena is `kg/emo-kg.zip`. Rebuild and commit it when changing data or mappings. The updater checks the uncompressed N-Triples SHA-256 and live triple count. With a new archive or missing marker it compares sorted unique N-Triples against the current default graph. The first comparison needs several GB of temporary storage. A different RDF serialization can trigger a reload. To force a full comparison after external edits with unchanged counts, run with `--check` and remove the local graph.json marker before deploying if necessary.

Changes use Graph Store PUT to `http://127.0.0.1:3030/emofinder/data?default` on an existing transactional Fuseki dataset. This replaces all default graph data, including manual edits. It does not modify named graphs or restart Fuseki. The updater checks the count and attempts to restore the previous export on a count mismatch. Provide the Fuseki admin password if prompted. FUSEKI_USER and FUSEKI_PASSWORD are optional environment settings. The command stops on errors. The graph and container changes are separate operations and there is no automatic application rollback.

When prompted, enter the Databricks gateway URL, organization ID and token on the server. They are stored outside the checkout in `~/.config/emofinder/databricks.env` with owner-only permissions. Use `--configure` to rotate them. Run `python3 "$HOME/emofinder-updater/deploy/citius.py" --verify` to repeat only the HTTP checks without building, recreating containers or synchronizing Fuseki. The updater checks the API on port 3000 and the frontend on port 5173 separately from the public URL. Each failing URL is reported with the error seen on the host. If both local checks succeed and both public URLs time out, deployment prints a warning to verify externally. The standalone --verify command still returns an error in this case. The public check verifies that HTML loads and the API reports search and assistant configuration. It does not test the token or trigger inference. If that check fails, the new containers remain in place. Check their logs and proxy settings.

## Languages and API conventions

English is the default interface language. The navigation bar lets users switch between English and Spanish; the choice is saved locally. Switching languages preserves the current search and translates controls, characteristic names, result headings, CSV headings and application errors. Number formatting follows the selected language; CSV measurements retain their original precision.

The backend always uses English, including validation messages, result metadata and generated GitHub proposal labels, regardless of `Accept-Language`. Errors include stable codes that the frontend translates. Search results use `word` as the word column's key and SPARQL variable. Source words, dataset names, references, RDF identifiers and query contents retain their original values.

Interface translations live in `frontend/src/locales/en.json` and `es.json`. The API's error-code mapping lives in `backend/error_messages.json`.

## Interface

The finder opens at `#finder`. The three starter searches apply editable filters and run against the configured graph. Reset search clears the active results and restores the examples. The project page at `#about` explains the controls, measurement scales, filtering and exports, and links to the full ZIP. Dataset proposals and the advanced SPARQL console are available at `#databases` and `#sparql`.

The `#assistant` tab uses Qwen 3.5 122B A10B via Databricks Responses. Set `DATABRICKS_BASE_URL` (HTTPS gateway ending in `/ai-gateway/mlflow/v1`), `DATABRICKS_TOKEN` and, if required, `DATABRICKS_ORG_ID` in `backend/.env` and restart the API. Keep credentials server-side. The other tabs work without Databricks.

`POST /api/assistant` sends the question, catalogue and up to eight previous questions and plans to Databricks. The browser keeps the conversation in memory. Graph results stay out of the model context. Only validated SELECT (up to 1,000 rows) and ASK queries run against the configured graph. Review the generated query before using the data. Restrict access and set usage limits before enabling paid inference on a public server.

## Search rules

- Select at least one dataset. Empty filters are ignored; incomplete conditions are rejected. Without characteristics, results and CSV exports contain a unique list of words. Enabling “Include URIs” also adds dataset URIs in this case.
- “All characteristics (AND)” requires all filters; “Any characteristic (OR)” requires at least one. Conditions within a filter must match the same annotation.
- The “at least one dataset” / “all datasets” scope applies per characteristic to selected datasets that provide every measure used by that filter's conditions. Datasets without those measures are not required. A characteristic without conditions checks for its presence.
- Selecting a characteristic without an operator or value displays its measures. Missing measurements remain blank and zeros are preserved. Results show the original observations from all selected datasets containing the characteristic, even when some observations do not meet the threshold that matched the word.
- Grouped columns identify the dataset. Each measurement retains its annotation URI when “Include URIs” is enabled. Multiple values for the same measure are separated by ` | `; they are neither averaged nor overwritten.
- Pagination counts words, not observations: all measurements for a word stay on the same page. “Download page CSV” exports the visible page in its current order; “Export all CSV” fetches every page of the submitted search, ordered by word. Both retain the original precision. Only the displayed numbers are rounded.
- The browser stores up to 200 words per batch for the current search and preloads one batch ahead. Changing page size reuses those batches. If a request fails or is cancelled the last confirmed page stays visible. Export uses the same batches and fetches only missing data. A successful new search replaces the cache. Refreshing the browser clears it.
- The public catalogue lives in `backend/catalog.json` and is served through `/api/catalog`. Its classes and metrics must match the graph mappings. Datasets outside this catalogue cannot be selected in the Finder.
- The SPARQL console uses the same API and `SPARQL_ENDPOINT`. It accepts SELECT queries with LIMIT ≤ 1000 and ASK queries; updates, SERVICE and FROM are not allowed.

## Dataset proposals

The form creates a GitHub proposal for review; it does not automatically add the dataset to the graph. It requires `GITHUB_OWNER`, `GITHUB_REPO` and a `GITHUB_TOKEN` with access to issues and Gists. It accepts UTF-8 CSV or JSON files up to 1 MB. The file must be saved before the issue is created; failures are not reported as success. If GitHub rejects the issue, the API attempts to remove the attachment. After a timeout, check whether the issue was created before submitting again.

The proposal page checks `/api/health` before showing the form. CSV files must have unique nonempty column names and consistent records. Comma, semicolon and tab delimiters are supported. JSON files must contain a nonempty object or an array of nonempty objects with unique nonblank keys. Up to 50 characteristics can be supplied.

The issue includes the submitted name, email and metadata. The file is stored in an unlisted Gist, accessible to anyone with its link. The form explains this before submission.

## Build the graph

From the repository root, create a Python virtual environment for the graph build:

```bash
cd kg
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
./construct.sh
```

Optionally pass `--output /path/graph.nt`. The build generates temporary word indexes from the original `palabra` field of each dataset. The legacy `words.csv`, `words_db.csv` and `palabra_noaccents` columns are ignored. Only identical spellings generate bidirectional `skos:exactMatch` links across datasets.

Pass the original spelling directly to YARRRML templates. Morph-KGC 2.11.0 percent-encodes each IRI substitution once. For example, `año` becomes `a%C3%B1o` and `ano` stays `ano`. Pre-encoding would escape the percent signs again. Labels and written representations retain the original text. The build parses all triples and verifies annotation labels, lexical links and form spellings before replacing the output. The original CSV files are preserved.

`kg/knowledge-graph.nt` is generated and ignored by Git. `kg/emo-kg.zip` contains a distributable graph snapshot. A local rebuild does not change the remote endpoint. When migrating from the unaccented identifiers, replace the previous graph instead of appending to it. Some old identifiers represented several words and cannot be redirected unambiguously.

## Checks

With backend dependencies installed:

```bash
python -m unittest discover -s backend/tests -v
python -m unittest discover -s kg/tests -v
cd frontend
npm test
npm run build
```

Backend tests run queries against a small graph and mock GitHub; they create no real proposals or attachments. Run the graph tests with the KG virtual environment to include the Yatter and Morph-KGC integration test. The standard library tests also run without those dependencies. A full graph rebuild requires `kg/requirements.txt`.

YASGUI loads when the console is opened, separately from the Finder. Its distribution bundles older dependencies and produces audit and build warnings. Transitive dependency overrides do not necessarily fix code already bundled into the library. An upgrade or replacement needs separate verification before those warnings can be considered resolved.
