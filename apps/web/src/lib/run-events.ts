/** 读取运行事件流（SSE）的响应体，按事件回调，直到流结束。 */
export async function readRunEvents(res: Response, onEvent: (event: string, data: Record<string, unknown>) => void): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const emit = (chunk: string) => {
    const event = /^event: (.*)$/m.exec(chunk)?.[1];
    const raw = /^data: (.*)$/m.exec(chunk)?.[1];
    if (!event || !raw) return;
    onEvent(event, JSON.parse(raw) as Record<string, unknown>);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      emit(buf.slice(0, idx));
      buf = buf.slice(idx + 2);
    }
  }
  // 流在结尾空行之前就结束：残留的最后一个事件也要送达
  if (buf.trim() !== "") emit(buf);
}
