import { Component, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { CoreShell } from './core/CoreShell.jsx';
import { servicePlugins } from './services/registry.js';

// A failed plugin must not remove the global alert annunciator or service navigation.
class PluginBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <section className="panel" role="alert">This service view failed. Reload to retry; global alerts remain active.</section>
      : this.props.children;
  }
}

export default function App() {
  return <Routes>
    <Route element={<CoreShell />}>
      <Route index element={<Navigate to="/rta" replace />} />
      {servicePlugins.map(({ id, Component: ServiceView }) => <Route key={id} path={id} element={
        <PluginBoundary key={id}><Suspense fallback={<p>Loading service…</p>}><ServiceView /></Suspense></PluginBoundary>
      } />)}
      <Route path="*" element={<Navigate to="/rta" replace />} />
    </Route>
  </Routes>;
}
