import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe(): void {
      // no-op in jsdom
    }
    unobserve(): void {
      // no-op in jsdom
    }
    disconnect(): void {
      // no-op in jsdom
    }
  }
  globalThis.ResizeObserver = ResizeObserverStub;
}
