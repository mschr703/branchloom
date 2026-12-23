import { MAX_SKETCH_BOXES, SKETCH_SHAPES } from '../shared/chat-sketch';

/** What an agent returns for a drawing, in the private chat and in the team chat. */
export const sketchFields = {
  suggestionBoxes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['box', 'title', 'text', 'shape'],
    properties: { box: { type: 'string' }, title: { type: 'string' }, text: { type: 'string' }, shape: { type: ['string', 'null'], enum: [...SKETCH_SHAPES, null] } } } },
  suggestionLines: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['from', 'to', 'label'],
    properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } } } },
};
export const HOW_TO_DRAW = 'Give one entry in suggestionBoxes for each step, part or decision: {box: N1, N2 and so on, title, text, shape} with a short title, at most 300 characters of text, and shape null for an ordinary box. A decision is a question with labelled lines to its answers. Give one entry in suggestionLines for each connection: {from, to, label}. ' +
  `Use at most ${MAX_SKETCH_BOXES} boxes`;
