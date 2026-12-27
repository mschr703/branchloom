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
const previewCopy = {
  de: ['Module auswählen', 'Rojo stoppen', 'Lokale Kopie · bis zu 10 Min. Nur im Plugin deiner Entwicklungskopie verbinden. Prüfe, dass nur dieser Ordner hinzukommt.', 'Rojo konnte nicht starten. Wähle bis zu 32 kleine Module mit einfachen Dateinamen wie Menu.luau.', 'Rojo · Vorschau'],
  en: ['Select modules', 'Stop Rojo', 'Local snapshot · up to 10 min. Connect in the plugin on your development copy only. Check that only this folder is added.', 'Could not start Rojo. Choose up to 32 small modules with simple names like Menu.luau.', 'Rojo preview'],
  fr: ['Choisir les modules', 'Arrêter Rojo', 'Copie locale · 10 min maximum. Connectez le plugin à votre copie de développement. Vérifiez que seul ce dossier est ajouté.', 'Échec du lancement de Rojo. Sélectionnez 32 petits modules maximum avec des noms simples comme Menu.luau.', 'Aperçu Rojo'],
  'zh-CN': ['选择模块', '停止 Rojo', '本地快照 · 最多 10 分钟。仅在开发副本的插件中连接。确认只添加此文件夹。', '无法启动 Rojo。最多选择 32 个小型模块，文件名应简单，如 Menu.luau。', 'Rojo 预览'],
  ru: ['Выбрать модули', 'Остановить Rojo', 'Локальная копия · до 10 минут. Подключите плагин только в копии для разработки. Проверьте, что добавляется только эта папка.', 'Не удалось запустить Rojo. Выберите до 32 небольших модулей с простыми именами, например Menu.luau.', 'Предпросмотр Rojo'],
};

export function RobloxSetup({ language, packId }: { language: LanguagePreference; packId: string }) {
  const [report, setReport] = useState<ToolStatusReport>();
  const [active, setActive] = useState<OptionalTool>();
  const [failed, setFailed] = useState(false);
  const [previewPending, setPreviewPending] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const ownsPreview = useRef(false);
  const r = previewCopy[language];
  const request = useRef(0);
  const t = phrases[language];
  async function run(action: ToolAction) {
    const n = ++request.current;
    const preview = action.action === 'startRojo' || action.action === 'stopRojo';
    if (preview) { setPreviewPending(true); ownsPreview.current = true; }
    setPreviewError(false);
    if (action.action === 'setup') setActive(action.tools[0]);
    if (action.action === 'install') setActive(action.tool);
    setFailed(false);
    try {
      const result = await window.studio.deviceTools(action);
      if (request.current === n) {
        setReport(result);
        if (preview) {
          ownsPreview.current = !!result.rojo;
          setPreviewError(!!result.failure);
        }
      }
    } catch { if (request.current === n) preview ? setPreviewError(true) : setFailed(true); }
    finally { if (request.current === n) { setActive(undefined); setPreviewPending(false); } }
  }
  useEffect(() => {
    if (typeof window.studio?.deviceTools === 'function') void run({ action: 'inspect' });
    return () => {
      request.current++;
      if (ownsPreview.current) void window.studio.deviceTools({ action: 'stopRojo' }).catch(() => undefined);
      ownsPreview.current = false;
    };
  }, []);
  useEffect(() => {
    // Switching packs hides the controls. Stop the snapshot this panel requested first.
    if (packId !== 'roblox-game' && ownsPreview.current) void run({ action: 'stopRojo' });
  }, [packId]);
  const busy = report?.tools.some(tool => tool.state === 'busy');
  useEffect(() => {
    if ((!busy && !report?.rojo) || active || previewPending) return;
    const timer = setTimeout(() => void run({ action: 'inspect' }), 2000);
    return () => clearTimeout(timer);
  }, [busy, active, report, previewPending]);
  if (!report && !failed) return null;
  const available = report?.tools.filter(tool => tool.state === 'available').map(tool => tool.id) ?? [];
  return <section className="roblox-setup" aria-label={t[0]}>
    <div><strong>{t[0]}</strong>{report && <span>Studio · {report.studio ? t[1] : t[2]}</span>}
      <button className="text-button" type="button" aria-label={t[12]} title={t[12]} disabled={previewPending || !!active} onClick={() => void run({ action: 'inspect' })}><RefreshCw size={14} /></button>
    </div>
    {packId === 'roblox-game' && report && <>
      <div><small>{t[3]}</small>
        {available.length > 1 && <button type="button" className="secondary-button" disabled={previewPending || !!active || busy}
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
            : state === 'managed' || state === 'available' ? <button className="text-button" type="button" disabled={previewPending || !!active || busy}
              onClick={() => void run({ action: state === 'managed' ? 'reveal' : 'install', tool: id })}>
              {state === 'managed' ? <><FolderOpen size={15} />{t[5]}</> : <><Download size={15} />{t[4]}</>}
            </button> : null}
        </div>;
      })}
      {report.tools.some(tool => tool.id === 'rojo-plugin' && tool.state === 'managed') && <small>{t[15]}</small>}
      {(report.rojo || report.tools.some(tool => tool.id === 'rojo' && tool.state === 'managed')) && <>
        <div><strong>{r[4]}</strong>
          <button type="button" className="secondary-button" disabled={previewPending || !!active || busy}
            onClick={() => void run({ action: report.rojo ? 'stopRojo' : 'startRojo' })}>{report.rojo ? r[1] : r[0]}</button>
        </div>
        {report.rojo && <div role="status">
          <code>127.0.0.1:{report.rojo.port}</code>
          <small>{r[2]}</small>
          <code>ServerStorage / {report.rojo.target}</code>
        </div>}
      </>}
    </>}
    {report?.failure === 'blender' && <p role="alert">{({
      de: 'Blender konnte den 3D-Import oder Export nicht laden. Installiere Blender in einem kurzen Ordnerpfad und prüfe erneut.',
      en: 'Blender could not load 3D import or export. Install Blender in a short folder path and check again.',
      fr: 'Import ou export 3D indisponible. Installez Blender dans un chemin court et vérifiez à nouveau.',
      'zh-CN': 'Blender 无法加载 3D 导入或导出功能。请将 Blender 安装到较短的路径，然后重新检查。',
      ru: 'Blender не смог загрузить импорт или экспорт 3D. Установите Blender в каталог с коротким путём и повторите проверку.',
    })[language]}</p>}
    {previewError ? <p role="alert">{r[3]}</p> : failed || report?.failure === 'failed' || report?.failure === 'changed' ? <p role="alert">{t[report?.failure === 'changed' ? 14 : 13]}</p> : null}
  </section>;
}
