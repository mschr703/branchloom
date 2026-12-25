import { QUESTION_LIMITS } from '../shared/card-questions';

/** How an answer of the manager carries questions to a person. */
export const questionFields = { type: 'array', items: { type: 'object', additionalProperties: false, required: ['question', 'options'],
  properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } } } } };

/** What is worth a question. The same words wherever the manager prepares a card, and short, because they go along with every message to it. */
export const questionRule = 'Ask only where two sensible readings lead to clearly different results and only this person can decide, never about files, tools or ways to build or test it, nor about what the material settles. ' +
  `A question is one short everyday sentence about what people will see or can do. options holds two to ${QUESTION_LIMITS.options} clearly different answers of a few words, first the one you would take yourself. The app adds “something else” on its own.`;
