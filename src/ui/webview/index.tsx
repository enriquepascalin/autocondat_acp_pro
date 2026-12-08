import { render } from 'preact';
import { App } from './app';
import { createHostMessageSource } from './api';
import './styles.css';

// `acquireVsCodeApi` may only be called once per webview.
const api = acquireVsCodeApi();
const source = createHostMessageSource(window);

api.postMessage({ type: 'ready' });

render(<App api={api} source={source} />, document.getElementById('root')!);
