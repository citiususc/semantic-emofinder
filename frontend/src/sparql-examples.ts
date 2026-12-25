const prefixes = `PREFIX emolex: <https://w3id.org/def/emolex#>
PREFIX rb: <https://w3id.org/riverbench/schema/metadata#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>`;

export default {
  word: `${prefixes}

SELECT ?dataset ?mean ?sd WHERE {
  ?annotation rdfs:label "amor" ;
              a emolex:Valence ;
              dct:source ?lexicon ;
              rb:mean ?mean .
  ?lexicon rdfs:label ?dataset .
  OPTIONAL { ?annotation rb:standardDeviation ?sd }
}
ORDER BY ?dataset
LIMIT 50`,

  filter: `${prefixes}
PREFIX lex: <https://w3id.org/citius-kg/emofinder/resource/lexicon/>

SELECT ?word ?arousal WHERE {
  ?annotation a emolex:Arousal ;
              dct:source lex:redondo_2007 ;
              rdfs:label ?word ;
              rb:mean ?arousal .
  FILTER (?arousal > 7)
}
ORDER BY DESC(?arousal) ?word
LIMIT 10`,
};
