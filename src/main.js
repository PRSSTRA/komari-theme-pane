import './pane.css';
import markup from './dashboard.html?raw';

const app = document.getElementById('app');
app.innerHTML = markup;
const stage = document.getElementById('sg-stage');
if (stage) {
  stage.setAttribute('data-theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light');
}
await import('./dashboard.js');
