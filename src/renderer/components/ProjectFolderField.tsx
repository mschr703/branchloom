import { useState } from 'react';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import './project-folder-field.css';

const folderText = {
  de: { label: 'Vorhandener Codeordner', placeholder: 'C:\\Projekte\\mein-projekt', choose: 'Ordner auswählen', choosing: 'Wähle…', failure: 'Ordnerauswahl fehlgeschlagen' },
  en: { label: 'Existing code folder', placeholder: 'C:\\Projects\\my-project', choose: 'Choose folder', choosing: 'Choosing…', failure: 'Unable to select a folder' },
  fr: { label: 'Dossier de code existant', placeholder: 'C:\\Projets\\mon-projet', choose: 'Choisir un dossier', choosing: 'Sélection…', failure: 'Échec de la sélection du dossier' },
  'zh-CN': { label: '现有代码文件夹', placeholder: 'C:\\项目\\我的项目', choose: '选择文件夹', choosing: '正在选择…', failure: '无法选择文件夹' },
  ru: { label: 'Существующая папка с кодом', placeholder: 'C:\\Проекты\\мой-проект', choose: 'Выбрать папку', choosing: 'Выбор…', failure: 'Не удалось выбрать папку' },
};

export function ProjectFolderField({ id, label, value, onChange, onSelected, onError }: {
  id: string;
  label?: string;
  value: string;
  onChange: (path: string) => void;
  onSelected?: (path: string) => void;
  onError: (message: string) => void;
}) {
  const language = useUiLanguage();
  const text = folderText[language];
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');

  async function chooseFolder() {
    if (choosing) return;
    setChoosing(true);
    try {
      const path = await window.studio.chooseProjectFolder();
      setError('');
      if (path) {
        onChange(path);
        onSelected?.(path);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setError(message);
      onError(message);
    } finally {
      setChoosing(false);
    }
  }

  return <div className="project-folder-field">
    <label htmlFor={id}>{label ?? text.label}</label>
    <div className="project-folder-field-row">
      <input id={id} required value={value} onChange={(event) => onChange(event.target.value)} placeholder={text.placeholder} />
      <button className="secondary-button" type="button" disabled={choosing} onClick={() => void chooseFolder()}>{choosing ? text.choosing : text.choose}</button>
    </div>
    {error ? <p className="inline-error" role="alert">{text.failure}: {shownFailure(language, error)}</p> : null}
  </div>;
}
