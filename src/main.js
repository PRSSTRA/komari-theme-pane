import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './pane.css';
import markup from './dashboard.html?raw';

const app = document.getElementById('app');
app.innerHTML = markup;
const stage = document.getElementById('sg-stage');
if (stage) {
  stage.setAttribute('data-theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light');
}
try {
  await import('./dashboard.js');
} catch (error) {
  console.error('Could not start Komari Pane', error);
  app.innerHTML = `
    <main class="mx-auto flex max-w-sm flex-col items-start gap-3 px-5 py-12">
      <h1 class="text-lg font-semibold">Komari Monitor</h1>
      <p role="alert">无法加载监控面板。 Could not load the dashboard.</p>
      <button type="button" data-slot="button" data-variant="outline" class="rounded-lg border px-3 py-1.5">重新加载 / Reload</button>
    </main>`;
  app.querySelector('button').addEventListener('click', () => location.reload());
}
