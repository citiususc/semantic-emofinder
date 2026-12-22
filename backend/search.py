"""Validated word search; the backend owns the public dataset catalogue."""
import copy
import json
import re
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Literal
from pydantic import BaseModel, Field, model_validator

CATALOG = json.loads(Path(__file__).with_name('catalog.json').read_text())
BASES = {base['id']: base for base in CATALOG}
RESOURCE = 'https://w3id.org/citius-kg/emofinder/resource/lexicon/'
PREFIXES = '''PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX emolex: <https://w3id.org/def/emolex#>
PREFIX rb: <https://w3id.org/riverbench/schema/metadata#>
PREFIX dcterms: <http://purl.org/dc/terms/>
'''

class Constraint(BaseModel):
    id: int = 0
    measure: str = Field(default='', max_length=100)
    operator: Literal['', '>', '>=', '<', '<=', '=', '!='] = ''
    value: str | int | float = ''

    @model_validator(mode='after')
    def validate_condition(self):
        if len(str(self.value)) > 200:
            raise ValueError('The numeric value is too long.')
        if bool(self.operator) != (str(self.value).strip() != ''):
            raise ValueError('Complete the operator and value of each condition.')
        if self.operator:
            try:
                number = Decimal(str(self.value))
            except InvalidOperation as exc:
                raise ValueError('The value must be numeric.') from exc
            if not number.is_finite() or number.copy_abs() > Decimal('1e100'):
                raise ValueError('The value must be a finite number with magnitude ≤ 1e100.')
            self.value = str(number)
        return self

class DynamicFilter(BaseModel):
    id: int = 0
    characteristic: str = Field(default='', max_length=100)
    constraints: list[Constraint] = Field(default_factory=list, max_length=20)

class SelectedBase(BaseModel):
    id: str
    label: str = ''  # Older clients may send labels; never trust them in queries.

class Options(BaseModel):
    criteriaScope: Literal['all', 'any'] = 'any'
    filtersMatch: Literal['all', 'any'] = 'all'
    groupByBase: bool = True
    includeUris: bool = False

class SearchRequest(BaseModel):
    matchType: Literal['startsWith', 'endsWith', 'contains', 'exact', 'words'] = 'startsWith'
    searchText: str = Field(default='', max_length=2000)
    dynamicFilters: list[DynamicFilter] = Field(default_factory=list, max_length=20)
    selectedBases: list[SelectedBase] = Field(min_length=1, max_length=len(CATALOG))
    options: Options = Field(default_factory=Options)
    page: int = Field(default=1, ge=1, le=10000)
    pageSize: int = Field(default=50, ge=1, le=200)

    @model_validator(mode='after')
    def validate_catalogue(self):
        ids = [base.id for base in self.selectedBases]
        if len(set(ids)) != len(ids) or any(base not in BASES for base in ids):
            raise ValueError('Select valid datasets without duplicates.')
        self.searchText = self.searchText.strip()
        if self.matchType == 'words' and not any(w.strip() for w in self.searchText.split(',')):
            raise ValueError('Enter at least one word in the list.')
        active = []
        for item in self.dynamicFilters:
            if not item.characteristic:
                if any(c.operator for c in item.constraints):
                    raise ValueError('Select a characteristic for each condition.')
                continue
            variables = [v for base in ids for v in BASES[base]['variables'] if v['variable_class'] == item.characteristic]
            if not variables:
                raise ValueError('The characteristic is unavailable in the selected datasets.')
            metrics = {m['metric'] for v in variables for m in v['metrics']}
            if any(c.measure not in metrics for c in item.constraints):
                raise ValueError('The measure is unavailable for this characteristic.')
            if not applicable_bases(item, ids):
                raise ValueError('No dataset contains all the measures requested in this filter.')
            active.append(item)
        self.dynamicFilters = active
        return self

def literal(value):
    return json.dumps(str(value), ensure_ascii=False)

def variable_name(characteristic, metric):
    name = re.sub(r'(?<!^)(?=[A-Z])', '_', characteristic.split(':')[-1]).lower()
    return f'{name}_{metric.split(":")[-1]}'

