import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { EVENTS } from '@arl/shared';
import { request } from './socket.js';
import { useAlertStore } from './stores/alertStore.js';
import { useReplayActive } from './replay/replayStore.js';

const ActionContext = createContext(null);
export const useSensitiveAction = () => useContext(ActionContext);

const alertEvents = [EVENTS.ACKNOWLEDGE_ALERT, EVENTS.RESOLVE_ALERT];

function feedbackFor(event, result) {
  if (event === EVENTS.RESOLVE_ALERT) return 'Alert resolved. The explanation is stored with the alert lifecycle.';
  if (event === EVENTS.ACKNOWLEDGE_ALERT) return 'Alert acknowledged. Its underlying service condition is unchanged.';
  return `Command ${result.commandId}: ${result.status}. Watch service acknowledgments for completion.`;
}

export function SensitiveActions({ children }) {
  const [action, setAction] = useState(null);
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const dialog = useRef(null);
  // Replay mode locks live commands: the dialog stays readable but can no longer confirm.
  const controlLocked = useReplayActive() && action?.event === EVENTS.CONTROL;

  useEffect(() => {
    if (action) dialog.current?.showModal();
    else dialog.current?.close();
  }, [action]);

  const close = () => { if (!busy) { setAction(null); setCode(''); setReason(''); } };
  const open = (next) => { setCode(''); setReason(''); setFeedback(''); setAction(next); };
  const incomplete = !code.trim() || (action?.requiresExplanation && reason.trim().length < 3);

  async function submit(event) {
    event.preventDefault();
    if (controlLocked) {
      setFeedback('Replay mode: live controls are locked. Return to live before sending commands.');
      return;
    }
    setBusy(true);
    const researcherCode = code;
    const explanation = action.requiresExplanation ? { resolution: reason } : {};
    setCode('');
    setReason('');
    try {
      const result = await request(action.event, { ...action.payload, ...explanation, researcherCode });
      if (alertEvents.includes(action.event)) useAlertStore.getState().upsert(result);
      setFeedback(feedbackFor(action.event, result));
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
        {controlLocked && <p role="alert" className="notice">Replay mode is active, so this command cannot be
          authorised or published. Return to live in the playback bar to send it.</p>}
        <label>Researcher Code
          <input type="password" value={code} onChange={(event) => setCode(event.target.value)}
            autoComplete="off" maxLength={128} required autoFocus disabled={busy || controlLocked} />
        </label>
        {action?.requiresExplanation && <label>Resolution explanation
          <textarea rows={4} value={reason} onChange={(event) => setReason(event.target.value)}
            minLength={3} maxLength={2000} required disabled={busy}
            placeholder="What was done, and what evidence shows this condition is resolved?" />
        </label>}
        {feedback && <p role="alert">{feedback}</p>}
        <div className="actions">
          <button type="button" className="secondary" onClick={close} disabled={busy}>Cancel</button>
          <button disabled={busy || incomplete || controlLocked}>{busy ? 'Validating…' : 'Validate and confirm'}</button>
        </div>
        <small>No account or login. The code is never saved in browser storage.</small>
      </form>
    </dialog>
  </ActionContext.Provider>;
}
