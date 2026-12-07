import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { h, render } from 'preact';
import App, { type AppRuntime } from './App';
import { AppErrorBoundary } from './app/AppErrorBoundary';
import { readStoredAppearance, readStoredLanguage } from './core/preferences';
import { registerDevPreviewBridge } from './core/store';
import './pane.css';

function initializeDocument(): void {
  const root = document.documentElement;
  const appearance = readStoredAppearance();
  const language = readStoredLanguage();
  const dark = appearance === 'system'
    ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true)
    : appearance === 'dark';
  root.dataset.appearance = appearance;
  root.lang = language;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
}

function mountDevPreview(runtime: AppRuntime): () => void {
  let disposed = false;
  let destroy: (() => void) | undefined;
  if (import.meta.env.DEV && new URLSearchParams(location.search).get('loader') === 'preview') {
    void import('./dev/loader-preview').then(({ mountLoaderPreview }) => {
      if (disposed) return;
      const releaseBridge = registerDevPreviewBridge(runtime.bridge);
      const controller = mountLoaderPreview({
        bridge: runtime.bridge,
        globalLoader: runtime.globalLoader,
        stage: runtime.stage,
        releaseBridge,
      });
      if (controller) destroy = controller.destroy;
      else releaseBridge();
    });
  }
  return () => {
    disposed = true;
    destroy?.();
  };
}

function showStartupFailure(error: unknown): void {
  console.error('Could not start Komari Pane', error);
  const host = document.getElementById('app') ?? document.body;
  const main = document.createElement('main');
  main.className = 'mx-auto flex max-w-sm flex-col items-start gap-3 px-5 py-12';
  const title = document.createElement('h1');
  title.className = 'text-lg font-semibold';
  title.textContent = 'Komari Monitor';
  const message = document.createElement('p');
  message.setAttribute('role', 'alert');
  message.textContent = '无法加载监控面板。 Could not load the dashboard.';
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.className = 'rounded-lg border px-3 py-1.5';
  reload.textContent = '重新加载 / Reload';
  reload.addEventListener('click', () => location.reload(), { once: true });
  main.append(title, message, reload);
  host.replaceChildren(main);
}

try {
  initializeDocument();
  const host = document.getElementById('app');
  if (!host) throw new Error('Missing #app mount point');
  render(
    h(AppErrorBoundary, null, h(App, { onRuntimeReady: mountDevPreview })),
    host,
  );
} catch (error) {
  showStartupFailure(error);
}
