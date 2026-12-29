// jsdom does not implement native modal methods. Keep the dialog in the DOM for assertions.
import { afterAll, beforeAll } from 'vitest';

const prototype = HTMLDialogElement.prototype;
const open = prototype.showModal, close = prototype.close;
beforeAll(() => {
  prototype.showModal = function () { this.open = true; };
  prototype.close = function () { this.open = false; };
});
afterAll(() => { prototype.showModal = open; prototype.close = close; });
