// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useVoiceClip } from '../../src/renderer/use-voice-clip';
import { getUserMedia, installMicrophone, named, prepareTranscription, removeMicrophone, speechSetup, track } from './fake-microphone';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let lock: () => void;
const transcribe = vi.fn(); const cancelTranscription = vi.fn(async () => undefined); const onText = vi.fn();
function Probe({ language = 'de' as const }: { language?: 'de' | 'en' }) {
  const voice = useVoiceClip(onText, language);
  return <><button id="toggle" onClick={voice.toggle}>{voice.state}</button><button id="cancel" onClick={voice.cancel}>x</button><p>{voice.error}</p></>;
}
const click = (id: string) => act(async () => { document.getElementById(id)!.click(); await vi.advanceTimersByTimeAsync(0); });
const state = () => document.getElementById('toggle')!.textContent;
const error = () => host.querySelector('p')!.textContent;

beforeEach(async () => {
  vi.useFakeTimers(); localStorage.clear(); installMicrophone(); onText.mockReset(); cancelTranscription.mockClear();
  transcribe.mockReset().mockResolvedValue('heute testen');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { speechSetup, prepareTranscription, transcribe, cancelTranscription, onDeviceLocked: (callback: () => void) => { lock = callback; return () => undefined; } });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<Probe />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); removeMicrophone(); });

it('records from click to click and hands over the words', async () => {
  await click('toggle'); expect(state()).toBe('recording');
  await click('toggle'); expect(state()).toBe('idle');
  expect(onText).toHaveBeenCalledWith('heute testen');
  expect(track.stop).toHaveBeenCalledTimes(1);
});

it('keeps what was said when the minute is over', async () => {
  await click('toggle');
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(state()).toBe('idle');
  expect(onText).toHaveBeenCalledWith('heute testen');
});

it('cancels a recording and a recognition', async () => {
  await click('toggle'); await click('cancel');
  expect(state()).toBe('idle'); expect(track.stop).toHaveBeenCalledTimes(1); expect(transcribe).not.toHaveBeenCalled();
  let answer!: (text: string) => void;
  transcribe.mockReturnValue(new Promise(done => { answer = done; }));
  await click('toggle'); await click('toggle'); expect(state()).toBe('working');
  await click('cancel'); expect(state()).toBe('idle');
  expect(cancelTranscription).toHaveBeenCalledWith(transcribe.mock.calls[0]![2]);
  await act(async () => { answer('zu spät'); });
  expect(onText).not.toHaveBeenCalled();
});

it('forgets a recording when the computer is locked', async () => {
  await click('toggle'); await act(async () => lock());
  expect(state()).toBe('idle'); expect(track.stop).toHaveBeenCalledTimes(1);
  expect(error()).toContain('gesperrt'); expect(transcribe).not.toHaveBeenCalled();
});

it('names the problem in the language of the interface', async () => {
  getUserMedia.mockRejectedValue(named('NotReadableError'));
  await act(async () => root.render(<Probe language="en" />));
  await click('toggle'); expect(error()).toContain('Another program may be using it');
  transcribe.mockRejectedValue(new Error("Error invoking remote method 'studio:transcribe': Error: Whisper-Modell fehlt."));
  getUserMedia.mockResolvedValue({ getTracks: () => [track] });
  await click('toggle'); expect(error()).toBe('');
  await click('toggle'); expect(error()).toBe('The text could not be recognized. Whisper-Modell fehlt.');
});

it('turns the microphone off when the form is closed', async () => {
  await click('toggle');
  await act(async () => root.render(null));
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(transcribe).not.toHaveBeenCalled();
});
