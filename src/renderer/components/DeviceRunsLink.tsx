import { ArrowUpRight } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { useDeviceRuns } from '../useDeviceRuns';
import { deviceRunSummary } from './device-runs-language';
import './device-runs.css';

/** Quiet way into the overview. It counts all local projects, unlike the project status above it. */
export function DeviceRunsLink({ language, onOpen }: { language: LanguagePreference; onOpen: () => void }) {
  const { overview, failed } = useDeviceRuns(15_000);
  return <button type="button" className="device-runs-link" onClick={onOpen}>
    {deviceRunSummary(failed ? null : overview, language)}<ArrowUpRight size={12} aria-hidden /></button>;
}
