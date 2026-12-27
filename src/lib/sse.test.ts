import { describe, expect, it } from 'vitest';
import { consumeSseStream, type SseEvent } from './sse.ts';

describe('src/lib/sse', () => {
  it('normalizes CRLF boundaries cleanly across split chunks', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: chunk\r\ndata: {"text":"hel'));
        controller.enqueue(encoder.encode('lo"}\r\n\r\nevent: done\r\ndata: {"ok":true}\r\n\r\n'));
        controller.close();
      },
    });

    const events: SseEvent[] = [];
    await consumeSseStream(new Response(stream), (evt) => events.push(evt));

    expect(events).toEqual([
      { event: 'chunk', data: '{"text":"hello"}' },
      { event: 'done', data: '{"ok":true}' },
    ]);
  });
});
