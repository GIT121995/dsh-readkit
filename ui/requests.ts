// Abort GETs owned by a view. Saves and generation jobs have separate lifetimes.
function readerRequest(url: string, receive: (value: unknown) => void,
  failed?: (error: unknown) => void, finished?: () => void) {
  const controller = new AbortController()
  const { signal } = controller
  fetch(url, { signal }).then((response): Promise<unknown> => {
    if (!response.ok) throw new Error('readkit request failed ' + response.status)
    return response.json()
  }).then(value => {
    if (!signal.aborted) receive(value)
  }).catch((error: unknown) => {
    if (!signal.aborted) failed?.(error)
  }).finally(() => {
    if (!signal.aborted) finished?.()
  })
  return () => controller.abort()
}