def applicable_bases(item, ids):
    required = {c.measure for c in item.constraints if c.operator}
    return [base for base in ids if any(v['variable_class'] == item.characteristic and
            required <= {m['metric'] for m in v['metrics']} for v in BASES[base]['variables'])]

def build_sparql(search: SearchRequest):
    ids = [base.id for base in search.selectedBases]
    values = ' '.join(f'<{RESOURCE}{base}>' for base in ids)
    eligibility = [] if search.dynamicFilters else [f'VALUES ?seedLexicon {{ {values} }}',
                   '?seed a emolex:Annotation; dcterms:source ?seedLexicon; rdfs:label ?word .']
    if search.searchText:
        if search.matchType == 'words':
            words = dict.fromkeys(w.strip().lower() for w in search.searchText.split(',') if w.strip())
            eligibility.append(f'FILTER(LCASE(STR(?word)) IN ({", ".join(literal(w) for w in words)}))')
        elif search.matchType == 'exact':
            eligibility.append(f'FILTER(LCASE(STR(?word)) = LCASE({literal(search.searchText)}))')
        else:
            function = {'startsWith': 'STRSTARTS', 'endsWith': 'STRENDS', 'contains': 'CONTAINS'}[search.matchType]
            eligibility.append(f'FILTER({function}(LCASE(STR(?word)), LCASE({literal(search.searchText)})))')
    conditions = []
    for idx, item in enumerate(search.dynamicFilters):
        candidates = applicable_bases(item, ids)
        def matching_words(base_ids, suffix):
            annotation = f'?condition_{idx}_{suffix}'
            parts = [f'VALUES ?conditionBase_{idx}_{suffix} {{ {" ".join(f"<{RESOURCE}{b}>" for b in base_ids)} }}',
                     f'{annotation} a {item.characteristic}; dcterms:source ?conditionBase_{idx}_{suffix}; rdfs:label ?word .']
            metric_vars = {}
            for c in item.constraints:
                if not c.operator:
                    continue
                if c.measure not in metric_vars:
                    metric_vars[c.measure] = f'?conditionValue_{idx}_{suffix}_{len(metric_vars)}'
                    parts.append(f'{annotation} {c.measure} {metric_vars[c.measure]} .')
                parts.append(f'FILTER({metric_vars[c.measure]} {c.operator} {c.value})')
            return '{ SELECT DISTINCT ?word WHERE { ' + '\n'.join(parts) + ' } }'
        if search.options.criteriaScope == 'all':
            conditions.append('{ ' + ' '.join(matching_words([base], str(n)) for n, base in enumerate(candidates)) + ' }')
        else:
            conditions.append(matching_words(candidates, 'any'))
    if conditions:
        # Join or union word sets once, instead of evaluating a correlated
        # EXISTS for every annotation of every potential word.
        eligibility.append((' ' if search.options.filtersMatch == 'all' else ' UNION ').join(conditions))
    word_query = f"""SELECT DISTINCT ?word WHERE {{ {' '.join(eligibility)} }}
        ORDER BY ?word LIMIT {search.pageSize + 1} OFFSET {(search.page - 1) * search.pageSize}"""
    if not search.dynamicFilters and not search.options.includeUris:
        return PREFIXES + word_query
    page = '{ ' + word_query + ' }'
    base_values = ' '.join(f'(<{RESOURCE}{base}> {literal(base)} {literal(BASES[base]["label"])})' for base in ids)
    rows = [page, f'VALUES (?lexicon ?base_id ?base) {{ {base_values} }}']
    projection = ['?word', '?base_id', '?base', '?lexicon']
    if search.dynamicFilters:
        branches = []
        for characteristic in dict.fromkeys(f.characteristic for f in search.dynamicFilters):
            metrics = dict.fromkeys(m['metric'] for base in ids for v in BASES[base]['variables']
                                    if v['variable_class'] == characteristic for m in v['metrics'])
            branch = [f'?annotation rdfs:label ?word; dcterms:source ?lexicon; a {characteristic} .',
                      f'BIND({literal(characteristic)} AS ?characteristic)']
            for metric in metrics:
                var = '?' + variable_name(characteristic, metric)
                branch.append(f'OPTIONAL {{ ?annotation {metric} {var} . }}')
                projection.append(var)
            branches.append('{ ' + '\n'.join(branch) + ' }')
        rows.append('{ ' + ' UNION '.join(branches) + ' }')
        projection += ['?annotation', '?characteristic']
    else:
        rows.append('?annotation rdfs:label ?word; dcterms:source ?lexicon; a emolex:Annotation .')
    return PREFIXES + '\nSELECT DISTINCT ' + ' '.join(dict.fromkeys(projection)) + '\nWHERE {\n' + '\n'.join(rows) + '\n} ORDER BY ?word ?base_id'

