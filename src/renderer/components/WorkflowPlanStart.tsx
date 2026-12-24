import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { workflowLabels } from './workflow-language';
import { linkLabels } from './workflow-link-language';
import { ArrowRight, Bug, Check, Code, Coins, ListChecks, Monitor, PenTool, Plus, Users } from 'lucide-react';
import type { AgentPreset, AgentRole } from '../../shared/types';
import { workflowPlanAssignment, workflowPlanLevels, type WorkflowPlan, type WorkflowPlanTask } from '../../shared/workflow-plan';
import type { LanguagePreference } from '../language';
import { workflowPlanLabels } from './workflow-plan-language';

type Starter = 'empty' | 'game' | 'website' | 'fix';
type Column = { id: string; name: string };
type Props = {
  language: LanguagePreference; columns: Column[]; agents?: AgentPreset[]; disabled: boolean;
  onLink?: () => void;
  heading?: boolean;
  below?: ReactNode;
  illustrate?: boolean;
  onCreate: (example?: WorkflowPlan) => void;
};

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const labels = {
  example: line('Beispiel', 'Example', 'Exemple', '示例', 'Пример'),
  try: line('Beispiel anpassen', 'Edit example', 'Adapter l’exemple', '编辑示例', 'Изменить пример'),
  split: line('Logik und Anzeige können parallel entstehen. Der Test wartet auf beide.',
    'Work on the game logic and HUD in parallel. Test when both are ready.',
    'La logique et l’affichage peuvent avancer en parallèle. Le test attend les deux.',
    '游戏逻辑和界面可以并行开发。两者都完成后再进行测试。', 'Логику и интерфейс можно делать параллельно. Тест начнётся, когда оба будут готовы.'),
  sequential: line('Jede Aufgabe baut auf der vorherigen auf. Im Entwurf kannst du die Reihenfolge ändern.',
    'Each task depends on the one before. You can change the order in the draft.',
    'Chaque tâche dépend de la précédente. Modifiez l’ordre dans le brouillon.',
    '每个任务都依赖前一个任务。你可以在草稿中更改顺序。', 'Каждая задача зависит от предыдущей. Порядок можно изменить в черновике.'),
  choose: line('Ausgangspunkt', 'Start from', 'Point de départ', '起点', 'Основа'),
  empty: line('Leere Vorlage', 'Blank template', 'Modèle vide', '空白模板', 'Пустой шаблон'),
  game: line('Spiellogik und Anzeige', 'Game logic and HUD', 'Logique et interface de jeu', '游戏逻辑与界面', 'Игровая логика и интерфейс'),
  rules: line('Wert und Ereignis festlegen', 'Agree on the value and event', 'Définir la valeur et l’événement', '确定数值和事件', 'Определить значение и событие'),
  contract: line('Wie heißt das Ereignis? Was empfängt die Anzeige beim Aufsammeln einer Münze?',
    'Name the event. What does the HUD receive when a player picks up a coin?',
    'Nommez l’événement. Que reçoit l’interface quand le joueur ramasse une pièce ?',
    '事件名称是什么？玩家拾取硬币时界面会收到什么？', 'Как назвать событие? Что получает интерфейс при подборе монеты?'),
  collect: line('Münzen einsammeln', 'Collect coins', 'Ramasser les pièces', '拾取硬币', 'Сбор монет'),
  hud: line('Münzstand anzeigen', 'Display coin count', 'Afficher le solde', '显示硬币数量', 'Показ количества монет'),
  trial: line('Mit zwei Spielern testen', 'Test with two players', 'Tester à deux joueurs', '双人测试', 'Проверка с двумя игроками'),
  play: line('Beide starten mit null. Ein Spieler sammelt eine Münze. Nur sein Zähler steigt und zwar genau einmal.',
    'Start both counters at zero. One player picks up a coin. Only their counter should change, exactly once.',
    'Les deux compteurs démarrent à zéro. Un joueur ramasse une pièce. Seul son compteur doit augmenter, une seule fois.',
    '双方从零开始。一名玩家拾取一枚硬币，只有该玩家的计数增加一次。', 'Оба счётчика равны нулю. Игрок подбирает монету. Только его счётчик увеличивается на один.'),
  website: line('Website veröffentlichen', 'Website launch', 'Mise en ligne du site', '网站上线', 'Запуск сайта'),
  content: line('Inhalte und Navigation festlegen', 'Plan content and navigation', 'Définir les contenus et la navigation', '规划内容与导航', 'Спланировать контент и навигацию'),
  layout: line('Startseite gestalten', 'Design the home page', 'Concevoir l’accueil', '设计首页', 'Спроектировать главную страницу'),
  pages: line('Seiten und Links umsetzen', 'Build pages and links', 'Créer les pages et les liens', '创建页面与链接', 'Собрать страницы и ссылки'),
  check: line('Desktop und Mobilansicht prüfen', 'Check desktop and mobile layouts', 'Tester les versions ordinateur et mobile', '检查桌面和移动布局', 'Проверить на компьютере и телефоне'),
  review: line('Veröffentlichung freigeben', 'Approve publication', 'Valider la publication', '确认发布', 'Согласовать публикацию'),
  fix: line('Fehler beheben', 'Bug fix', 'Correction de bug', '修复错误', 'Исправление ошибки'),
  reproduce: line('Fehler nachstellen', 'Reproduce the problem', 'Reproduire le problème', '复现问题', 'Воспроизвести ошибку'),
  steps: line('Halte Eingaben, Schritte, erwartetes und tatsächliches Ergebnis fest.',
    'Record the inputs, steps, expected result and observed result.',
    'Notez les données, les étapes, le résultat attendu et le résultat observé.',
    '记录输入、步骤、预期结果和实际结果。', 'Запишите входные данные, шаги, ожидаемый и фактический результат.'),
  regression: line('Regressionstest ergänzen', 'Add a regression test', 'Ajouter un test de régression', '添加回归测试', 'Добавить регрессионный тест'),
  verify: line('Ursprüngliche Schritte wiederholen', 'Repeat the original steps', 'Rejouer les étapes initiales', '重复原始步骤', 'Повторить исходные шаги'),
};

