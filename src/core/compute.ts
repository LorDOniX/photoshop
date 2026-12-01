import type { Img } from './filters';
import { mergeStrips, runJob, splitJob, type Job, type Strip } from './jobs';

/*
 * Výpočet na pozadí ve Web Workerech. Velký filtr, který závisí jen na okolí pixelu (rozostření, doostření…),
 * se rozdělí na vodorovné pruhy s přesahem a počítá se v několika workerech najednou (core/jobs.ts splitJob);
 * ostatní úkoly počítá jeden worker. Platí jen nejnovější požadavek: čekající starší se zahodí, a když rozpracovaný
 * výpočet běží déle než chvilku, workery se ukončí a spustí znovu (krátké výpočty se nechají doběhnout – nové workery
 * by se jen zbytečně načítaly). Bez workerů (testy, zakázané workery) se počítá na hlavním vlákně.
 */

/** Úkol byl nahrazen novějším – výsledek už nikoho nezajímá. */
export class Cancelled extends Error {
  constructor() {
    super('zrušeno');
  }
}

/** Po jaké době (ms) se rozpracovaný výpočet kvůli novějšímu požadavku přeruší. */
const INTERRUPT_AFTER = 100;
/** Kolik workerů nejvýš počítá jeden úkol (jedno jádro zůstane rozhraní). */
const POOL_SIZE = Math.max(1, Math.min(6, (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2) - 1));
/** Menší oblast se nedělí – režie přesahů a spouštění workerů by převážila. */
const SPLIT_PIXELS = 1_000_000;

interface Task {
  id: number;
  img: Img;
  job: Job;
  started: number;
  /** Pruhy (null = celý úkol v jednom workeru) a jejich hotové výsledky. */
  strips: Strip[] | null;
  outputs: Uint8ClampedArray[];
  remaining: number;
  resolve: (data: Uint8ClampedArray) => void;
  reject: (e: Error) => void;
}

interface WorkerReply {
  id: number;
  part: number;
  data?: Uint8ClampedArray;
  error?: string;
}

const workers: Array<Worker | null> = [];
let failed = false;
let seq = 0;
let current: Task | null = null;
let queued: Task | null = null;

function terminateAll(): void {
  for (const w of workers) w?.terminate();
  workers.length = 0;
}

function getWorker(i: number): Worker | null {
  if (workers[i] || failed || typeof Worker === 'undefined') return workers[i] ?? null;
  try {
    // Vite tento zápis pozná a worker sestaví jako samostatný soubor.
    const w = new Worker(new URL('./computeWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<WorkerReply>) => onReply(e.data);
    w.onerror = (e) => {
      // Worker nejde spustit (např. zakázaný) – dál se počítá na hlavním vlákně.
      e.preventDefault();
      failed = true;
      terminateAll();
      const task = current;
      current = null;
      if (task) runHere(task);
      next();
    };
    workers[i] = w;
  } catch {
    failed = true;
  }
  return workers[i] ?? null;
}

function onReply(msg: WorkerReply): void {
  const task = current;
  if (!task || msg.id !== task.id) return;
  if (!msg.data) {
    current = null;
    task.reject(new Error(msg.error ?? 'výpočet selhal'));
    next();
    return;
  }
  task.outputs[msg.part] = msg.data;
  if (--task.remaining > 0) return;
  current = null;
  task.resolve(task.strips ? mergeStrips(task.img, task.strips, task.outputs) : task.outputs[0]);
  next();
}

function runHere(task: Task): void {
  try {
    task.resolve(runJob(task.img, task.job));
  } catch (err) {
    task.reject(err as Error);
  }
}

function start(task: Task): void {
  const { img, job } = task;
  const big = job.type === 'filter' && job.area.width * job.area.height >= SPLIT_PIXELS;
  const strips = big && POOL_SIZE > 1 ? splitJob(img, job, POOL_SIZE) : null;
  const pool = Array.from({ length: strips?.length ?? 1 }, (_, i) => getWorker(i));
  if (pool.some((w) => !w)) return runHere(task);
  current = task;
  task.started = performance.now();
  if (!strips) {
    task.remaining = 1;
    pool[0]!.postMessage({ id: task.id, part: 0, data: img.data, width: img.width, height: img.height, job }, [img.data.buffer]);
    return;
  }
  task.strips = strips;
  task.remaining = strips.length;
  strips.forEach((s, i) => {
    pool[i]!.postMessage({ id: task.id, part: i, data: s.img.data, width: s.img.width, height: s.img.height, job: s.job }, [s.img.data.buffer]);
  });
}

function next(): void {
  const task = queued;
  queued = null;
  if (task) start(task);
}

/**
 * Spočítá úkol (vstupní data se můžou předat workeru a dál je nejde použít). Starší čekající úkol skončí
 * `Cancelled`.
 */
export function computeJob(img: Img, job: Job): Promise<Uint8ClampedArray> {
  return new Promise((resolve, reject) => {
    const task: Task = { id: ++seq, img, job, started: 0, strips: null, outputs: [], remaining: 0, resolve, reject };
    queued?.reject(new Cancelled());
    queued = null;
    if (current && performance.now() - current.started > INTERRUPT_AFTER) {
      terminateAll();
      current.reject(new Cancelled());
      current = null;
    }
    if (current) queued = task;
    else start(task);
  });
}

/** Běží (nebo čeká) výpočet na pozadí? */
export function computing(): boolean {
  return current !== null || queued !== null;
}

/** Kolik workerů nejvýš počítá jeden velký filtr. */
export const computePoolSize = POOL_SIZE;
