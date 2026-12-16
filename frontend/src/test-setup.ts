import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { clearResourceCache } from './shared/hooks/useResource';

afterEach(() => { cleanup(); vi.restoreAllMocks(); clearResourceCache(); });
HTMLDialogElement.prototype.showModal = function() { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close = function() { this.removeAttribute('open'); };