// Shared templates name a role. A device preset is used only in a local editor with
// a single enabled match, and all suggested agent steps require explicit approval.
export function exampleWorkflow(kind: Exclude<Starter, 'empty'>, language: LanguagePreference,
  columns: Column[], agents?: AgentPreset[]): WorkflowPlan {
  const name = labels[kind][language];
  const tasks: WorkflowPlanTask[] = [];
  function task(key: keyof typeof labels, role: AgentRole | null, parents: string[], description = '') {
    const id = crypto.randomUUID();
    const stage = role === 'planning' ? 'planning' : role === 'testing' || !role ? 'review' : 'executing';
    const column = columns.find(item => item.name.toLowerCase().trim() === stage) ?? columns[0]!;
    tasks.push({ id, title: labels[key][language], after: parents, description,
      steps: [{ columnId: column.id, ...workflowPlanAssignment(role, agents), instruction: '' }] });
    return id;
  }
  if (kind === 'game') {
    const agreement = task('rules', 'planning', [], labels.contract[language]);
    const server = task('collect', 'coding', [agreement]);
    const hud = task('hud', 'design', [agreement]);
    task('trial', 'testing', [server, hud], labels.play[language]);
  } else if (kind === 'website') {
    const content = task('content', 'planning', []);
    const layout = task('layout', 'design', [content]);
    const pages = task('pages', 'coding', [layout]);
    const check = task('check', 'testing', [pages]);
    task('review', null, [check]);
  } else {
    const reproduce = task('reproduce', 'testing', [], labels.steps[language]);
    const fix = task('fix', 'coding', [reproduce]);
    const regression = task('regression', 'testing', [fix]);
    task('verify', null, [regression]);
  }
  return { name, tasks };
}

function Example({ language, columns, agents, onCreate, disabled, kind }: Props & { kind: Exclude<Starter, 'empty'> }) {
  const plan = useMemo(() => exampleWorkflow(kind, language, columns, agents), [kind, language, columns, agents]);
  const levels = workflowPlanLevels(plan.tasks);
  const icons = {
    game: [ListChecks, Coins, Monitor, Users], website: [ListChecks, PenTool, Code, Monitor, Check],
    fix: [Bug, Code, ListChecks, Check],
  }[kind];
  return <section className="wf-sample">
    <div className="wf-sample-copy">
      <small>{labels.example[language]}</small>
      <h3>{plan.name}</h3>
      <p>{kind === 'game' ? labels.split[language] : labels.sequential[language]}</p>
      <button type="button" className="text-button" disabled={disabled} onClick={() => onCreate(plan)}>
        {labels.try[language]} <ArrowRight size={15} aria-hidden="true" />
      </button>
    </div>
    <div className="wf-sample-path">
      {levels.map((level, index) => <Fragment key={level[0]!.id}>
        {index > 0 && <span aria-hidden="true" className={'wf-sample-joint' +
          (level.length === 2 ? ' wf-split' : levels[index - 1]!.length === 2 ? ' wf-join' : '')} />}
        <div className="wf-sample-level">
          {level.map(task => {
            const Icon = icons[plan.tasks.indexOf(task)]!;
            return <span key={task.id}><Icon size={16} aria-hidden="true" />{task.title}</span>;
          })}
        </div>
      </Fragment>)}
    </div>
  </section>;
}

export function WorkflowPlanStart({ language, columns, agents, disabled, onCreate, onLink, heading, below, illustrate }: Props) {
  const t = workflowPlanLabels(language);
  const [starter, choose] = useState<Starter>('empty');
  const w = workflowLabels(language);
  return <><div className={heading ? 'wf-plan-tools view-header wf-main-heading' : 'wf-plan-tools'}>
    {heading ? <div><h2>{w('workflows')}</h2><p>{w('intro')}</p></div>
      : <div><h3>{t('library')}</h3><p>{t('intro')}</p></div>}
    {onLink && <button className="secondary-button" type="button" disabled={disabled} onClick={onLink}>
      {linkLabels(language)('connect')} <ArrowRight size={16} aria-hidden="true" /></button>}
    <div className="wf-plan-start">
      <select aria-label={labels.choose[language]} value={starter}
        onChange={event => choose(event.target.value as Starter)}>
        {(['empty', 'game', 'website', 'fix'] as const).map(key =>
          <option value={key} key={key}>{labels[key][language]}</option>)}
      </select>
      <button type="button" className="primary-button" disabled={disabled || !columns.length}
        onClick={() => onCreate(starter === 'empty' ? undefined : exampleWorkflow(starter, language, columns, agents))}>
        <Plus size={16} />{heading ? w('create') : t('newPlan')}</button>
    </div>
  </div>
  {below}
  {illustrate && columns.length > 0 && <Example kind={starter === 'empty' ? 'game' : starter}
    language={language} columns={columns} agents={agents} disabled={disabled} onCreate={onCreate} />}
  </>;
}
