/** The question of an agent, with its buttons. The same on its card and in its window. */
import { type Item, nameOfMachine } from './agents.ts';
import { useDo } from './Manage.tsx';
import { moved, steady } from './steady.ts';

export const answerable = (i: Item) => !!i.a.question?.answerable;

export function Answer({ i, long }: { i: Item; long?: boolean }) {
  const { c, a } = i;
  const d = useDo();
  const still = steady.use();
  const q = a.question;
  const may = c.status === 'ready' && !!c.rights?.answer;
  const send = async (yes: boolean) => {
    if (!q || !steady.get()) return;
    moved();
    await c.link.call('agent.answer', { id: a.id, questionId: q.id, yes });
  };
  return (
    <div className="g-ask" data-question={a.id}>
      {q?.detail && <code className={long ? 'g-long' : ''}>{q.detail}</code>}
      {!q?.answerable ? (
        !long && <p className="g-soft">Open it to answer.</p>
      ) : may ? (
        <div className="g-answers">
          <button
            type="button"
            className="g-btn g-yes"
            disabled={!still || d.busy}
            onClick={() => void d.run(() => send(true))}
          >
            Yes
          </button>
          <button
            type="button"
            className="g-btn"
            disabled={!still || d.busy}
            onClick={() => void d.run(() => send(false))}
          >
            No
          </button>
        </div>
      ) : (
        <p className="g-soft">This browser may not answer on {nameOfMachine(i.m)}.</p>
      )}
      {d.error && <p role="alert">{d.error}</p>}
    </div>
  );
}
