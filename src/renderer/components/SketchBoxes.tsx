import type { ChatSketch } from '../../shared/chat-sketch';
import './sketch-boxes.css';

/** A drawing in words: every box with the lines that lead away from it. */
export function SketchBoxes({ boxes, lines }: ChatSketch) {
  return <ol className="project-chat-sketch">{boxes.map((box, from) => <li key={from}><strong>{box.title}</strong>{box.text && <span>{box.text}</span>}
    {lines.filter(line => line.from === from).map(line => <small key={line.to}>{line.label && line.label + ' '}→ {boxes[line.to]!.title}</small>)}</li>)}</ol>;
}
