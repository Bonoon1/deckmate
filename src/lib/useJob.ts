"use client";

import { useEffect, useState } from "react";
import type { App } from "./app.ts";
import { runJob, type Job, type JobFor, type JobResult, type JobType, type Work } from "./jobs.ts";
import type { JobMessage } from "./jobs.worker.ts";

let worker: Worker | null = null;
let broken = false;
/** What the worker already has. */
let sent: App["source"] | undefined;
let next = 0;
const waiting = new Map<number, { done: (result: unknown) => void; direct: () => void }>();

function start(): Worker | null {
  if (worker || broken || typeof Worker === "undefined") return worker;
  worker = new Worker(new URL("./jobs.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<{ id: number; result: unknown }>) => {
    waiting.get(data.id)?.done(data.result);
    waiting.delete(data.id);
  };
  // Without a working worker the page does the work itself.
  worker.onerror = () => {
    broken = true;
    worker?.terminate();
    worker = null;
    const jobs = [...waiting.values()];
    waiting.clear();
    jobs.forEach((j) => j.direct());
  };
  return worker;
}

function run(app: App, job: Job): Promise<unknown> {
  return new Promise((done, fail) => {
    const direct = () =>
      setTimeout(() => {
        try {
          done(runJob(app, job));
        } catch (e) {
          fail(e);
        }
      });
    const to = start();
    if (!to) return direct();
    const id = next++;
    waiting.set(id, { done, direct });
    to.postMessage({ id, job, settings: app.settings, ...(sent === app.source ? {} : { live: app.source }) } satisfies JobMessage);
    sent = app.source;
  });
}

/** Works out a job away from the screen, for whoever does not need to show it in place. */
export const inBackground: Work = (app, job) => run(app, job) as never;

/** The same question about the same data always has the same answer, so one search is enough. */
const answers = new WeakMap<App, Map<string, unknown>>();

/** The answer to a job, or null while it is being worked out. Pass null when there is nothing to work out. A job that fails ends up on the error screen. */
export function useJob<T extends JobType>(app: App, job: JobFor<T> | null): JobResult<T> | null {
  const [, refresh] = useState(0);
  const [failed, setFailed] = useState<{ error: unknown } | null>(null);
  if (failed) throw failed.error;
  const key = job && JSON.stringify(job);
  const known = key ? answers.get(app)?.get(key) : undefined;
  useEffect(() => {
    if (!key || answers.get(app)?.has(key)) return;
    let here = true;
    run(app, JSON.parse(key) as Job).then(
      (result) => {
        const mine = answers.get(app) ?? new Map<string, unknown>();
        answers.set(app, mine.set(key, result));
        if (here) refresh((n) => n + 1);
      },
      (error: unknown) => here && setFailed({ error }),
    );
    return () => {
      here = false;
    };
  }, [app, key]);
  return (known ?? null) as JobResult<T> | null;
}
