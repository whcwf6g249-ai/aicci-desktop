/** Read SSE data frames while preserving UTF-8 and event boundaries across chunks. */
export async function* readSse(body, { signal, onBytes } = {}) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const lineEnding = /\r\n?|\n/g;
  let buffer = '';
  let data = [];
  let ended = false;
  let skipLeadingLf = false;
  const cancel = () => { void reader.cancel(signal?.reason).catch(() => {}); };

  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    while (!ended) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      ended = done;
      if (value?.byteLength) onBytes?.();
      let text = decoder.decode(value, { stream: !done });
      if (skipLeadingLf && text.length) {
        if (text.startsWith('\n')) text = text.slice(1);
        skipLeadingLf = false;
      }
      buffer += text;
      let start = 0;
      lineEnding.lastIndex = 0;
      for (let match; (match = lineEnding.exec(buffer));) {
        if (match[0] === '\r' && lineEnding.lastIndex === buffer.length) skipLeadingLf = true;
        const line = buffer.slice(start, match.index);
        start = lineEnding.lastIndex;
        if (line.startsWith('data:')) {
          const value = line.slice(5);
          data.push(value.startsWith(' ') ? value.slice(1) : value);
        } else if (line === '' && data.length) {
          const event = data.join('\n');
          data = [];
          yield event;
          signal?.throwIfAborted();
        }
      }
      buffer = buffer.slice(start);
    }

    // Some compatible services close after the final data line.
    if (buffer.startsWith('data:')) data.push(buffer.slice(5).trimStart());
    if (data.length) yield data.join('\n');
  } catch (err) {
    signal?.throwIfAborted();
    throw err;
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (!ended) cancel();
    reader.releaseLock();
  }
}
