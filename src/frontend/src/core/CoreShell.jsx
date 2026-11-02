import { NavLink, Outlet } from 'react-router-dom';
import { useLiveConnection } from './useLiveConnection.js';
import { useLiveStore } from './stores/liveStore.js';
import { SensitiveActions } from './SensitiveActions.jsx';
import { AlertAnnunciator } from './AlertAnnunciator.jsx';
import { PlaybackControls } from './replay/PlaybackControls.jsx';
import { servicePlugins } from '../services/registry.js';

export function CoreShell() {
  useLiveConnection();
  const connected = useLiveStore((state) => state.connected);
  const status = useLiveStore((state) => state.status);
  const error = useLiveStore((state) => state.error);
  return <SensitiveActions>
    <header className="site-header">
      <div className="brand"><span className="brand-mark">A</span><div><strong>ARL</strong><small>Research operations</small></div></div>
      <nav aria-label="Services">{servicePlugins.map((service) => <NavLink to={`/${service.id}`} key={service.id}>
        {service.id.toUpperCase()}</NavLink>)}</nav>
      <span className={`connection ${connected && status?.ready ? 'online' : ''}`}>
        {connected ? (status?.ready ? 'Live connection' : 'Services degraded') : 'Backend disconnected'}
      </span>
    </header>
    <main>
      <PlaybackControls />
      <div className="page-intro"><p className="eyebrow">ARL monitoring platform</p><h1>Research, in real time.</h1>
        <p>Three independent services. One operational view.</p></div>
      {error && <p role="alert" className="notice">{error}</p>}
      {(status?.buffer.rejected > 0 || status?.commandBuffer.rejected > 0) && <p role="alert" className="notice">
        Buffer capacity exceeded: {status.buffer.rejected} telemetry records and {status.commandBuffer.rejected} command acknowledgments
        were not queued. Historical data may have gaps.</p>}
      {status && <div className="health-strip"><span>PostgreSQL: {status.database ? 'reachable' : 'unavailable'}</span>
        <span>MQTT: {status.broker && status.subscribed ? 'subscribed' : 'unavailable'}</span>
        <span>Buffered: {status.buffer.queued}</span><span>Invalid messages: {status.invalidMessages}</span></div>}
      <AlertAnnunciator />
      <Outlet />
      <footer>Shared service shell · Times are simulator timestamps unless labeled otherwise · No login required</footer>
    </main>
  </SensitiveActions>;
}
