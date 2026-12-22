import json
import sys
import unittest
from pathlib import Path
from pydantic import ValidationError
from rdflib import Graph, Namespace, Literal, RDF, RDFS
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from search import SearchRequest, build_sparql, format_results, RESOURCE

E = Namespace('https://w3id.org/def/emolex#')
D = Namespace('http://purl.org/dc/terms/')
RB = Namespace('https://w3id.org/riverbench/schema/metadata#')
U = Namespace('https://example.test/')

class SearchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.graph = Graph()
        for base, scores in [('redondo_2005', (6, 2)), ('redondo_2007', (2, 6))]:
            for word, values in [('parcial', scores), ('completa', (7, 8)), ('cero', (0, 0)), ('una "palabra"', (3, 3))]:
                for characteristic, value in zip(['Arousal', 'Valence'], values):
                    annotation = U[f'{base}/{characteristic}/{word.replace(chr(34), "").replace(" ", "_")}']
                    cls.graph.add((annotation, RDF.type, E.Annotation))
                    cls.graph.add((annotation, RDF.type, E[characteristic]))
                    cls.graph.add((annotation, D.source, Namespace(RESOURCE)[base]))
                    cls.graph.add((annotation, RDFS.label, Literal(word)))
                    cls.graph.add((annotation, RB.mean, Literal(value)))
                    if base == 'redondo_2005':
                        cls.graph.add((annotation, RB.standardDeviation, Literal(0.123456789)))
        for base in ['alonso_2015', 'gonzalez_nosti_2014']:
            a = U[base]; cls.graph.add((a, RDF.type, E.Annotation)); cls.graph.add((a, RDF.type, E.AcquisitionAge))
            cls.graph.add((a, D.source, Namespace(RESOURCE)[base])); cls.graph.add((a, RDFS.label, Literal('completa')))
            cls.graph.add((a, RB.mean, Literal(6)))
            if base == 'alonso_2015': cls.graph.add((a, RB.standardDeviation, Literal(0.1)))

    def request(self, **patch):
        data = {'selectedBases': [{'id': 'redondo_2005'}, {'id': 'redondo_2007'}]}
        data.update(patch)
        return SearchRequest(**data)

    def filt(self, char='Arousal', op='>', value='5', metric='rb:mean'):
        return {'characteristic': 'emolex:' + char, 'constraints': [{'measure': metric, 'operator': op, 'value': value}]}

    def execute(self, request):
        raw = json.loads(self.graph.query(build_sparql(request)).serialize(format='json'))
        return format_results(raw, request)

    def words(self, request):
        return {r['word']['value'] for r in self.execute(request)['results']['bindings']}

    def test_text_filter_applies_to_entire_union_with_all_scope(self):
        request = self.request(searchText='par', dynamicFilters=[self.filt(), self.filt('Valence', '<', '7')],
                               options={'filtersMatch': 'any', 'criteriaScope': 'all'})
        self.assertEqual(self.words(request), {'parcial'})

    def test_plain_search_projects_only_words(self):
        query = build_sparql(self.request())
        self.assertNotIn('?base_id', query)
        self.assertNotIn('EXISTS', query)

    def test_text_modes(self):
        for mode, text in [('startsWith', 'comp'), ('endsWith', 'pleta'), ('contains', 'mple'), ('exact', 'COMPLETA')]:
            with self.subTest(mode=mode): self.assertEqual(self.words(self.request(matchType=mode, searchText=text)), {'completa'})
        self.assertEqual(self.words(self.request(matchType='words', searchText='completa, parcial,,')), {'completa', 'parcial'})

    def test_empty_filter_is_ignored(self):
        self.assertEqual(self.words(self.request(dynamicFilters=[{'characteristic': '', 'constraints': []}], searchText='comp')), {'completa'})

    def test_quotes_backslashes_and_newlines_are_safe(self):
        self.assertEqual(self.words(self.request(matchType='exact', searchText='una "palabra"')), {'una "palabra"'})
        self.assertEqual(self.words(self.request(searchText='"\\\n} UNION { ?s ?p ?o }#')), set())

    def test_and_is_default_and_or_is_explicit(self):
        filters = [self.filt(), self.filt('Valence')]
        self.assertEqual(self.words(self.request(dynamicFilters=filters, selectedBases=[{'id': 'redondo_2005'}])), {'completa'})
        self.assertEqual(self.words(self.request(dynamicFilters=filters, selectedBases=[{'id': 'redondo_2005'}], options={'filtersMatch': 'any'})), {'completa', 'parcial'})

    def test_scope_any_and_all(self):
        self.assertEqual(self.words(self.request(dynamicFilters=[self.filt()])), {'completa', 'parcial'})
        self.assertEqual(self.words(self.request(dynamicFilters=[self.filt()], options={'criteriaScope': 'all'})), {'completa'})

    def test_missing_characteristic_base_is_not_required(self):
        self.assertEqual(self.words(self.request(selectedBases=[{'id': 'redondo_2005'}, {'id': 'alonso_2015'}], dynamicFilters=[self.filt()], options={'criteriaScope': 'all'})), {'completa', 'parcial'})

    def test_missing_optional_measure_does_not_remove_base(self):
        result = self.execute(self.request(selectedBases=[{'id': 'alonso_2015'}, {'id': 'gonzalez_nosti_2014'}], dynamicFilters=[self.filt('AcquisitionAge', '', '')]))
        row = result['results']['bindings'][0]
        self.assertIn('gonzalez_nosti_2014__acquisition_age_mean', row)
        self.assertNotIn('gonzalez_nosti_2014__acquisition_age_standardDeviation', row)

    def test_all_scope_checks_only_bases_with_constrained_metric(self):
        request = self.request(selectedBases=[{'id': 'alonso_2015'}, {'id': 'gonzalez_nosti_2014'}], dynamicFilters=[self.filt('AcquisitionAge', '<', '1', 'rb:standardDeviation')], options={'criteriaScope': 'all'})
        self.assertEqual(self.words(request), {'completa'})

    def test_zero_is_preserved_in_projection(self):
        self.assertIn('cero', self.words(self.request(dynamicFilters=[self.filt(op='', value='')], options={'criteriaScope': 'all'})))

    def test_labels_do_not_depend_on_uris_or_client_input(self):
        r = self.request(selectedBases=[{'id': 'redondo_2005'}, {'id': 'alonso_2015', 'label': 'Alonso 2015" injected'}], options={'criteriaScope': 'all'})
        self.assertNotIn('2025', build_sparql(r)); self.assertNotIn('injected', build_sparql(r))
        result = self.execute(self.request(dynamicFilters=[self.filt()], options={'criteriaScope': 'all'}))
        self.assertTrue(any(c['label'].startswith('Redondo 2007 ·') for c in result['columns']))

    def test_precision_and_annotation_provenance(self):
        result = self.execute(self.request(searchText='comp', dynamicFilters=[self.filt(), self.filt('Valence')], options={'includeUris': True}))
        row = result['results']['bindings'][0]
        self.assertEqual(row['redondo_2005__arousal_standardDeviation']['value'], '0.123456789')
        self.assertNotEqual(row['redondo_2005__arousal_mean__annotation']['value'], row['redondo_2005__valence_mean__annotation']['value'])

    def test_repeated_metric_bounds(self):
        f = self.filt(); f['constraints'].append({'measure': 'rb:mean', 'operator': '<', 'value': '7'})
        self.assertEqual(self.words(self.request(dynamicFilters=[f])), {'parcial'})

    def test_word_pagination_does_not_split_measures(self):
        page1 = self.execute(self.request(pageSize=1, dynamicFilters=[self.filt(op='', value='')]))
        page2 = self.execute(self.request(pageSize=1, page=2, dynamicFilters=[self.filt(op='', value='')]))
        self.assertTrue(page1['meta']['hasMore']); self.assertEqual(page1['meta']['wordCount'], 1)
        self.assertNotEqual(page1['results']['bindings'][0]['word'], page2['results']['bindings'][0]['word'])
        self.assertIn('redondo_2005__arousal_mean', page1['results']['bindings'][0]); self.assertIn('redondo_2007__arousal_mean', page1['results']['bindings'][0])

    def test_invalid_requests(self):
        invalid = [dict(selectedBases=[]), dict(selectedBases=[{'id': 'unknown'}]), dict(dynamicFilters=[self.filt(value='0 || true')]),
                   dict(dynamicFilters=[self.filt(value='NaN')]), dict(dynamicFilters=[self.filt(value='1e9999999')]), dict(dynamicFilters=[self.filt(op='')]),
                   dict(dynamicFilters=[self.filt(metric='rb:unknown')]), dict(pageSize=201),
                   dict(dynamicFilters=[{'characteristic': 'emolex:Unknown'}]), dict(matchType='words', searchText=' , , ')]
        for patch in invalid:
            with self.subTest(patch=patch), self.assertRaises(ValidationError): self.request(**patch)

    def test_conflicting_observations_are_not_silently_overwritten(self):
        r = self.request(searchText='comp', dynamicFilters=[self.filt()])
        raw = json.loads(self.graph.query(build_sparql(r)).serialize(format='json'))
        duplicate = dict(raw['results']['bindings'][0]); duplicate['arousal_mean'] = {'type': 'literal', 'value': '999'}
        raw['results']['bindings'].append(duplicate)
        result = format_results(raw, r)
        self.assertIn('999', result['results']['bindings'][0]['redondo_2005__arousal_mean']['values'])

    def test_plain_search_returns_only_unique_words_without_uris(self):
        for grouped in (True, False):
            with self.subTest(grouped=grouped):
                result = self.execute(self.request(searchText='comp', options={'groupByBase': grouped, 'includeUris': False}))
                self.assertEqual(result['head']['vars'], ['word'])
                self.assertEqual(result['results']['bindings'], [{'word': {'type': 'literal', 'value': 'completa'}}])
                self.assertEqual(result['meta']['rowCount'], 1)

    def test_plain_search_respects_explicit_uris_without_adding_availability(self):
        for grouped in (True, False):
            with self.subTest(grouped=grouped):
                result = self.execute(self.request(searchText='comp', options={'groupByBase': grouped, 'includeUris': True}))
                self.assertEqual(result['meta']['rowCount'], 1)
                self.assertEqual(result['head']['vars'], ['word', 'redondo_2005__lexicon', 'redondo_2007__lexicon'])
                row = result['results']['bindings'][0]
                for base in ('redondo_2005', 'redondo_2007'):
                    self.assertEqual(row[f'{base}__lexicon'], {'type': 'uri', 'value': RESOURCE + base})
                self.assertFalse(any(key.endswith('__present') for key in row))

    def test_plain_search_word_list_is_paginated_without_duplicate_bases(self):
        result = self.execute(self.request(pageSize=1, options={'groupByBase': False}))
        self.assertEqual(len(result['results']['bindings']), 1)
        self.assertEqual(result['head']['vars'], ['word'])
        self.assertTrue(result['meta']['hasMore'])

    def test_measure_columns_include_separate_header_lines_and_keep_csv_label(self):
        result = self.execute(self.request(searchText='comp', dynamicFilters=[self.filt()], options={'includeUris': True}))
        column = next(c for c in result['columns'] if c['key'] == 'redondo_2005__arousal_mean')
        self.assertEqual(column['baseLabel'], 'Redondo 2005')
        self.assertEqual(column['characteristicLabel'], 'Arousal')
        self.assertEqual(column['metricLabel'], 'Mean')
        self.assertEqual(column['label'], 'Redondo 2005 · Arousal · Mean')
        annotation = next(c for c in result['columns'] if c['key'] == 'redondo_2005__arousal_mean__annotation')
        self.assertEqual(annotation['resourceLabel'], 'Annotation URI')
        self.assertFalse(annotation['numeric'])

    def test_conflicting_annotation_uris_are_preserved(self):
        from search import merge_cell
        cell = merge_cell({'type': 'uri', 'value': 'https://example.test/a'}, {'type': 'uri', 'value': 'https://example.test/b'})
        self.assertEqual(cell['values'], ['https://example.test/a', 'https://example.test/b'])
        self.assertEqual(cell['type'], 'literal')

if __name__ == '__main__': unittest.main()
