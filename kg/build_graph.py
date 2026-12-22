"""Build in a temporary directory and replace the old graph only on success."""
import argparse
import configparser
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import unquote
from prepare_data import prepare_inputs

ROOT = Path(__file__).resolve().parent

def verify_links(graph: Path):
    entries, references = set(), set()
    count = 0
    with graph.open(encoding='utf-8') as handle:
        for line in handle:
            count += 1
            if '<http://www.w3.org/ns/lemon/lime#entry>' in line:
                entries.add(line.split('> <', 2)[-1].split('>', 1)[0])
            elif '<https://w3id.org/def/emolex#affects>' in line:
                references.add(line.split('> <', 2)[-1].split('>', 1)[0])
    if not count or not references:
        raise ValueError('The generated graph is empty or contains no annotations.')
    missing = references - entries
    if missing:
        raise ValueError(f'{len(missing)} annotated entries are not linked from a lexicon: {sorted(missing)[:3]}')
    return count, len(references)

def verify_spellings(graph: Path, pairs):
    """Parse the full serialization and check the raw spelling behind each IRI."""
    from pyoxigraph import RdfFormat, parse

    resource = 'https://w3id.org/citius-kg/emofinder/resource/'
    missing = set(pairs)
    forms = {word for word, _ in pairs}
    for triple in parse(path=graph, format=RdfFormat.N_TRIPLES):
        predicate = triple.predicate.value
        if predicate == 'http://www.w3.org/ns/lemon/ontolex#writtenRep':
            word = triple.object.value
            if unquote(triple.subject.value.rsplit('/', 1)[1]) != word:
                raise ValueError(f'Form does not preserve spelling: {triple}')
            forms.discard(word)
        elif predicate == 'http://www.w3.org/2000/01/rdf-schema#label':
            if not triple.subject.value.startswith(resource + 'annotation/'):
                continue
            _, base, segment = triple.subject.value.rsplit('/', 2)
            word = triple.object.value
            if unquote(segment) != word or (word, base) not in pairs:
                raise ValueError(f'Annotation does not preserve spelling: {triple}')
            missing.discard((word, base))
        elif predicate == 'https://w3id.org/def/emolex#affects':
            _, base, segment = triple.subject.value.rsplit('/', 2)
            if triple.object.value != f'{resource}lexical_entry/{base}/{segment}':
                raise ValueError(f'Annotation points to a different lexical entry: {triple}')
    if missing or forms:
        raise ValueError(f'Missing annotations for {len(missing)} entries or forms for {len(forms)} words.')


def build(output: Path):
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    # Same filesystem as the output permits an atomic final replacement.
    with tempfile.TemporaryDirectory(prefix='.emofinder-build-', dir=output.parent) as temp:
        stage = Path(temp)
        pairs = prepare_inputs(ROOT / 'input_data', stage)
        config = configparser.ConfigParser()
        config.read(ROOT / 'config.ini')
        config.setdefault('CONFIGURATION', {}).update(
            output_file='knowledge-graph', output_format='N-TRIPLES', number_of_processes='2'
        )
        for mapping in sorted((ROOT / 'mapping_rules').glob('*.yml')):
            target = stage / f'{mapping.stem}.rml.ttl'
            subprocess.run([sys.executable, '-m', 'yatter', '-i', str(mapping), '-o', str(target)], cwd=stage, check=True)
            # Yatter gives all files the same base. Give relative triples-map
            # names such as arousal_0 a distinct IRI for each dataset.
            translation = target.read_text(encoding='utf-8')
            base = f'https://w3id.org/citius-kg/emofinder/mapping/{mapping.stem}/'
            translation = translation.replace('@base <http://example.com/ns#>.', f'@base <{base}> .', 1)
            target.write_text(translation, encoding='utf-8')
        with (stage / 'config.ini').open('w') as handle: config.write(handle)
        subprocess.run([sys.executable, '-m', 'morph_kgc', 'config.ini'], cwd=stage, check=True)
        generated = stage / 'knowledge-graph.nt'
        triples, entries = verify_links(generated)
        verify_spellings(generated, pairs)
        os.replace(generated, output)
        print(f'Verified graph: {triples} triples, {entries} annotated entries. Saved to {output}')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'knowledge-graph.nt')
    build(parser.parse_args().output)
