/** Adapt native PTC child-tool events to the ordinary tool event shape. */
export function* panelToolEvents(events) {
  const seen = new Set();
  for (const event of events) {
    const d = event?.data ?? {};
    if (event?.type === 'tool/ptc-dispatch-start' || event?.type === 'tool/ptc-dispatch') {
      const id = d.subCallId;
      if (!id || !d.name) continue;
      if (!seen.has(id)) {
        seen.add(id);
        yield { ...event, type: 'tool/call', data: { callId: id, name: d.name, arguments: d.arguments } };
      }
      if (event.type === 'tool/ptc-dispatch') yield { ...event, type: 'tool/result', data: { message: { toolCallId: id, content: d.content, isError: d.isError } } };
    } else {
      if (event?.type === 'tool/call') seen.add(d.callId);
      yield event;
    }
  }
}
