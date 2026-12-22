// src/Sparql.tsx
import React, { useEffect, useRef } from 'react';
import YASGUI from '@triply/yasgui';
import '@triply/yasgui/build/yasgui.min.css';
import { apiUrl } from '../api';
import { messages, useLanguage } from '../i18n';
import { translateMessage, translateWidgetText } from '../localization.mjs';



const SPARQL_ENDPOINT = new URL(apiUrl('sparql'), window.location.origin).href;

const DEFAULT_QUERY = `
PREFIX emolex: <https://w3id.org/def/emolex#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX lime: <http://www.w3.org/ns/lemon/lime#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX dcterms: <http://purl.org/dc/terms/>

SELECT * WHERE {

    ?lexicon rdf:type lime:Lexicon .
    ?lexicon rdfs:label ?base .
    ?lexicon lime:entry ?lexical_entry .
    
    ?annotation rdf:type emolex:Annotation .
    ?annotation emolex:affects ?lexical_entry .
    ?annotation dcterms:source ?lexicon 
} LIMIT 100
`.trim();

const Sparql: React.FC = () => {
  const { language, t } = useLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;
  const yasguiRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<YASGUI | null>(null);

  useEffect(() => {
    if (!yasguiRef.current) return;
    YASGUI.Yasqe.defaults.value = DEFAULT_QUERY;

    // YASGUI builds its own error-renderer list from YASR's defaults.
    const previousErrorRenderers = YASGUI.Yasr.defaults.errorRenderers;
    const renderError: NonNullable<typeof previousErrorRenderers>[number] = async error => {
        let message = 'errors.request';
        try {
          const data = JSON.parse(error.text);
          message = data.code || (typeof data.detail === 'string' ? data.detail : data.detail?.map((e: { code?: string; msg: string }) => e.code || e.msg).join('\n')) || message;
        } catch { /* Proxy and connection failures may not contain JSON. */ }
        const element = document.createElement('p');
        element.setAttribute('role', 'alert');
        element.dataset.message = message;
        element.textContent = translateMessage(messages, languageRef.current, message);
        return element;
    };
    YASGUI.Yasr.defaults.errorRenderers = [renderError];

    const yasgui = new YASGUI(yasguiRef.current, {
      persistenceId: 'semantic-emofinder-v1',
      tabName: t('widget.queryTab'),
      populateFromUrl: false,
      endpointCatalogueOptions: { getData: () => [] },

      requestConfig: {
        endpoint: () => SPARQL_ENDPOINT,
        method: 'POST',
      },
    });
    instanceRef.current = yasgui;

    return () => {
      yasgui.destroy();
      YASGUI.Yasr.defaults.errorRenderers = previousErrorRenderers;
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const root = yasguiRef.current;
    if (!root || !instanceRef.current) return;
    const instance = instanceRef.current;
    instance.config.tabName = t('widget.queryTab');
    for (const id of instance.persistentConfig.getTabs()) {
      const tab = instance.getTab(id);
      if (tab && [messages.en['widget.queryTab'], messages.es['widget.queryTab']].includes(tab.getName())) tab.setName(t('widget.queryTab'));
    }
    const tableDefaults = YASGUI.Yasr.plugins.table?.defaults;
    if (tableDefaults?.tableConfig) Object.assign(tableDefaults.tableConfig.language, {
      emptyTable: t('widget.dtEmpty'), info: t('widget.dtInfo'), infoEmpty: t('widget.dtInfoEmpty'),
      infoFiltered: t('widget.dtInfoFiltered'), zeroRecords: t('widget.dtZero'), search: t('widget.dtSearch'),
      loadingRecords: t('widget.dtLoading'),
      paginate: { first: t('widget.dtFirst'), previous: t('widget.dtPrevious'), next: t('widget.dtNext'), last: t('widget.dtLast') },
      aria: { sortAscending: t('widget.dtSortAsc'), sortDescending: t('widget.dtSortDesc') },
    });
    // YASGUI has no complete locale API. Adapt only its controls; never touch
    // query editors, response payloads, result cells or user-defined tab names.
    const ignored = 'textarea, table, pre, code, .yasr_response';
    const isData = (element: Element) => Boolean(element.closest(ignored) || (element.closest('.CodeMirror') && !element.closest('.yasqe_buttons')));
    const controls = 'button, label, .tableControls, .tabMenu, .context-menu, .yasr_header, .yasqe_buttons, .yasr_response_chip, .dataTables_info, .dataTables_paginate, .dataTables_empty';
    const update = () => {
      observer.disconnect();
      for (const id of instance.persistentConfig.getTabs()) {
        const renderer = instance.getTab(id)?.getYasr();
        if (renderer) renderer.config.errorRenderers = YASGUI.Yasr.defaults.errorRenderers;
      }
      root.querySelectorAll<HTMLElement>('[data-message]').forEach(element => {
        element.textContent = translateMessage(messages, language, element.dataset.message || '');
      });
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const element = node.parentElement;
        if (!element || isData(element) || !element.closest(controls)) continue;
        const original = node.textContent || '';
        const translated = translateWidgetText(original.trim(), t);
        if (translated !== original.trim()) node.textContent = original.replace(original.trim(), translated);
      }
      root.querySelectorAll<HTMLElement>('[title], [aria-label], [placeholder]').forEach(element => {
        if (isData(element)) return;
        for (const attr of ['title', 'aria-label', 'placeholder']) {
          const value = element.getAttribute(attr);
          if (value) {
            const translated = translateWidgetText(value, t);
            if (translated !== value) element.setAttribute(attr, translated);
          }
        }
      });
      observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['title', 'aria-label', 'placeholder'] });
    };
    const observer = new MutationObserver(update);
    update();
    return () => observer.disconnect();
  }, [language, t]);

  return (
    <section className="sparql-page">
      <header className="page-heading">
        <h2>{t('sparql.title')}</h2>
        <p>{t('sparql.intro')}</p>
      </header>
      <div
        ref={yasguiRef}
        className="sparql-editor"
      />
    </section>
  );
};

export default Sparql;
