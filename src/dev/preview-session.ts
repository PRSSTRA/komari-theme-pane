import { signal } from '@preact/signals';
import type { DevPreviewBridge } from '../core/types';

export const devPreviewBridge = signal<DevPreviewBridge | null>(null);
