import { MAX_SKETCH_BOXES, SKETCH_SHAPES } from '../shared/chat-sketch';

/** What an agent returns for a drawing, in the private chat and in the team chat. */
export const sketchFields = {
  suggestionBoxes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['box', 'title', 'text', 'shape', 'card'],
    properties: { box: { type: 'string' }, title: { type: 'string' }, text: { type: 'string' }, shape: { type: ['string', 'null'], enum: [...SKETCH_SHAPES, null] }, card: { type: ['string', 'null'] } } } },
  suggestionLines: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['from', 'to', 'label'],
    properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } } } },
};
export const HOW_TO_DRAW = 'Give one entry in suggestionBoxes for each step, part or decision: {box: N1, N2 and so on, title, text, shape, card} with a short title, at most 300 characters of text, and shape null for an ordinary box. When a box stands for a card that is supplied, give the ID of that card in card, its title in title and leave text empty. The box is then the card itself. Use each card once, and card null for every other box. A decision is a question with labelled lines to its answers. Give one entry in suggestionLines for each connection: {from, to, label}. Explain what you assume in the answer and not in a label. ' +
  `Use at most ${MAX_SKETCH_BOXES} boxes`;
