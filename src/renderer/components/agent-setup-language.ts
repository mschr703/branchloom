import type { LanguagePreference } from '../language';

const row = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

/** One set of names wherever a level is shown or chosen. */
export const levelNames = {
  low: row('Low', 'Low', 'Faible', '低', 'Низкая'),
  medium: row('Medium', 'Medium', 'Moyen', '中', 'Средняя'),
  high: row('High', 'High', 'Élevé', '高', 'Высокая'),
  xhigh: row('Extra High', 'Extra high', 'Très élevé', '很高', 'Очень высокая'),
  max: row('Max', 'Max', 'Maximal', '最高', 'Максимальная'),
  ultra: row('Ultra', 'Ultra', 'Ultra', '超高', 'Ультра'),
};

/** A few words for somebody who does not know the names of the levels. */
export const levelMeanings = {
  low: row('Schnell und sparsam', 'Fast and light on usage', 'Rapide et économe', '快速省用量', 'Быстро и экономно'),
  medium: row('Ausgewogen', 'Balanced', 'Équilibré', '均衡', 'Сбалансированно'),
  high: row('Gründlich', 'Thorough', 'Approfondi', '深入思考', 'Основательно'),
  xhigh: row('Sehr gründlich, dauert länger', 'Very thorough, takes longer', 'Très approfondi, plus long', '非常深入，耗时更长', 'Очень основательно, дольше'),
  max: row('Dauert lange, verbraucht viel', 'Takes long, uses a lot', 'Long, consomme beaucoup', '耗时长，用量大', 'Долго, большой расход'),
  ultra: row('Dauert am längsten, verbraucht am meisten', 'Takes longest, uses the most', 'Le plus long, consomme le plus', '耗时最长，用量最大', 'Дольше всего, наибольший расход'),
};

const copy = {
  cliDecides: row('Das Programm entscheidet', 'The program decides', 'Le programme décide', '由程序决定', 'Решает программа'),
  model: row('Modell', 'Model', 'Modèle', '模型', 'Модель'),
  both: row('Modell und Denkstufe', 'Model and reasoning level', 'Modèle et niveau de raisonnement', '模型和推理强度', 'Модель и глубина рассуждений'),
  level: row('Denkstufe', 'Reasoning level', 'Niveau de raisonnement', '推理强度', 'Глубина рассуждений'),
  cliDefault: row('CLI-Standard', 'CLI default', 'Par défaut de la CLI', 'CLI 默认值', 'По умолчанию в CLI'),
  resetLevel: row('Denkstufe auf „{0}“ zurücksetzen', 'Reset reasoning level to {0}', 'Rétablir le niveau « {0} »', '将推理强度重置为“{0}”', 'Вернуть уровень «{0}»'),
  levelReset: row('Die bisherige Denkstufe ist für dieses Modell nicht bestätigt. Jetzt gilt der CLI-Standard.',
    'The previous level is not verified for this model. The CLI default now applies.',
    'Le niveau précédent n’est pas confirmé pour ce modèle. La CLI choisit maintenant le niveau.',
    '此模型尚未确认支持先前的推理强度。现已恢复 CLI 默认值。',
    'Предыдущий уровень не подтверждён для этой модели. Теперь уровень выбирает CLI.'),
  modelFor: row('Modell für {0}', 'Model for {0}', 'Modèle pour {0}', '“{0}”的模型', 'Модель для «{0}»'),
  levelFor: row('Denkstufe für {0}', 'Reasoning level for {0}', 'Niveau de raisonnement pour {0}', '“{0}”的推理强度', 'Глубина рассуждений для «{0}»'),
  column: row('Spalte', 'column', 'colonne', '来自列', 'из столбца'),
  card: row('Karte', 'card', 'carte', '来自卡片', 'из карточки'),
  profile: row('Profil', 'profile', 'profil', '来自配置', 'из профиля'),
  unverified: row('nicht bestätigt', 'not verified', 'non confirmé', '未确认', 'не подтверждено'),
  checking: row('Denkstufen werden geprüft …', 'Checking reasoning levels…', 'Vérification des niveaux…', '正在检查推理强度…', 'Проверка уровней…'),
  needModel: row('Wähle zuerst ein Modell. Die Denkstufen hängen davon ab.', 'Choose a model first. The reasoning levels depend on it.',
    'Choisissez d’abord un modèle. Les niveaux de raisonnement en dépendent.', '请先选择模型。可用的推理强度取决于模型。',
    'Сначала выберите модель. От неё зависят уровни рассуждений.'),
  noCatalog: row('Für dieses Modell hat die Codex CLI auf diesem Gerät keine aktuellen Denkstufen gemeldet. Prüfe den Modellnamen oder starte Codex einmal.',
    'The Codex CLI on this device has not reported current levels for this model. Check the model name or start Codex once.',
    'La CLI Codex de cet appareil n’a signalé aucun niveau à jour pour ce modèle. Vérifiez le nom du modèle ou lancez Codex une fois.',
    '此设备上的 Codex CLI 未提供该模型的最新推理强度。请检查模型名称，或先启动一次 Codex。',
    'Codex CLI на этом устройстве не сообщил актуальные уровни для этой модели. Проверьте название модели или один раз запустите Codex.'),
  notVerified: row('Diese Denkstufe ist für das Modell nicht bestätigt. Wähle eine angebotene Stufe oder den CLI-Standard.',
    'This level is not verified for the model. Choose an offered level or the CLI default.',
    'Ce niveau n’est pas confirmé pour ce modèle. Choisissez un niveau proposé ou la valeur par défaut de la CLI.',
    '尚未确认该模型支持此推理强度。请选择列出的推理强度或 CLI 默认值。',
    'Этот уровень не подтверждён для модели. Выберите предложенный уровень или оставьте выбор за CLI.'),
  claudeLevel: row('Claude Code meldet nicht, welche Stufen ein Modell kann. Fehlt die Stufe, nimmt es die nächste niedrigere.',
    'Claude Code does not report which levels a model has. If the level is missing, it takes the next lower one.',
    'Claude Code n’indique pas les niveaux d’un modèle. Si le niveau manque, il prend celui juste en dessous.',
    'Claude Code 不会说明模型支持哪些强度。如果不支持所选强度，它会改用低一级的强度。',
    'Claude Code не сообщает, какие уровни есть у модели. Если уровня нет, он берёт ближайший более низкий.'),
  antigravityLevel: row('Antigravity meldet hier nicht, welche Stufen ein Modell kann. Fehlt die Stufe, endet der Start mit einem Fehler.',
    'Antigravity does not report here which levels a model has. If the level is missing, the start ends with an error.',
    'Antigravity n’indique pas ici les niveaux d’un modèle. Si le niveau manque, le lancement échoue.',
    'Antigravity 不会在此说明模型支持哪些强度。如果不支持所选强度，启动会报错。',
    'Antigravity не сообщает здесь, какие уровни есть у модели. Если уровня нет, запуск завершится ошибкой.'),
  recheck: row('Erneut prüfen', 'Check again', 'Vérifier à nouveau', '重新检查', 'Проверить снова'),
};

export type AgentSetupKey = keyof typeof copy;
export const agentSetupText = (language: LanguagePreference) => (key: AgentSetupKey) => copy[key][language];
