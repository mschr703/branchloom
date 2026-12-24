import { LOOK, type Question } from '../shared/question';
import '@fontsource-variable/ibm-plex-sans/wght.css';
import './question.css';

const question = JSON.parse(new URLSearchParams(location.search).get('question')!) as Question;
const root = document.documentElement, part = (id: string) => document.getElementById(id)!;
root.lang = question.language;
root.style.colorScheme = question.look.dark ? 'dark' : 'light';
for (const name of LOOK) root.style.setProperty(`--${name}`, question.look[name]);
root.classList.toggle('danger', question.danger);
part('title').textContent = question.title;
part('detail').textContent = question.detail;
for (const id of ['yes', 'no'] as const) {
  const button = part(id);
  button.textContent = question[id];
  button.addEventListener('click', () => { location.hash = id; });
  // A key still held down from the page before must not answer.
  button.addEventListener('keydown', event => { if (event.repeat) event.preventDefault(); });
}
addEventListener('keydown', event => { if (event.key === 'Escape' && !event.repeat) location.hash = 'no'; });
part(question.danger ? 'no' : 'yes').focus();
