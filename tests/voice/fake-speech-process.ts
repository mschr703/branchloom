import type { SpeechProcess, SpeechReply, SpeechRequest } from '../../src/main/voice/speech-process';

/** Stands in for the process with the speech model. */
export class FakeSpeechProcess implements SpeechProcess {
  static made: FakeSpeechProcess[] = [];
  static start = () => new FakeSpeechProcess();
  static reset() { FakeSpeechProcess.made = []; }
  requests: SpeechRequest[] = [];
  ended = false;
  private reply: (reply: SpeechReply) => void = () => undefined;
  private exit: () => void = () => undefined;
  constructor() { FakeSpeechProcess.made.push(this); }
  send(request: SpeechRequest) { this.requests.push(request); }
  onReply(listener: (reply: SpeechReply) => void) { this.reply = listener; }
  onExit(listener: () => void) { this.exit = listener; }
  end() { this.ended = true; }
  answer(reply: SpeechReply) { this.reply(reply); }
  crash() { this.exit(); }
  kinds() { return this.requests.map(request => request.kind); }
}