def format_results(data, search):
    rows = data['results']['bindings']
    if not isinstance(rows, list):
        raise ValueError('Expected SPARQL bindings')
    words = list(dict.fromkeys(row['word']['value'] for row in rows))
    has_more = len(words) > search.pageSize
    allowed = set(words[:search.pageSize])
    rows = [row for row in rows if row['word']['value'] in allowed]
    columns = {'word': {'key': 'word', 'label': 'Word'}}
    result = {}
    grouped = search.options.groupByBase or not search.dynamicFilters
    if not grouped:
        columns['base'] = {'key': 'base', 'label': 'Dataset'}
    for row in rows:
        if not search.dynamicFilters and not search.options.includeUris:
            result[(row['word']['value'],)] = {'word': row['word']}
            continue
        base_id = row['base_id']['value']
        base = BASES[base_id]
        key = (row['word']['value'],) if grouped else (row['word']['value'], base_id)
        entry = result.setdefault(key, {'word': row['word']})
        if not grouped:
            entry['base'] = row['base']
        if search.options.includeUris:
            lexkey = f'{base_id}__lexicon' if grouped else 'lexicon'
            columns[lexkey] = {'key': lexkey, 'label': f'{base["label"]} · Dataset URI' if grouped else 'Dataset URI', 'resourceLabel': 'Dataset URI'}
            if grouped:
                columns[lexkey]['baseLabel'] = base['label']
            entry[lexkey] = row['lexicon']
        if not search.dynamicFilters:
            continue
        characteristic = row.get('characteristic', {}).get('value')
        for v in base['variables']:
            if v['variable_class'] != characteristic:
                continue
            for metric in v['metrics']:
                var = variable_name(characteristic, metric['metric'])
                cellkey = f'{base_id}__{var}' if grouped else var
                label = f'{v["variable_label"]} · {metric["metric_label"]}'
                columns[cellkey] = {'key': cellkey, 'label': f'{base["label"]} · {label}' if grouped else label, 'numeric': True,
                                    'characteristicLabel': v['variable_label'], 'metricLabel': metric['metric_label']}
                if grouped:
                    columns[cellkey]['baseLabel'] = base['label']
                if var in row:
                    cell = copy.deepcopy(row[var])
                    entry[cellkey] = merge_cell(entry.get(cellkey), cell)
                if search.options.includeUris and 'annotation' in row and var in row:
                    annkey = cellkey + '__annotation'
                    columns[annkey] = {**columns[cellkey], 'key': annkey,
                                       'label': columns[cellkey]['label'] + ' · Annotation URI',
                                       'numeric': False, 'resourceLabel': 'Annotation URI'}
                    entry[annkey] = merge_cell(entry.get(annkey), row['annotation'])
    return {'head': {'vars': list(columns)}, 'columns': list(columns.values()),
            'results': {'bindings': list(result.values())},
            'meta': {'page': search.page, 'pageSize': search.pageSize, 'hasMore': has_more,
                     'wordCount': len(allowed), 'rowCount': len(result)}}


def merge_cell(previous, current):
    """Retain multiple source values and URIs without inventing a numeric aggregate."""
    if not previous:
        return copy.deepcopy(current)
    values = list(dict.fromkeys([*previous.get('values', [previous['value']]),
                                *current.get('values', [current['value']])]))
    if len(values) == 1:
        return copy.deepcopy(previous)
    return {'type': 'literal', 'value': ' | '.join(values), 'values': values}
