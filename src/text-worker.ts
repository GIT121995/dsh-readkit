// Generated from src/text-worker.ts by npm run build
import type { ImportJob } from './contracts.js'
import { parentPort, workerData } from 'node:worker_threads'
import { stageText } from './text-import.js'

if (!parentPort) throw new Error('Import worker requires a parent')
const job: ImportJob = workerData
parentPort.postMessage(await stageText(job.file, job.pending))
