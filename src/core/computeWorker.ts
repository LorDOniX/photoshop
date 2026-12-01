import { runJob, type Job } from './jobs';

/* Web Worker pro výpočet úprav a filtrů (aby rozhraní během výpočtu nezamrzalo). */

interface WorkerRequest {
  id: number;
  /** Pořadí části úkolu (pruh) – vrací se zpět, aby šly výsledky složit. */
  part: number;
  data: Uint8ClampedArray;
  width: number;
  height: number;
  job: Job;
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, part, data, width, height, job } = e.data;
  try {
    const out = runJob({ data, width, height }, job);
    (self as unknown as Worker).postMessage({ id, part, data: out }, [out.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, part, error: String(err) });
  }
};
