import { parentPort, workerData } from 'node:worker_threads';
import { stageText } from './text-import.js';
if (!parentPort)
    throw new Error('Import worker requires a parent');
const job = workerData;
parentPort.postMessage(await stageText(job.file, job.pending));
