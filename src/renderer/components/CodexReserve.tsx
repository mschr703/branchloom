import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { readingLifetime, type ReserveDetails, type ReserveChoice } from '../../shared/usage-reserve';
import { languageLocale, type LanguagePreference } from '../language';
import './codex-reserve.css';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  title: line('Codex · Persönliche Reserve', 'Codex · Personal reserve', 'Codex · Réserve personnelle', 'Codex · 个人保留额度', 'Codex · Личный резерв'),
  refresh: line('Messwert neu einlesen', 'Read latest report', 'Relire la mesure', '重新读取', 'Обновить данные'),
  measured: line('Zuletzt gemeldet', 'Last reported', 'Dernière mesure', '上次报告', 'Последний отчёт'),
  hours: line('5 Stunden', '5 hours', '5 heures', '5 小时', '5 часов'),
  week: line('Woche', 'Week', 'Semaine', '周', 'Неделя'),
  used: line('genutzt', 'used', 'utilisés', '已用', 'использовано'),
  left: line('frei', 'left', 'restants', '剩余', 'осталось'),
  reset: line('Erneuerung', 'Reset', 'Renouvellement', '重置', 'Сброс'),
  off: line('Aus', 'Off', 'Désactivé', '关闭', 'Выкл.'),
  unknown: line('Kein Messwert', 'No reading', 'Aucune mesure', '暂无数据', 'Нет данных'),
  old: line('Älter als 15 Minuten', 'Over 15 minutes old', 'Plus de 15 minutes', '超过 15 分钟', 'Старше 15 минут'),
  paused: line('Neue Codex-Starts gesperrt', 'New Codex starts blocked', 'Nouveaux lancements Codex bloqués', '已阻止新的 Codex 运行', 'Новые запуски Codex приостановлены'),
  error: line('Reserve konnte nicht aktualisiert werden.', 'Could not update reserve.', 'Mise à jour impossible.', '无法更新保留额度。', 'Не удалось обновить резерв.'),
  note: line(
    'Kontostand aus lokalen Codex-Läufen. Unter der Reserve oder ohne Messwert der letzten 15 Minuten starten keine neuen Codex-Läufe auf diesem Gerät. Laufende Aufträge können weiter verbrauchen.',
    'Account readings come from local Codex runs. New Codex starts on this device require a reading within 15 minutes at or above the reserve. Active runs can still consume quota.',
    'Les mesures du compte viennent des exécutions locales. Un nouveau lancement Codex exige une mesure de moins de 15 minutes au moins égale à la réserve. Les tâches en cours continuent.',
    '额度来自本机 Codex 运行。低于保留额度或最近 15 分钟内无数据时，阻止本机新的 Codex 运行。已有任务可继续消耗额度。',
    'Данные аккаунта из локальных запусков. Новые запуски Codex требуют замера за 15 минут не ниже резерва. Текущие задачи продолжают расходовать лимит.'),
  recover: line(
    'Fehlt ein aktueller Wert, kannst du die Reserve in den Einstellungen für Agentenläufe kurz ausschalten und eine Codex-Kartensitzung mit gespeichertem Verlauf starten. Danach die Reserve wieder einschalten.',
    'If a reading is missing, turn the reserve off in Agent runs, start a Codex card session with saved history, then turn the reserve back on.',
    'Sans mesure récente, désactivez la réserve dans les paramètres des agents. Lancez une session Codex avec historique sur une carte, puis réactivez la réserve.',
    '缺少最新数据时，可在智能体运行设置中暂时关闭保留额度，启动保存历史记录的 Codex 卡片会话，然后再开启。',
    'Если нет свежих данных, отключите резерв в настройках запусков. Запустите сеанс Codex с сохранением истории на карточке и вновь включите резерв.'),
};

export function CodexReserve({ language, settings = false }: { language: LanguagePreference; settings?: boolean }) {
  const [data, setData] = useState<ReserveDetails>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const seq = useRef(0);
  const text = (key: keyof typeof copy) => copy[key][language];
  async function load(choice?: ReserveChoice) {
    const id = ++seq.current;
    setBusy(true);
    try {
      const result = await window.studio.codexReserve(choice);
      if (id === seq.current) { setData(result); setError(false); }
    } catch { if (id === seq.current) { setData(undefined); setError(true); } }
    finally { if (id === seq.current) setBusy(false); }
  }
  useEffect(() => {
    if (typeof window.studio?.codexReserve !== 'function') return;
    if (settings) void load();
    return () => { seq.current++; };
  }, [settings]);
  const [open, setOpen] = useState(settings);
  useEffect(() => {
    if (!open || busy || !data) return;
    const timer = setTimeout(() => void load(), 30_000);
    return () => clearTimeout(timer);
  }, [open, busy, data]);
  if (typeof window.studio?.codexReserve !== 'function') return null;
  const stamp = new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' });
  const reading = data?.reading, old = reading && Date.now() - Date.parse(reading.measuredAt) > readingLifetime;
  return <details className="codex-reserve" open={open} onToggle={event => {
    const next = event.currentTarget.open;
    if (next && !open) void load();
    setOpen(next);
  }}>
    <summary>{text('title')}</summary>
    <div><p>{text('note')}</p>
      <button type="button" className="icon-button" disabled={busy} aria-label={text('refresh')} title={text('refresh')}
        onClick={() => void load()}><RefreshCw size={15} /></button></div>
    {error && <p role="alert">{text('error')}</p>}
    {reading && <p>{text('measured')} {stamp.format(Date.parse(reading.measuredAt))}{old && ' · ' + text('old')}</p>}
    {data && (['fiveHours', 'week'] as const).map(key => {
      const label = text(key === 'week' ? 'week' : 'hours');
      const windows = reading?.windows.filter(row => row.minutes === (key === 'week' ? 10080 : 300) && Date.parse(row.resetsAt) > Date.now());
      const window = windows?.length === 1 && windows[0];
      if (!settings && !window && !data.choice[key]) return null;
      return <div key={key}><strong>{label}</strong>
        <span>{window ? <>{100 - window.leftPercent}% {text('used')} · {window.leftPercent}% {text('left')}
          <small>{text('reset')} {stamp.format(Date.parse(window.resetsAt))}</small></> : text('unknown')}</span>
        {settings && <select aria-label={text('title') + ' · ' + label} value={data.choice[key]} disabled={busy}
          onChange={event => void load({ ...data.choice, [key]: Number(event.target.value) })}>
          <option value={0}>{text('off')}</option>
          {Array.from({ length: 20 }, (_, i) => <option key={i} value={(i + 1) * 5}>{(i + 1) * 5}%</option>)}
        </select>}
      </div>;
    })}
    {data && !reading && !settings && !data.blocked && <p>{text('unknown')}</p>}
    {data?.blocked && <p role="status"><strong>{text('paused')}</strong>{data.blocked === 'unknown' && ' · ' + text('recover')}</p>}
  </details>;
}
