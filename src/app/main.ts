import { h, render } from 'preact';
import { App } from '../ui/App';
import '../ui/styles.css';
import { startApp } from './services';
import { startOffline } from './updates';

const root = document.querySelector<HTMLElement>('#ui');
if (!root) throw new Error('index.html must contain #ui.');

const { services, notices } = await startApp();
root.textContent = '';
render(h(App, { services }), root);
startOffline(import.meta.env.BASE_URL, notices.add).catch(() => {
  // The app works without the offline copy.
  notices.add({ id: 'offline', text: 'The browser did not store the app for offline use.' });
});
