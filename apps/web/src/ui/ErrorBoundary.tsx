import { Component, type ReactNode } from "react";

/** Keeps the header and navigation working when one page fails to render. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" className="mx-auto w-full max-w-md px-4 py-16 text-center">
        <h1 className="mb-2">This page stopped working</h1>
        <p className="mb-4 text-muted">Reload to try again. Nothing you already sent is lost.</p>
        <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
      </main>
    );
  }
}
