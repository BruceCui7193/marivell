import ReactDOM from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles/global.css';
import './styles/editor.css';
import './styles/mobile.css';
import { installPlatformBridge } from './platform';
import App from './App';

installPlatformBridge();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <App />,
);
