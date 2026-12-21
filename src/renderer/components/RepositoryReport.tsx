import { useEffect, useState } from 'react';
import type { LanguagePreference } from '../language';
import type { RepositoryStats } from '../../shared/extensions';

export function RepositoryReport({ projectId, language }: { projectId: string; language: LanguagePreference }) {
  const [report, setReport] = useState<RepositoryStats>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let epoch = 0;
    async function read() {
      const id = ++epoch;
      setReport(undefined); setFailed(false);
      if (!window.studio.extensionCatalog) return;
      try {
        const entries = await window.studio.extensionCatalog();
        if (id !== epoch || !entries.some(x => x.id === 'repository-report' && x.enabled)) return;
        const result = await window.studio.repositoryReport(projectId);
        if (id === epoch) setReport(result);
      } catch { if (id === epoch) setFailed(true); }
    }
    const refresh = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail === 'repository-report') void read();
    };
    void read();
    window.addEventListener('branchloom:extensions-changed', refresh);
    return () => { ++epoch; window.removeEventListener('branchloom:extensions-changed', refresh); };
  }, [projectId]);
  const [label, other, unavailable] = {
    de: ['Dateien im Commit', 'Sonstige', 'Kein lesbarer Git-Stand'],
    en: ['Files in commit', 'Other', 'No readable Git revision'],
    fr: ['Fichiers du commit', 'Autres', 'Révision Git indisponible'],
    'zh-CN': ['提交的文件', '其他', '无法读取 Git 版本'],
    ru: ['Файлы в коммите', 'Прочие', 'Версия Git недоступна'],
  }[language];
  if (failed) return <p role="status">Repository Report · {unavailable}</p>;
  if (!report) return null;
  return <details className="repository-report">
    <summary>{label} <code>{report.head.slice(0, 8)}</code> · {report.total}</summary>
    {report.formats?.length ? <ul>{report.formats.map(({tool,count}) =>
      <li key={tool}><strong>{tool}</strong> · {count}</li>)}</ul> : null}
    <ul>{report.groups.map(group => <li key={group.extension}>{group.extension || other} · {group.count}</li>)}
      {report.total > report.groups.reduce((n,x)=>n+x.count,0) &&
        <li>+ {report.total - report.groups.reduce((n,x)=>n+x.count,0)}</li>}
    </ul>
  </details>;
}
