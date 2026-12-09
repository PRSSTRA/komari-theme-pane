import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { h, render } from 'preact';
import App, { type AppRuntime } from './App';
import { AppErrorBoundary } from './app/AppErrorBoundary';
import { initializeRuntime, registerDevPreviewBridge } from './core/store';
import './pane.css';

function mount(host: HTMLElement): void {
  if (import.meta.env.DEV && new URLSearchParams(location.search).get('loader') === 'preview') {
    host.dataset.starting = '';
    void import('./dev/loader-preview').then(({ mountLoaderPreview }) => {
      const onRuntimeReady = (runtime: AppRuntime) => {
        const releaseBridge = registerDevPreviewBridge(runtime.bridge);
        const controller = mountLoaderPreview({ ...runtime, releaseBridge });
        if (controller) return controller.destroy;
        releaseBridge();
      };
      render(h(AppErrorBoundary, null, h(App, { bootstrapApp: async () => { initializeRuntime(); return false; }, onRuntimeReady })), host);
    }).catch(showStartupFailure);
  } else {
    render(h(AppErrorBoundary, null, h(App, null)), host);
  }
}

function showStartupFailure(error: unknown): void {
  console.error('Could not start Komari Pane', error);
  document.documentElement.dataset.startupFailed = '';
}

try {
  const host = document.getElementById('app');
  if (!host) throw new Error('Missing #app mount point');
  if (document.documentElement.hasAttribute('data-startup-failed')) throw new Error('Could not load startup styles');
  mount(host);
} catch (error) {
  showStartupFailure(error);
}
