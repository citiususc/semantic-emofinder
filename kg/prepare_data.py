"""Prepare consistent lexical entry identifiers without changing source datasets."""
import csv
import shutil
from collections import defaultdict
from itertools import permutations
from pathlib import Path
from urllib.parse import urlparse

def prepare_inputs(source: Path, destination: Path):
    destination.mkdir(parents=True, exist_ok=True)
    files = sorted(source.glob('*.csv'))
    with (source / 'db_metadata.csv').open(encoding='utf-8-sig', newline='') as handle:
        reader = csv.DictReader(handle)
        fields = reader.fieldnames
        metadata = list(reader)
    for row in metadata:
        # A placeholder such as '-' must not become an invalid relative RDF IRI.
        if not urlparse(row.get('url', '')).scheme:
            row['url'] = ''
    with (destination / 'db_metadata.csv').open('w', encoding='utf-8', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader(); writer.writerows(metadata)
    # Rebuild both indexes from the same raw spellings as the annotation
    # templates. Legacy words_db.csv also contains unaccented duplicate entries.
    pairs = set()
    for path in files:
        if path.stem in ('words', 'words_db', 'db_metadata', 'exact_matches'):
            continue
        shutil.copyfile(path, destination / path.name)
        with path.open(encoding='utf-8-sig', newline='') as handle:
            for row in csv.DictReader(handle):
                word = row['palabra']
                if not word or not word.strip():
                    raise ValueError(f'Empty palabra in {path.name}')
                pairs.add((word, path.stem))
    ordered_pairs = sorted(pairs)
    with (destination / 'words_db.csv').open('w', encoding='utf-8', newline='') as handle:
        writer = csv.writer(handle); writer.writerow(['word', 'database']); writer.writerows(ordered_pairs)

    # The word column also supplies ontolex:writtenRep in mapping_metadata.yml.
    databases_by_word = defaultdict(list)
    for word, database in ordered_pairs:
        databases_by_word[word].append(database)
    with (destination / 'words.csv').open('w', encoding='utf-8', newline='') as handle:
        writer = csv.writer(handle); writer.writerow(['word']); writer.writerows((word,) for word in sorted(databases_by_word))
    with (destination / 'exact_matches.csv').open('w', encoding='utf-8', newline='') as handle:
        writer = csv.writer(handle)
        writer.writerow(['word', 'source_database', 'target_database'])
        for word, databases in databases_by_word.items():
            # Materialize both directions for RDF stores without SKOS inference.
            writer.writerows((word, source, target) for source, target in permutations(databases, 2))
    return pairs
