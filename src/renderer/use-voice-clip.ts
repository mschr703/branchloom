import { useEffect, useRef, useState } from 'react';
import { dictationLanguage } from './dictation-language';
import { failureText } from './failure-text';
import type { LanguagePreference } from './language';
import { voiceProblem, voiceText } from './voice-language';
import { openMicrophone, VoiceError, type VoiceRecording } from './voice-recorder';

/** A button that starts a recording with one click and ends it with the next. The words go to `onText` and nowhere else. */
export function useVoiceClip(onText: (text: string) => void, language: LanguagePreference) {
  const [state, setState] = useState<'idle' | 'opening' | 'recording' | 'working'>('idle');
  const [problem, setProblem] = useState<unknown>(null);
  const recording = useRef<VoiceRecording | null>(null);
  const opening = useRef<AbortController | null>(null);
  const running = useRef<string | null>(null);
  const receive = useRef(onText);
  receive.current = onText;

  function drop() {
    opening.current?.abort(); opening.current = null;
    recording.current?.discard(); recording.current = null;
    if (running.current) void window.studio.cancelTranscription(running.current).catch(() => undefined);
    running.current = null;
  }
  useEffect(() => drop, []);
  const busy = state !== 'idle';
  useEffect(() => busy ? window.studio.onDeviceLocked(() => { drop(); setState('idle'); setProblem('locked'); }) : undefined, [busy]);

  async function start() {
    setProblem(null); setState('opening');
    const mine = opening.current = new AbortController();
    try {
      const opened = await openMicrophone({ signal: mine.signal, onEnd: () => { if (recording.current === opened) void finish(); } });
      if (!opened) return;
      opening.current = null; recording.current = opened;
      setState('recording');
    } catch (reason) {
      if (mine.signal.aborted) return;
      opening.current = null;
      setState('idle'); setProblem(reason);
    }
  }
  async function finish() {
    const clip = recording.current!.finish();
    recording.current = null;
    const id = running.current = crypto.randomUUID();
    setState('working');
    try {
      const text = await window.studio.transcribe(await clip, dictationLanguage(), id);
      if (running.current === id) receive.current(text.trim());
    } catch (reason) { if (running.current === id) setProblem(reason); }
    if (running.current === id) { running.current = null; setState('idle'); }
  }

  return {
    state,
    error: problem === null ? '' : problem === 'locked' ? voiceText(language).locked
      : problem instanceof VoiceError ? voiceProblem(problem.problem, language)
        : `${voiceProblem('recognition', language)} ${failureText(problem)}`,
    toggle() { if (recording.current) void finish(); else if (state === 'idle') void start(); },
    cancel() { drop(); setState('idle'); },
  };
}
