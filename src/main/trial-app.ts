import { BrowserWindow, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { answerLanguage, type AnswerLanguage } from '../shared/answer-language';
import { devEnvironmentProfile } from './dev-environment';
import { batchWorker } from './result-batch-worker';
import { scratch } from './result-batch';
import { lastResultTrial } from './result-trial';
import { checkTrialProfile, startTrialProcess } from './trial-process';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';

type Target = { projectId: string; id: string };
type Preview = Awaited<ReturnType<typeof startTrialProcess>>;
const text = {
  de: ['App ausprobieren', 'Nur erlauben, wenn du dem Projektcode vertraust. Die App kann alle Dateien des getesteten Git-Stands lesen und das Netzwerk nutzen. Sie läuft bis zu 10 Minuten in einer getrennten Kopie. Schließe das Vorschaufenster zum Stoppen.', 'Abbrechen', 'App starten'],
  en: ['Try the app', 'Only allow code you trust. The app can read every file in the tested commit and use the network. It runs in a separate copy for up to 10 minutes. Close the preview window to stop it.', 'Cancel', 'Start app'],
  fr: ['Essayer l’application', 'N’autorisez que du code de confiance. L’application peut lire tous les fichiers de la version testée et accéder au réseau. Elle tourne dans une copie séparée pendant 10 minutes au maximum. Fermez la fenêtre pour l’arrêter.', 'Annuler', 'Démarrer'],
  ru: ['Проверить приложение', 'Запускайте только доверенный код. Приложение может читать все файлы проверенной версии и использовать сеть. Оно работает в отдельной копии до 10 минут. Закройте окно для остановки.', 'Отмена', 'Запустить'],
  'zh-CN': ['试用应用', '仅运行可信的项目代码。应用可以读取已测试版本的全部文件并访问网络，会在独立副本中运行最多 10 分钟。关闭预览窗口即可停止。', '取消', '启动应用'],
} as const;
const changed = 'Prüfstand oder Startprofil geändert. Öffne den Bericht erneut.';

function previewWindow(parent: BrowserWindow, app: Preview, title: string, dispose: () => void) {
  const view = new BrowserWindow({ parent, show: false, width: 1100, height: 760, title,
    autoHideMenuBar: true, webPreferences: {
      partition: 'trial-' + randomUUID(), sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, devTools: false, disableDialogs: true,
    } });
  view.once('closed', dispose);
  try {
    const origin = new URL(app.url).origin;
    const local = (url: string) => {
      try {
        const to = new URL(url);
        return to.protocol === 'http:' && to.origin === origin && !to.username && !to.password;
      } catch { return false; }
    };
    const wc = view.webContents, session = wc.session;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', event => event.preventDefault());
    wc.on('will-navigate', (event, url) => { if (!local(url)) event.preventDefault(); });
    wc.on('will-redirect', (event, url) => { if (!local(url)) event.preventDefault(); });
    wc.once('render-process-gone', dispose);
    view.on('page-title-updated', event => event.preventDefault());
    session.setPermissionCheckHandler(() => false);
    session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
    session.on('will-download', event => event.preventDefault());
    // Share only the pending check amongst concurrent requests for the same page.
    let pending: Promise<boolean> | undefined;
    session.webRequest.onBeforeRequest((request, reply) => {
      if (!local(request.url) || view.isDestroyed()) { reply({ cancel: true }); return; }
      pending ??= app.owns().finally(() => { pending = undefined; });
      void pending.then(ok => {
        reply({ cancel: !ok || view.isDestroyed() });
        if (!ok) dispose();
      }, () => { reply({ cancel: true }); dispose(); });
    });
    view.once('closed', () => session.webRequest.onBeforeRequest(null));
    return view;
  } catch (error) {
    view.destroy();
    throw error;
  }
}

/** One transient window, never a project URL or a route for team members or agents. */
export class TrialApps {
  private active?: { projectId: string; controller: AbortController };
  constructor(private store: StudioStore, private local: (id: string) => Promise<void>,
    private parent: () => BrowserWindow | null | undefined) {}

  private current({ projectId, id }: Target) {
    if (process.platform !== 'win32' || !projectId || !id || projectPauseRequested(this.store, projectId))
      throw Error(changed);
    const report = lastResultTrial(this.store, projectId);
    const profile = devEnvironmentProfile(this.store, projectId);
    if (!profile || report?.id !== id || !report.feedbackSources) throw Error(changed);
    checkTrialProfile(profile);
    return { profile, report };
  }

  async available(target: Target) {
    try {
      await this.local(target.projectId);
      this.current(target);
      return true;
    } catch { return false; }
  }

  cancel(id?: string) {
    if (this.active && (id === undefined || id === this.active.projectId)) this.active.controller.abort();
  }

  async open({ projectId, id, language }: Target & { language: AnswerLanguage }) {
    const parent = this.parent(), target = { projectId, id };
    if (!parent || parent.isDestroyed() || this.active) throw Error(changed);
    const controller = new AbortController(), { signal } = controller;
    this.active = { projectId, controller };
    const cancel = () => controller.abort();
    parent.once('closed', cancel);
    parent.webContents.once('did-start-loading', cancel);
    let temp: ReturnType<typeof scratch> | undefined;
    let app: Preview | undefined, view: BrowserWindow | undefined;
    let deadline: NodeJS.Timeout | undefined, monitor: NodeJS.Timeout | undefined;
    const finish = async () => {
      clearTimeout(deadline);
      clearInterval(monitor);
      parent.removeListener('closed', cancel);
      if (!parent.isDestroyed()) parent.webContents.removeListener('did-start-loading', cancel);
      if (view && !view.isDestroyed()) view.destroy();
      if (app) {
        const warning = setTimeout(() => {
          if (!parent.isDestroyed()) void dialog.showMessageBox(parent, { type: 'warning', title: 'Branchloom',
            message: 'Der Stopp der App-Probe ist noch nicht bestätigt. Branchloom versucht es erneut.' });
        }, 5000);
        try { await app.stop(); } finally { clearTimeout(warning); }
      }
      temp?.remove();
      if (this.active?.controller === controller) this.active = undefined;
    };
    let shown = false;
    try {
      await this.local(projectId);
      const { profile, report } = this.current(target);
      const recheck = () => {
        signal.throwIfAborted();
        const latest = this.current(target);
        if (parent.isDestroyed() || parent !== this.parent() || latest.profile.fingerprint !== profile.fingerprint ||
            latest.profile.updatedAt !== profile.updatedAt) throw Error(changed);
      };
      recheck();
      const [title, warning, back, start] = text[answerLanguage(language)];
      const { response } = await dialog.showMessageBox(parent, {
        type: 'question', buttons: [back, start], defaultId: 0, cancelId: 0, title,
        message: title + ' · ' + report.resultHead.slice(0, 12),
        detail: [profile.executable, ...profile.args].join(' ') + '\n\n' + warning,
      });
      if (response !== 1) return;
      await this.local(projectId);
      recheck();
      temp = scratch();
      const copy = await batchWorker(this.store, { action: 'app', input: target, path: temp.path });
      if (!('id' in copy) || copy.id !== id || copy.resultHead !== report.resultHead) throw Error(changed);
      await this.local(projectId);
      recheck();
      deadline = setTimeout(cancel, 10 * 60_000);
      // A healthy readiness endpoint need not mean the page (or its resources) will finish loading.
      monitor = setInterval(() => { try { recheck(); } catch { cancel(); } }, 1200);
      app = await startTrialProcess(temp.path, profile, signal, recheck);
      void app.closed.then(cancel);
      recheck();
      if (!await app.owns()) throw Error(changed);
      recheck();
      view = previewWindow(parent, app, title + ' · ' + report.resultHead.slice(0, 12), cancel);
      signal.addEventListener('abort', () => { if (view && !view.isDestroyed()) view.destroy(); }, { once: true });
      const loading = setTimeout(cancel, 15_000);
      try { await view.loadURL(app.url); } finally { clearTimeout(loading); }
      await this.local(projectId);
      recheck();
      if (!await app.owns()) throw Error(changed);
      recheck();
      view.show();
      signal.throwIfAborted();
      signal.addEventListener('abort', () => { void finish(); }, { once: true });
      shown = true;
    } finally {
      if (!shown) { cancel(); await finish(); }
    }
  }
}
