import { expect, it } from 'vitest';
import { isConnectionLost, isTransportOutage, isUnanswered } from '../../src/renderer/failure-text';

it.each([
  // message, connection lost, nothing said about the access, outcome of a change unknown
  ['Coordinator is unavailable.', true, true, true],
  ['Hosted team: Coordinator is unavailable.', true, true, true],
  ["Error invoking remote method 'studio:teamBoard': Error: Coordinator is unavailable.", true, true, true],
  ['Coordinator request failed (HTTP 500).', false, true, true],
  ['Coordinator request failed (HTTP 502).', false, true, true],
  ["Error invoking remote method 'studio:teamBoard': Error: Coordinator request failed (HTTP 503).", false, true, true],
  // Too many requests: the server turned this one away, and with it any change it carried.
  ['Coordinator request failed (HTTP 429).', false, true, false],
  ['Coordinator request failed (HTTP 400).', false, false, false],
  ['Coordinator request failed (HTTP 404).', false, false, false],
  ['Coordinator request failed (HTTP 409).', false, false, false],
  ['Team access was revoked or is unavailable.', false, false, false],
  ['Team action is not permitted for this project.', false, false, false],
])('tells a silent team server from a refusal: %s', (message, lost, silent, unknown) => {
  expect([isConnectionLost(message), isTransportOutage(message), isUnanswered(message)]).toEqual([lost, silent, unknown]);
});
