import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { EVENTS } from '@arl/shared';
import { request } from './socket.js';
import { useAlertStore } from './stores/alertStore.js';

const ActionContext = createContext(null);
export const useSensitiveAction = () => useContext(ActionContext);

export function SensitiveActions({ children }) {
  const [action, setAction] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const dialog = useRef(null);

  useEffect(() => {
    if (action) dialog.current?.showModal();
    else dialog.current?.close();
  }, [action]);

  const close = () => { if (!busy) { setAction(null); setCode(''); } };
  const open = (next) => { setCode(''); setFeedback(''); setAction(next); };

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    const researcherCode = code;
    setCode('');
    try {
      const result = await request(action.event, { ...action.payload, researcherCode });
      if (action.event === EVENTS.ACKNOWLEDGE_ALERT) useAlertStore.getState().upsert(result);
      setFeedback(result.commandId
        ? `Command ${result.commandId}: ${result.status}. Watch service acknowledgments for completion.`
        : 'Alert acknowledged. Its underlying service condition is unchanged.');
      setAction(null);
    } catch (error) { setFeedback(error.message); }
    finally { setBusy(false); }
  }

  return <ActionContext.Provider value={open}>
    {children}
    {feedback && <div className="action-feedback" role="status">{feedback}</div>}
    <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); close(); }} aria-labelledby="researcher-title">
      <form onSubmit={submit}>
        <p className="eyebrow">Sensitive action · {action?.payload.service.toUpperCase()}</p>
        <h2 id="researcher-title">{action?.label}</h2>
        <p>The ARL API must authorize a Researcher Code for this service.</p>
        {action?.event === EVENTS.CONTROL && <pre>{JSON.stringify(action.payload, null, 2)}</pre>}
        <label>Researcher Code
          <input type="password" value={code} onChange={(event) => setCode(event.target.value)}
            autoComplete="off" maxLength={128} required autoFocus disabled={busy} />
        </label>
        {feedback && <p role="alert">{feedback}</p>}
        <div className="actions">
          <button type="button" className="secondary" onClick={close} disabled={busy}>Cancel</button>
          <button disabled={busy || !code.trim()}>{busy ? 'Validating…' : 'Validate and confirm'}</button>
        </div>
        <small>No account or login. The code is never saved in browser storage.</small>
      </form>
    </dialog>
  </ActionContext.Provider>;
}
