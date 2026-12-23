import { appFor } from "./app.ts";
import { runJob, type Job } from "./jobs.ts";
import type { LiveData } from "./live.ts";
import type { Settings } from "./settings.ts";

export interface JobMessage {
  id: number;
  settings: Settings;
  job: Job;
  /** Only sent when it changed, because it is large. */
  live?: LiveData | null;
}

let live: LiveData | null = null;
self.onmessage = ({ data }: MessageEvent<JobMessage>) => {
  if (data.live !== undefined) live = data.live;
  self.postMessage({ id: data.id, result: runJob(appFor(live, data.settings), data.job) });
};
