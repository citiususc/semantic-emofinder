import csv
import sys
import shutil
from importlib.util import find_spec
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from prepare_data import prepare_inputs
from build_graph import build, verify_links, ROOT

class BuildTests(unittest.TestCase):
    def test_prepared_entries_match_every_dataset_reference(self):
        with tempfile.TemporaryDirectory() as temp:
            pairs = prepare_inputs(ROOT / 'input_data', Path(temp))
            for dataset in (ROOT / 'input_data').glob('*.csv'):
                with dataset.open(encoding='utf-8-sig', newline='') as handle:
                    rows = list(csv.DictReader(handle))
                if rows and 'palabra' in rows[0]:
                    for row in rows:
                        self.assertIn((row['palabra'], dataset.stem), pairs)
            self.assertIn(('ábaco', 'stadthagen_gonzalez_2017'), pairs)
            self.assertNotIn(('abaco', 'stadthagen_gonzalez_2017'), pairs)
            self.assertIn(('año', 'alonso_2015'), pairs)
            self.assertIn(('ano', 'alonso_2015'), pairs)
            self.assertIn(('False', 'hinojosa_2024'), pairs)
            self.assertIn(('True', 'hinojosa_2024'), pairs)
            with (Path(temp) / 'db_metadata.csv').open() as handle:
                metadata = list(csv.DictReader(handle))
            self.assertEqual(next(row['url'] for row in metadata if row['name'] == 'stadthagen_gonzalez_2017b'), '')

    def test_exact_matches_require_identical_written_representations(self):
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / 'source'
            source.mkdir()
            (source / 'db_metadata.csv').write_text('name,url\n', encoding='utf-8')
            (source / 'words_db.csv').write_text('word,database\narbol,legacy\n', encoding='utf-8')
            for base, words in [('first', ['árbol', 'árbol', 'Arbol']),
                                ('second', ['árbol', 'arbol']), ('third', ['árbol'])]:
                (source / f'{base}.csv').write_text('palabra\n' + '\n'.join(words), encoding='utf-8')
            destination = Path(temp) / 'prepared'
            prepare_inputs(source, destination)
            with (destination / 'exact_matches.csv').open(encoding='utf-8', newline='') as handle:
                matches = list(csv.reader(handle))
            self.assertEqual(matches, [
                ['word', 'source_database', 'target_database'],
                ['árbol', 'first', 'second'],
                ['árbol', 'first', 'third'],
                ['árbol', 'second', 'first'],
                ['árbol', 'second', 'third'],
                ['árbol', 'third', 'first'],
                ['árbol', 'third', 'second'],
            ])

    @unittest.skipUnless(find_spec('morph_kgc') and find_spec('yatter'), 'requires kg/requirements.txt')
    def test_morph_encodes_original_words_once(self):
        from pyoxigraph import RdfFormat, parse
        examples = {
            'año': 'a%C3%B1o', 'ano': 'ano', 'papá': 'pap%C3%A1', 'papa': 'papa',
            '¡hola!': '%C2%A1hola%21', '¿qué?': '%C2%BFqu%C3%A9%3F',
            'café con leche': 'caf%C3%A9%20con%20leche', 'rock & roll': 'rock%20%26%20roll',
            'a/b': 'a%2Fb', 'a%2Fb': 'a%252Fb',
        }
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / 'input_data'
            source.mkdir()
            (source / 'db_metadata.csv').write_text(
                'name,label,ref,url,public\nalonso_2015,Alonso,Ref,https://example.org,1\n')
            with (source / 'alonso_2015.csv').open('w', encoding='utf-8', newline='') as handle:
                writer = csv.writer(handle)
                writer.writerow(['palabra', 'edad_de_adquisicion_m', 'edad_de_adquisicion_sd'])
                for index, word in enumerate(examples):
                    writer.writerow([word, index, 1])
            rules = root / 'mapping_rules'
            rules.mkdir()
            config = '[CONFIGURATION]\nna_values = ,nan,#\n'
            for name in ('alonso_2015', 'metadata'):
                shutil.copy(ROOT / 'mapping_rules' / f'mapping_{name}.yml', rules)
                config += f'[{name}]\nmappings=mapping_{name}.rml.ttl\n'
            (root / 'config.ini').write_text(config)
            graph = root / 'test.nt'
            with patch('build_graph.ROOT', root):
                build(graph)
            means = {(t.subject.value.rsplit('/', 1)[1], float(t.object.value))
                     for t in parse(path=graph, format=RdfFormat.N_TRIPLES)
                     if t.predicate.value.endswith('#mean')}
            self.assertEqual(means, {(iri, i) for i, iri in enumerate(examples.values())})

    def test_existing_graph_is_preserved_when_build_fails(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / 'knowledge-graph.nt'; output.write_text('original')
            with patch('build_graph.subprocess.run', side_effect=RuntimeError('build failed')):
                with self.assertRaises(RuntimeError): build(output)
            self.assertEqual(output.read_text(), 'original')

    def test_verifier_rejects_disconnected_annotations(self):
        with tempfile.TemporaryDirectory() as temp:
            graph = Path(temp) / 'bad.nt'
            graph.write_text('<https://example.test/a> <https://w3id.org/def/emolex#affects> <https://example.test/e> .\n')
            with self.assertRaises(ValueError): verify_links(graph)
            with graph.open('a') as h: h.write('<https://example.test/lex> <http://www.w3.org/ns/lemon/lime#entry> <https://example.test/e> .\n')
            self.assertEqual(verify_links(graph), (2, 1))

if __name__ == '__main__': unittest.main()
