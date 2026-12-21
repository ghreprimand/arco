import React from 'react';
import { JSDOM } from 'jsdom';

// A browser page for one storage component test. `restore` puts every global
// back, so tests in other files see none of it.
export function storagePage(url = 'http://localhost/'): { dom: JSDOM; opened: string[]; confirms: string[]; restore: () => void } {
  const dom = new JSDOM('<div id="root"></div>', { url });
  const opened: string[] = []; const confirms: string[] = [];
  dom.window.open = ((target: string) => { opened.push(String(target)); return { focus() {} }; }) as never;
  dom.window.confirm = (question?: string) => { confirms.push(String(question)); return true; };
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, localStorage: dom.window.localStorage, React, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map([...Object.keys(globals), 'fetch'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  return {
    dom, opened, confirms,
    restore() {
      dom.window.close();
      for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
    },
  };
}

export function buttonNamed(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === label);
  if (!found) throw new Error(`No button named ${label}`);
  return found as HTMLButtonElement;
}
