import { useEffect, useRef, useState } from 'react';
import { Download, FolderOpen, RefreshCw } from 'lucide-react';
import type { OptionalTool, ToolAction, ToolStatusReport } from '../../shared/device-tools';
import type { LanguagePreference } from '../language';
import './roblox-setup.css';

const phrases = {
  de: ['Auf diesem Gerät', 'MCP gefunden', 'Studio mit MCP fehlt', 'Optional · kostenlos · nur für dich', 'Installieren', 'Im Ordner zeigen', 'Abbrechen', 'Installiert', 'Gefunden', 'Mehr Platz nötig', 'Manuell einrichten', 'Vorhandene Dateien prüfen', 'Erneut prüfen', 'Installation fehlgeschlagen. Prüfe Verbindung und Speicherplatz.', 'Download weicht von der geprüften Version ab.', 'Studio neu starten und das Plugin prüfen. Vor dem Verbinden Script Sync für dieselben Ordner ausschließen.'],
  en: ['On this device', 'MCP found', 'Studio with MCP missing', 'Optional · free · just for you', 'Install', 'Show in folder', 'Cancel', 'Installed', 'Detected', 'More space needed', 'Set up manually', 'Check existing files', 'Check again', 'Installation failed. Check the connection and free space.', 'Download differs from the verified version.', 'Restart Studio and check the plugin. Avoid using Script Sync on the same folders.'],
  fr: ['Sur cet appareil', 'MCP détecté', 'Studio avec MCP absent', 'Facultatif · gratuit · personnel', 'Installer', 'Voir le dossier', 'Annuler', 'Installé', 'Détecté', 'Espace insuffisant', 'Configurer manuellement', 'Vérifier les fichiers existants', 'Revérifier', 'Échec. Vérifiez la connexion et l’espace disponible.', 'Le téléchargement diffère de la version vérifiée.', 'Redémarrez Studio et vérifiez le plugin. Évitez Script Sync pour les mêmes dossiers.'],
  'zh-CN': ['在此设备上', '已找到 MCP', '缺少带 MCP 的 Studio', '可选 · 免费 · 仅限本人', '安装', '打开文件夹', '取消', '已安装', '已检测到', '空间不足', '手动配置', '检查现有文件', '重新检查', '安装失败。请检查网络和可用空间。', '下载与已验证版本不一致。', '重启 Studio 并检查插件。请勿在同一目录使用 Script Sync。'],
  ru: ['На этом устройстве', 'MCP найден', 'Нет Studio с MCP', 'Необязательно · бесплатно · только для вас', 'Установить', 'Показать в папке', 'Отмена', 'Установлено', 'Обнаружено', 'Нужно больше места', 'Настроить вручную', 'Проверить файлы', 'Проверить снова', 'Проверьте сеть и свободное место.', 'Загрузка отличается от проверенной версии.', 'Перезапустите Studio и проверьте плагин. Не используйте Script Sync для тех же папок.'],
};
export function RobloxSetup({ language, packId }: { language: LanguagePreference; packId: string }) {
  const [report, setReport] = useState<ToolStatusReport>();
  const [active, setActive] = useState<OptionalTool>();
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const t = phrases[language];
  async function run(action: ToolAction) {
    const n = ++request.current;
    if (action.action === 'setup') setActive(action.tools[0]);
    if (action.action === 'install') setActive(action.tool);
    setFailed(false);
    try {
      const result = await window.studio.deviceTools(action);
      if (request.current === n) setReport(result);
    } catch { if (request.current === n) setFailed(true); }
    finally { if (request.current === n) setActive(undefined); }
  }
  useEffect(() => {
    if (typeof window.studio?.deviceTools === 'function') void run({ action: 'inspect' });
    return () => { request.current++; };
  }, []);
  const busy = report?.tools.some(tool => tool.state === 'busy');
  useEffect(() => {
    if (!busy || active) return;
    const timer = setTimeout(() => void run({ action: 'inspect' }), 2000);
    return () => clearTimeout(timer);
  }, [busy, active, report]);
  if (!report && !failed) return null;
  const available = report?.tools.filter(tool => tool.state === 'available').map(tool => tool.id) ?? [];
  return <section className="roblox-setup" aria-label={t[0]}>
    <div><strong>{t[0]}</strong>{report && <span>Studio · {report.studio ? t[1] : t[2]}</span>}
      <button className="text-button" type="button" aria-label={t[12]} title={t[12]} disabled={!!active} onClick={() => void run({ action: 'inspect' })}><RefreshCw size={14} /></button>
    </div>
    {packId === 'roblox-game' && report && <>
      <div><small>{t[3]}</small>
        {available.length > 1 && <button type="button" className="secondary-button" disabled={!!active || busy}
          onClick={() => void run({ action: 'setup', tools: available })}>
          {({ de: 'Fehlende einrichten', en: 'Set up missing tools', fr: 'Installer les outils manquants', 'zh-CN': '安装缺少的工具', ru: 'Установить недостающие' })[language]} ({available.length})
        </button>}
      </div>
      {report.tools.map(tool => {
        const { id, state } = tool;
        const working = active === id || state === 'busy';
        const label = { available: 4, managed: 7, busy: 6, detected: 8, space: 9, unsupported: 10, conflict: 11 }[state];
        return <div key={id}><span>{tool.name} {state !== 'detected' && state !== 'conflict' && tool.version}
          <small>{state === 'available' ? tool.source + ' · ' + (tool.bytes / 1e6).toFixed(1) + ' MB ↓ · ' + tool.space + ' MiB '+ ({ de: 'frei benötigt', en: 'disk space', fr: 'sur disque', 'zh-CN': '可用空间', ru: 'на диске' })[language] : t[label]}</small></span>
          {working ? <button className="text-button" type="button" onClick={() => void run({ action: 'cancel', tool: id })}>{t[6]}</button>
            : state === 'managed' || state === 'available' ? <button className="text-button" type="button" disabled={!!active || busy}
              onClick={() => void run({ action: state === 'managed' ? 'reveal' : 'install', tool: id })}>
              {state === 'managed' ? <><FolderOpen size={15} />{t[5]}</> : <><Download size={15} />{t[4]}</>}
            </button> : null}
        </div>;
      })}
      {report.tools.some(tool => tool.id === 'rojo-plugin' && tool.state === 'managed') && <small>{t[15]}</small>}
    </>}
    {failed || report?.failure === 'failed' || report?.failure === 'changed' ? <p role="alert">{t[report?.failure === 'changed' ? 14 : 13]}</p> : null}
  </section>;
}
