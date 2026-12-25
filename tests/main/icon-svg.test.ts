import { expect, it } from 'vitest';
import { ICON_LENGTH, readIcon } from '../../src/shared/icon-svg';

const open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">';
const icon = (inside: string, start = open) => `${start}${inside}</svg>`;
const HEAD = `<svg xmlns='http://www.w3.org/2000/svg' width='512' height='512' viewBox='0 0 64 64'`;

it('keeps shapes, colours and gradients and writes them in one plain form', () => {
  const coin = icon(`<?xml version="1.0"?><!-- a coin --><title>Coin</title><defs><linearGradient id="gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE08A"/><stop offset="100%" stop-color="rgb(220, 150, 30)"/></linearGradient><clipPath id="round"><circle cx="32" cy="32" r="28"/></clipPath></defs>
    <g clip-path="url(#round)" transform="translate(0 1) scale(.98)"><circle cx="32" cy="32" r="28" fill="url(#gold)" stroke="#5b3a12" stroke-width="3px"/></g><path d="M20 20 L44 44 Z" fill="none" stroke="white" stroke-linecap="round" onclick="alert(1)" data-name="line"/>`);
  expect(readIcon(coin)).toBe(`${HEAD}><defs><linearGradient id='a1' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#FFE08A'/><stop offset='100%' stop-color='rgb(220, 150, 30)'/></linearGradient>`
    + `<clipPath id='a2'><circle cx='32' cy='32' r='28'/></clipPath></defs><g clip-path='url(#a2)' transform='translate(0 1) scale(.98)'><circle cx='32' cy='32' r='28' fill='url(#a1)' stroke='#5b3a12' stroke-width='3'/></g>`
    + `<path d='M20 20 L44 44 Z' fill='none' stroke='white' stroke-linecap='round'/></svg>`);
  // Reading it again changes nothing, so every device that checks it holds the same picture.
  expect(readIcon(readIcon(coin))).toBe(readIcon(coin));
});

it('takes paint from a style attribute and from the picture as a whole', () => {
  expect(readIcon(icon('<rect x="4" y="4" width="20" height="20" fill="red" style="fill:#123456; stroke : none;font-family:x"/>', '<svg viewBox="0 0 64 64" fill="none" stroke-width="2" style="stroke:#fff">')))
    .toBe(`${HEAD} fill='none' stroke-width='2' stroke='#fff'><rect x='4' y='4' width='20' height='20' fill='#123456' stroke='none'/></svg>`);
  // Without a view the size of the picture is the view.
  expect(readIcon(icon('<circle r="3"/>', '<svg width="24" height="24px">'))).toContain(`viewBox='0 0 24 24'`);
});

it.each([
  ['a script', '<script>alert(1)</script><circle r="3"/>', 'uses <script>'],
  ['another page', '<foreignObject><p>x</p></foreignObject>', 'uses <foreignObject>'],
  ['a loaded picture', '<image href="https://example.invalid/a.png"/>', 'uses <image>'],
  ['copies of itself', '<g id="a"/><use href="#a"/>', 'uses <use>'],
  ['a style sheet', '<style>circle{fill:red}</style><circle r="3"/>', 'uses <style>'],
  ['written words', '<text x="1" y="9">Coin</text>', 'uses <text>'],
  ['an animation', '<circle r="3"><animate attributeName="r" to="9"/></circle>', 'uses <animate>'],
  ['a filter', '<filter id="f"/><circle r="3"/>', 'uses <filter>'],
  ['a loaded colour', '<circle r="3" fill="url(https://example.invalid/a)"/>', 'fill'],
  ['a colour that is not there', '<circle r="3" fill="url(#nowhere)"/>', 'fill'],
  ['a shape as a colour', '<clipPath id="c"><circle r="3"/></clipPath><circle r="3" fill="url(#c)"/>', 'fill'],
  ['a colour with more in it', '<circle r="3" fill="red;background:url(x)"/>', 'fill'],
  ['a size that is no number', '<circle r="calc(1px + 2px)"/>', 'r'],
  ['a huge number', '<circle r="1e30"/>', 'r'],
  ['a broken path', '<path d="M0 0 url(x)"/>', 'd'],
  ['an unknown move', '<circle r="3" transform="perspective(3)"/>', 'transform'],
  ['a clip inside a clip', '<clipPath id="a"><circle r="3"/></clipPath><clipPath id="b"><circle r="3" clip-path="url(#a)"/></clipPath><g clip-path="url(#b)"><circle r="3"/></g>', 'clip-path'],
  ['a gradient without colours', '<linearGradient id="a"/><circle r="3" fill="url(#a)"/>', 'no colours'],
  ['nothing to see', '<defs><circle r="3"/></defs>', 'nothing'],
  ['a tag that stays open', '<g><circle r="3"/>', 'closed'],
  ['text between the shapes that hides a tag', '<circle r="3"/> < b', 'could not be read'],
])('refuses %s', (_, inside, reason) => { expect(() => readIcon(icon(inside))).toThrow(reason); });

it('refuses what is no single square picture, or too much of one', () => {
  for (const [source, reason] of [['', 'no SVG'], ['<p/>', 'no SVG'], [42, 'no SVG'], ['<!DOCTYPE svg [<!ENTITY a "b">]>' + icon('<circle r="3"/>'), 'could not be read'], [icon('<circle r="3"/>') + '<svg/>', 'more than one'],
    [icon('<circle r="3"/>', '<svg>'), 'viewBox'], [icon('<circle r="3"/>', '<svg viewBox="0 0 64">'), 'viewBox'], [icon('<circle r="3"/>', '<svg viewBox="0 0 0 0">'), 'viewBox'],
    [icon('<circle r="3"/>', '<svg viewBox="0 0 64 32">'), 'square'], [icon('<g>'.repeat(14) + '<circle r="3"/>' + '</g>'.repeat(14)), 'deep'], [icon('<circle r="3"/>'.repeat(500)), 'too many'],
    [icon(`<path d="M0 0${' 1 1'.repeat(ICON_LENGTH / 4)}"/>`), 'longer than'], ['<svg '.repeat(40_000), 'longer than']] as const) expect(() => readIcon(source)).toThrow(reason);
});

it('stays quick with text that is made to be slow', () => {
  const started = performance.now();
  for (const source of [icon(`<circle r="3" transform="${'scale(1) '.repeat(4_000)}x"/>`), icon(`<circle${' a'.repeat(20_000)}/>`), `<svg viewBox="${'0 '.repeat(20_000)}"/>`, icon(`<circle fill="rgb(${' '.repeat(40_000)}"/>`), icon(`<path d="M${'1e'.repeat(20_000)}"/>`)])
    expect(() => readIcon(source)).toThrow();
  expect(performance.now() - started).toBeLessThan(1_000);
});
