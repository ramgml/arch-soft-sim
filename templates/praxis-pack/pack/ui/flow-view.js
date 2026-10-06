// `acme-lab/flow-view` (engine § 9) — the starter pack visualizer: the run's
// flow per scenario block (tasks started / completed) and the event totals.
// Pure event-log consumer — DOM rendering only, self-contained ESM chunk
// (no imports), loaded by dynamic import() and fed events in seq order.
export default {
  id: 'flow-view',
  title: 'Flow view',
  mount(host, api) {
    const blocks = api.scenario.blocks.map((b) => ({
      label: b.label || b.id,
      started: 0,
      completed: 0,
    }));
    const byId = new Map(api.scenario.blocks.map((b, i) => [b.id, blocks[i]]));
    const taskIds = new Set();
    let events = 0;
    let status = '';

    const root = document.createElement('div');
    root.className = 'viz-flow';
    const summary = document.createElement('p');
    summary.className = 'viz-summary';
    const statusLine = document.createElement('p');
    statusLine.className = 'viz-status';
    const list = document.createElement('ul');
    list.className = 'viz-flow-nodes';
    root.append(summary, statusLine, list);
    host.append(root);

    const render = () => {
      summary.textContent = `events: ${events} · tasks: ${taskIds.size}`;
      statusLine.textContent = status === '' ? 'status: running' : `status: ${status}`;
      list.textContent = '';
      for (const b of blocks) {
        const li = document.createElement('li');
        li.className = 'viz-flow-node';
        li.textContent = `${b.label} — started ${b.started} · completed ${b.completed}`;
        list.append(li);
      }
    };

    render();
    return {
      onEvent(event) {
        events++;
        if (event.taskId !== undefined) taskIds.add(event.taskId);
        const b = event.blockId !== undefined ? byId.get(event.blockId) : undefined;
        if (b) {
          if (event.type === 'task-started') b.started++;
          else if (event.type === 'task-completed') b.completed++;
        }
        if (events % 25 === 0) render();
      },
      onEnd(summaryState) {
        status = summaryState.status;
        render();
      },
      unmount() {
        host.textContent = '';
      },
    };
  },
};
