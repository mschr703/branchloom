import { useEffect, useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import type { TailnetProbe } from '../../main/team-review-tailnet';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { accountText } from './account-language';
import { teamAccessText } from './team-access-language';
import './device-pairing.css';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const labels = {
  unavailable: line('Der Tailscale-Status ist unbekannt. Prüfe, ob die App läuft.', 'Could not check Tailscale. Make sure the app is running.', 'État de Tailscale inconnu. Vérifiez que l’application est ouverte.', '无法检查 Tailscale 状态，请确认应用正在运行。', 'Не удалось проверить Tailscale. Убедитесь, что приложение запущено.'),
  localTeam: line('Lokales Team auswählen oder erstellen', 'Choose or create a local team', 'Choisir ou créer une équipe locale', '选择或创建本地团队', 'Выбрать или создать локальную команду'),
  chooseAgain: line('Das Projekt konnte nicht geprüft werden. Wähle es erneut aus.', 'Could not verify the project. Select it again.', 'Impossible de vérifier le projet. Sélectionnez-le à nouveau.', '无法验证项目，请重新选择。', 'Не удалось проверить проект. Выберите его снова.'),
  host: line('Freigabe auf diesem Rechner', 'Sharing on this computer', 'Partage sur cet ordinateur', '在本机共享', 'Доступ на этом компьютере'),
  test: line('Zugang hier testen', 'Test access here', 'Tester l’accès ici', '测试本机访问', 'Проверить доступ здесь'),
  tested: line('Branchloom antwortet hier über Tailscale. Die Verbindung vom anderen Gerät ist noch ungeprüft.', 'Branchloom responds here over Tailscale. The connection from the other device is untested.', 'Branchloom répond ici via Tailscale. La connexion depuis l’autre appareil reste à vérifier.', '本机 Branchloom 可通过 Tailscale 响应。尚未验证另一台设备的连接。', 'Branchloom отвечает на этом устройстве через Tailscale. Подключение с другого устройства ещё не проверено.'),
  testFailed: line('Der Zugang ist nicht bestätigt. Prüfe Tailscale und versuche es erneut.', 'Could not confirm access. Check Tailscale and try again.', 'Accès non confirmé. Vérifiez Tailscale et réessayez.', '未能确认访问权限，请检查 Tailscale 后重试。', 'Не удалось подтвердить доступ. Проверьте Tailscale и повторите попытку.'),
  scope: line('Der Zugang gilt für die hier gehosteten Teams. Beenden trennt alle Tailscale-Verbindungen zu diesen Teams. Offene Codes bleiben bis zum Widerruf oder Ablauf gültig.',
    'Access applies to teams hosted here. Stopping disconnects all Tailscale access to those teams. Existing codes remain valid until revoked or expired.',
    'Cet accès concerne toutes les équipes hébergées ici. L’arrêt les déconnecte de Tailscale. Les codes restent valables jusqu’à révocation ou expiration.',
    '此访问适用于本机托管的团队。停止后将断开这些团队的所有 Tailscale 连接。现有邀请码在撤销或过期前仍有效。',
    'Доступ распространяется на все команды этого компьютера. Остановка отключит их от Tailscale. Действующие коды сохранят силу до отзыва или истечения срока.'),
};
export const deviceText = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];

export function usableDeviceLink(origin: string | null): boolean {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    const [first, second] = url.hostname.split('.').map(Number);
    return url.origin === origin && url.protocol === 'http:' && !!url.port &&
      /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) && first === 100 && second !== undefined && second >= 64 && second <= 127;
  } catch { return false; }
}

type State = TailnetProbe | 'checking';
export function useDeviceProbe(key: string | undefined) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; attempt: number; status: State }>();
  useEffect(() => {
    if (!key) return;
    let active = true;
    void Promise.resolve().then(() => window.studio.probeTeamTailnet()).then(status => {
      if (active) setResult({ key, attempt, status });
    }).catch(() => { if (active) setResult({ key, attempt, status: 'unavailable' }); });
    return () => { active = false; };
  }, [key, attempt]);
  const status: State = result && key && result.key === key && result.attempt === attempt ? result.status : 'checking';
  return { status, retry: () => setAttempt(value => value + 1) };
}

export function DeviceConnection({ status, retry, disabled }: { status: State; retry: () => void; disabled?: boolean }) {
  const language = useUiLanguage();
  const t = accountText(language);
  const a = teamAccessText[language];
  const feedback = status === 'missing' ? t('install') : status === 'disconnected' ? t('connect') :
    status === 'unavailable' ? deviceText(language)('unavailable') : t(status);
  return <div className="device-connection">
    <span role="status">{status === 'ready' && <Check size={16} aria-hidden />}{feedback}</span>
    <button type="button" disabled={disabled || status === 'checking'} className="text-button" onClick={retry}>
      <RefreshCw size={15} aria-hidden className={status === 'checking' ? 'spin' : ''} />{a.retry}
    </button>
  </div>;
}
