import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ReadingRequest } from './contracts.js'
import type { Services } from './studio-llm.js'
import type { runEdition } from './editions.js'
import type * as library from './library-index.js'

export type Config = { root: string, python: string, library: string, lifetime: AbortSignal }
export type Edition = Parameters<typeof runEdition>[2]
export type Reading = ReadingRequest | { action: 'ingest', file: string }
export type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>
export type Provider = {
  id: string, voice?: string, voices?: string[], audio?: { encoding?: string, sampleRate?: number },
  availability?: { phase?: string, reason?: string }
}
export interface Speech {
  snapshot(): { selected?: string, providers?: Provider[] }
  resolve(input: { text: string, voice?: string }): unknown
  synthesize(spec: unknown, signal: AbortSignal): AsyncIterable<Uint8Array>
}
type Available = Services & { textToSpeech: Speech }
export type Lookup = <K extends keyof Available>(ctx: object, name: K) => Available[K] | undefined
export type Helpers = Pick<typeof library, 'parseMarkdownParts' | 'detectLanguage' | 'sha256Hex'> & {
  getService: Lookup
  readBody(req: IncomingMessage, limit: number, message?: string): Promise<Buffer>
  sendNodeJson(res: ServerResponse, status: number, value: unknown, headers?: Record<string, string>): void
  briefError(error: unknown): string
}
export type StudioHelpers = Helpers & Pick<typeof library, 'bookDir'> & {
  publish: typeof import('./editions.js').publishEdition
  initPanel(kind: 'translate' | 'illustrate', args: Omit<Edition, 'action'>, signal?: AbortSignal): Promise<string>
  readChapter(root: string, id: string, no: number): ReturnType<typeof library.readChapterAt>
}
type Tools = {
  readkit: Reading
  readkit_pages: { file: string, pages?: string, longSide?: number }
  readkit_translate: Edition
  readkit_illustrate: Edition
}
type Result = { text: string, images?: string[] }
type Schema = { type: 'object', additionalProperties: false, properties: Record<string, {
  type: 'string' | 'integer' | 'array', enum?: string[], description?: string, items?: { type: 'string' }
}>, required: string[] }
type Tool<K extends keyof Tools> = {
  name: K, description: string, parameters: Schema
  output: { schema: Schema, render(args: Tools[K], value: Result): { type: 'text', text: string }[] }
  execute(args: Tools[K], exec?: { signal?: AbortSignal }): Promise<Result>
}
type Skills = { skills?: { register(skill: {
  name: string, description: string, source: 'runtime', provider: string,
  content: string, resourceBase: { kind: 'directory', path: string }
}): void } }
export interface Host extends Skills {
  tools: { register<K extends keyof Tools>(tool: Tool<K>): void }
  webServer: { register(route:
    | { kind: 'exact', path: string, handler: Handler }
    | { kind: 'prefix', path: string, resource(request: Request): Promise<Response> }): unknown }
  get?<K extends keyof Available>(name: K): Available[K] | undefined
  effect(setup: () => unknown, label: string): void
  inject?(keys: string[], setup: (scope?: Skills) => void): void
}
