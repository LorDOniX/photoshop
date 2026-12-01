import { SelectionState, type SelectionRequest } from './selectionJobs';

/* Web Worker pro výběr (kouzelná hůlka, magnetické laso) – drží obraz dokumentu a jeho mapu hran. */

const state = new SelectionState();

self.onmessage = (e: MessageEvent<SelectionRequest>) => {
  const req = e.data;
  let reply;
  try {
    reply = state.handle(req);
  } catch (err) {
    reply = 'id' in req ? { id: req.id, error: String(err) } : null;
  }
  if (!reply) return;
  const transfer: Transferable[] = [];
  if (reply.mask) transfer.push(reply.mask.buffer);
  if (reply.path) transfer.push(reply.path.buffer);
  (self as unknown as Worker).postMessage(reply, transfer);
};
