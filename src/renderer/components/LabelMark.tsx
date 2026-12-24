import { createContext, useContext } from 'react';
import { LABEL_COLORS, labelKey, type LabelColor, type ProjectLabel } from '../../shared/project-labels';
import type { LanguagePreference } from '../language';
import { labelColorName, projectLabelText } from './project-label-language';
import './label-mark.css';

/** The labels of the open project. A card itself only holds their names. */
export const ProjectLabelsContext = createContext<readonly Pick<ProjectLabel, 'name' | 'color'>[]>([]);
export const useLabelColor = () => {
  const labels = useContext(ProjectLabelsContext);
  return (name: string): LabelColor => labels.find(item => labelKey(item.name) === labelKey(name))?.color ?? 'default';
};

/** The color of a label. It always stands next to the name and is left out when there is none. */
export const LabelMark = ({ color }: { color: LabelColor }) => color === 'default' ? null : <i className="label-mark" data-label-color={color} aria-hidden="true" />;

/** For places that only know the name of a label. */
export const NamedLabelMark = ({ name }: { name: string }) => <LabelMark color={useLabelColor()(name)} />;

export function LabelColors({ value, language, disabled, onChange }: {
  value: LabelColor; language: LanguagePreference; disabled?: boolean; onChange: (color: LabelColor) => void;
}) {
  return <div className="label-colors" role="group" aria-label={projectLabelText(language)('color')}>
    {LABEL_COLORS.map(color => <button key={color} type="button" aria-label={labelColorName(color, language)} title={labelColorName(color, language)}
      aria-pressed={value === color} disabled={disabled} onClick={() => onChange(color)}><i className="label-mark" data-label-color={color} aria-hidden="true" /></button>)}
  </div>;
}
