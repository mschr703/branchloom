import { app, dialog, shell } from 'electron';
import { backupDirectory, recoverLocalCopy, recoveryOverview } from './local-profile-backup';

/** The renderer and profile may both be unavailable. Keep recovery independent of them. */
export async function showProfileRecovery(directory: string): Promise<void> {
  const de = app.getLocale().startsWith('de');
  const close = de ? 'Beenden' : 'Quit';
  const unavailable = de ? 'Branchloom konnte die lokalen Daten nicht sichern oder öffnen.'
    : 'Branchloom could not back up or open your local data.';
  const separate = de ? 'Die Wiederherstellung überschreibt keine Daten. Anhänge und Projektdateien sind separat gespeichert.'
    : 'Recovery never overwrites your data. Attachments and project files are stored separately.';
  try {
    const { response } = await dialog.showMessageBox({
      type: 'error', title: 'Branchloom', message: unavailable,
      detail: (de ? 'Prüfe freien Speicherplatz und Zugriffsrechte. ' : 'Check free space and folder permissions. ') + separate,
      buttons: de ? ['Letzte Sicherung prüfen', 'Sicherungen zeigen', close] : ['Check latest backup', 'Show backups', close],
      defaultId: 0, cancelId: 2, noLink: true,
    });
    if (response === 2) return;
    if (response === 1) {
      if (await shell.openPath(backupDirectory(directory))) throw new Error('Cannot open backup directory.');
      return;
    }
    const copy = recoverLocalCopy(directory);
    if (!copy) {
      dialog.showErrorBox('Branchloom', de ? 'Keine lesbare lokale Sicherung gefunden. Bewahre den bisherigen Datenordner auf.'
        : 'No readable local backup found. Keep the existing data folder.');
      return;
    }
    const date = copy.savedAt.toLocaleString();
    const action = await dialog.showMessageBox({
      type: 'info', title: 'Branchloom',
      message: de ? 'Getrennte Kopie vom ' + date + ' geöffnet' : 'Opened a separate copy from ' + date,
      detail: (de ? copy.projects + ' Projekte · ' + copy.cards + ' Karten' : copy.projects + ' projects · ' + copy.cards + ' cards')
        + '\n' + separate + '\n\n' + (de ? 'Die Textübersicht speichert Karten, Ideen und Notizen als lesbare Datei neben der Kopie.'
          : 'The text overview saves cards, ideas and notes as a readable file next to the copy.'),
      buttons: de ? ['Kopie im Ordner zeigen', 'Textübersicht öffnen', close] : ['Show copy in folder', 'Open text overview', close],
      defaultId: 0, cancelId: 2, noLink: true,
    });
    if (action.response === 0) shell.showItemInFolder(copy.database);
    if (action.response === 1 && await shell.openPath(recoveryOverview(copy, de))) shell.showItemInFolder(copy.database);
  } catch {
    dialog.showErrorBox('Branchloom', de ? 'Die Wiederherstellung konnte nicht abgeschlossen werden. Prüfe Speicherplatz und Zugriffsrechte.'
      : 'Recovery could not finish. Check free space and folder permissions.');
  }
}
