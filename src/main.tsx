import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { open } from './store';
import './styles.css';
import './reading.css';

/** If the screen breaks, say so instead of going blank. The sessions themselves keep running. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="no-project">
        <p>Something on the screen broke: {this.state.error.message}</p>
        <button className="btn primary" onClick={() => this.setState({ error: null })}>Draw it again</button>
      </div>
    );
  }
}

const root = createRoot(document.getElementById('root')!);
open().then(
  async (start) => {
    root.render(<Boundary><App /></Boundary>);
    if (!start.check) return;
    const check = await import('./check');
    void (getCurrentWebviewWindow().label === 'main' ? check.run(start.check, !start.screen) : check.help());
  },
  (e: unknown) => root.render(<div className="no-project"><p>Armstrong could not open: {String(e)}</p></div>),
);
