import { Component, ReactNode } from 'react';

/** Shows a render error with a Reload button instead of leaving the window blank. */
export default class Crash extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error, info: { componentStack?: string | null }) { console.error('Workshop UI crashed', err, info.componentStack); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="crash">
        <h2>Something went wrong in the Workshop window</h2>
        <pre>{String(this.state.err.stack || this.state.err)}</pre>
        <button className="primary" onClick={() => location.reload()}>Reload Workshop</button>
      </div>
    );
  }
}
