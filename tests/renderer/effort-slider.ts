/** Use the advertised stops, including gaps such as a model without Medium. */
export const effortSlider = (scope: ParentNode) => scope.querySelector<HTMLInputElement>('.agent-setup-level input[type="range"]')!;
export const effortStops = (slider: HTMLInputElement) => [...slider.list!.options];
export function chooseEffort(slider: HTMLInputElement, effort: string) {
  const stop = effortStops(slider).find(option => option.dataset.level === effort);
  if (!stop || slider.disabled) throw new Error(`Unavailable effort: ${effort}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, stop.value);
  slider.dispatchEvent(new Event('input', { bubbles: true }));
}
