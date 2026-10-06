// agent-lab visualizer `agent-lab/graph-view` (engine § 9, data-model § 8
// `provides.visualizers`) — the run as a flow graph: every scenario block with
// the tasks that started / completed / failed / dropped on it, wired in scenario
// order, plus the event totals. Pure event-log consumer: renders DOM, touches
// neither the worker nor the engine, so determinism is unaffected (engine § 3).
// Self-contained ESM chunk (no imports) — loaded by dynamic import().
export default {
  id: 'graph-view',
  title: 'Graph view',
  mount(host, api) {
    const blocks = api.scenario.blocks.map((b) => ({
      id: b.id,
      label: b.label || b.id,
      started: 0,
      completed: 0,
      failed: 0,
      dropped: 0,
    }));
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const taskIds = new Set();
    let events = 0;
    let status = '';

    const root = document.createElement('div');
    root.className = 'viz-graph';
    const summary = document.createElement('p');
    summary.className = 'viz-summary';
    const statusLine = document.createElement('p');
    statusLine.className = 'viz-status';
    const list = document.createElement('ul');
    list.className = 'viz-nodes';
    root.append(summary, statusLine, list);
    host.append(root);

    const render = () => {
      summary.textContent = `events: ${events} · tasks: ${taskIds.size}`;
      statusLine.textContent = status === '' ? 'status: running' : `status: ${status}`;
      list.textContent = '';
      for (const b of blocks) {
        const li = document.createElement('li');
        li.className = 'viz-node';
        li.dataset.block = b.id;
        li.textContent = `${b.label}: started ${b.started} · completed ${b.completed} · failed ${b.failed} · dropped ${b.dropped}`;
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
          else if (event.type === 'task-failed') b.failed++;
          else if (event.type === 'task-dropped') b.dropped++;
        }
        // DOM refresh is throttled by event count (not wall time) — the
        // rendered output stays a pure function of the log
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
